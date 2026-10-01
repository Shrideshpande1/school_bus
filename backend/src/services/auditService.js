/**
 * Audit and security logging.
 *
 * Both are write-only from the application's perspective and both are
 * fire-and-forget: a failure to write an audit row must never turn a successful
 * boarding into a failed request. The write is still awaited where ordering
 * matters (inside a transaction), but callers on the request path use the
 * non-blocking form.
 *
 * Everything written here passes through `redact()` first.
 */
import { AuditLog } from '../models/AuditLog.js';
import { SecurityLog } from '../models/SecurityLog.js';
import { logger } from '../config/logger.js';
import { redact } from '../utils/redact.js';
import { ERROR_SEVERITY } from '../constants/errorCodes.js';
import { SECURITY_EVENT } from '../constants/domain.js';
import { ROLES } from '../constants/roles.js';

const log = logger.child({ module: 'audit' });

/** Pulls the request-derived fields both log kinds share. */
const requestContextOf = (req) => ({
  correlationId: req?.correlationId,
  ip: req?.ip,
  userAgent: req?.get?.('user-agent')?.slice(0, 400),
  method: req?.method,
  endpoint: req?.originalUrl?.split('?')[0]?.slice(0, 300),
});

/**
 * Record a state-changing action.
 *
 * @param {object} params
 * @param {string} params.action    one of AUDIT_ACTION
 * @param {object} [params.req]     the request, for actor and context
 * @param {object} [params.actor]   explicit actor, for actions outside a request
 * @param {object} [params.target]  { type, id, publicId, label }
 * @param {object} [params.changes] { field: { from, to } }
 * @param {object} [params.context] operational context
 * @param {string} [params.schoolId]
 * @param {import('mongoose').ClientSession} [params.session]
 */
export async function recordAudit({
  action,
  req,
  actor,
  target,
  changes,
  context,
  schoolId,
  session,
}) {
  const principal = actor ?? req?.user;
  const ctx = requestContextOf(req);

  const doc = {
    action,
    schoolId: schoolId ?? req?.tenant?.schoolId ?? principal?.schoolId ?? null,
    actor: {
      userId: principal?.id ?? principal?._id ?? null,
      name: principal?.fullName ?? principal?.name,
      role: principal?.role,
      // A platform operator acting inside a tenant is always worth flagging.
      crossTenant: principal?.role === ROLES.SYSTEM_ADMIN,
    },
    target,
    changes: changes ? redact(changes) : undefined,
    context: context ? redact(context) : undefined,
    correlationId: ctx.correlationId,
    ip: ctx.ip,
    userAgent: ctx.userAgent,
    occurredAt: new Date(),
  };

  try {
    const [created] = await AuditLog.create([doc], session ? { session } : {});
    return created;
  } catch (err) {
    // Losing an audit row is serious, but failing the user's action over it is worse.
    log.error({ err: err.message, action }, 'Failed to write audit log');
    return null;
  }
}

/** Fire-and-forget variant for the request path. */
export function audit(params) {
  void recordAudit(params);
}

/**
 * Record an attempt: a failure, a denial, or something that looks like probing.
 *
 * @param {object} params
 * @param {string} params.event  one of SECURITY_EVENT
 */
export async function recordSecurityEvent({
  event,
  severity = ERROR_SEVERITY.MEDIUM,
  req,
  userId,
  identifier,
  role,
  schoolId,
  targetSchoolId,
  detail,
}) {
  const ctx = requestContextOf(req);

  const doc = {
    event,
    severity,
    schoolId: schoolId ?? req?.user?.schoolId ?? null,
    targetSchoolId: targetSchoolId ?? null,
    userId: userId ?? req?.user?.id ?? null,
    identifier: identifier?.slice(0, 254),
    role: role ?? req?.user?.role,
    method: ctx.method,
    endpoint: ctx.endpoint,
    ip: ctx.ip,
    userAgent: ctx.userAgent,
    detail: detail ? redact(detail) : undefined,
    correlationId: ctx.correlationId,
    occurredAt: new Date(),
  };

  try {
    return await SecurityLog.create(doc);
  } catch (err) {
    log.error({ err: err.message, event }, 'Failed to write security log');
    return null;
  }
}

/** Fire-and-forget variant for the request path. */
export function securityEvent(params) {
  void recordSecurityEvent(params);
}

/**
 * A cross-tenant access attempt. Always HIGH: in a product holding children's
 * location data this is the single most important thing to notice, whether it
 * turns out to be an attack or a frontend bug.
 */
export const recordCrossTenantAttempt = (req, { targetSchoolId, resource }) =>
  recordSecurityEvent({
    event: SECURITY_EVENT.CROSS_TENANT_ATTEMPT,
    severity: ERROR_SEVERITY.HIGH,
    req,
    targetSchoolId,
    detail: { resource },
  });

export default { recordAudit, audit, recordSecurityEvent, securityEvent, recordCrossTenantAttempt };
