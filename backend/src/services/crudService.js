/**
 * CRUD factory.
 *
 * Eleven collections need the same five operations with the same tenant
 * scoping, the same pagination and the same audit trail. Writing that eleven
 * times would mean eleven chances to forget the audit record or the scope.
 *
 * Domain services import this and add their own rules on top — `busService`
 * wraps `create` to enforce the ownership invariant, `routeService` wraps it to
 * keep stop sequences intact. The factory handles the uniform part; it does not
 * try to handle the interesting part.
 */
import { recordAudit } from './auditService.js';
import { redact } from '../utils/redact.js';

/**
 * Field-level before/after for an update, so an audit entry says what actually
 * changed rather than restating the whole document.
 */
export function diffFields(before, after, fields) {
  const changes = {};
  for (const field of fields ?? Object.keys(after)) {
    const from = before?.[field];
    const to = after?.[field];
    if (from === undefined && to === undefined) continue;

    // Compare serialised, so ObjectIds and Dates do not read as changed every time.
    if (JSON.stringify(from ?? null) !== JSON.stringify(to ?? null)) {
      changes[field] = { from, to };
    }
  }
  return Object.keys(changes).length ? redact(changes) : undefined;
}

/**
 * @param {object} config
 * @param {import('../repositories/tenantRepository.js').TenantRepository} config.repo
 * @param {string} config.resourceType   e.g. 'Bus', used in audit entries
 * @param {string} config.createdAction  AUDIT_ACTION for a create
 * @param {string} config.updatedAction  AUDIT_ACTION for an update
 * @param {(doc) => string} [config.label] human label for the audit target
 * @param {string[]} [config.auditFields] fields worth diffing on update
 */
export function createCrudService({
  repo,
  resourceType,
  createdAction,
  updatedAction,
  label = (doc) => doc?.publicId,
  auditFields,
}) {
  const auditTarget = (doc) => ({
    type: resourceType,
    id: doc?._id,
    publicId: doc?.publicId,
    label: label(doc),
  });

  return {
    repo,

    list: (ctx, options) => repo.list(ctx, options),

    get: (ctx, id, options) => repo.findByIdOrFail(ctx, id, options),

    async create(ctx, data, { req, session } = {}) {
      const doc = await repo.create(ctx, data, { session });

      await recordAudit({
        action: createdAction,
        req,
        schoolId: ctx.schoolId,
        target: auditTarget(doc),
        session,
      });

      return doc;
    },

    async update(ctx, id, data, { req, session } = {}) {
      // Read first so the audit entry can say what changed.
      const before = await repo.findByIdOrFail(ctx, id);
      const after = await repo.updateById(ctx, id, data, { session });

      await recordAudit({
        action: updatedAction,
        req,
        schoolId: ctx.schoolId,
        target: auditTarget(after),
        changes: diffFields(before, after, auditFields ?? Object.keys(data)),
        session,
      });

      return after;
    },

    /**
     * Soft delete only. There is no hard delete here on purpose: an operational
     * record that vanishes takes its history with it, and a bus referenced by
     * last term's trips must still resolve.
     */
    async deactivate(ctx, id, { reason, req, session } = {}) {
      const doc = await repo.deactivate(ctx, id, { reason, actorId: req?.user?.id, session });

      await recordAudit({
        action: updatedAction,
        req,
        schoolId: ctx.schoolId,
        target: auditTarget(doc),
        changes: { isActive: { from: true, to: false } },
        context: { reason },
        session,
      });

      return doc;
    },
  };
}

export default createCrudService;
