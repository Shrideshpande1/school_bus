/**
 * Tenant resolution (ADR-002, ADR-009).
 *
 * The single most important middleware in the application.
 *
 * `req.tenant.schoolId` is derived from the authenticated principal and from
 * nothing else. A `schoolId` in the body, the query string or a header is
 * ignored — and, if it disagrees with the principal's, treated as a cross-tenant
 * attempt and logged. That is the difference between a SaaS where School A
 * cannot see School B's children and one where it can.
 *
 * SYSTEM_ADMIN is the sole exception: it holds `platform.cross_tenant` and may
 * name a school explicitly via the `x-school-id` header or a `:schoolId` route
 * parameter. Every such request is audited.
 */
import mongoose from 'mongoose';
import { School } from '../models/School.js';
import { PERMISSIONS } from '../constants/permissions.js';
import { SECURITY_EVENT } from '../constants/domain.js';
import { securityEvent, recordCrossTenantAttempt } from '../services/auditService.js';
import { AppError, tenantMismatch, forbidden } from '../errors/AppError.js';
import { ERROR_CODES } from '../constants/errorCodes.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const isObjectId = (v) => typeof v === 'string' && mongoose.isValidObjectId(v);

/** Every place a client might try to smuggle a tenant in. */
const clientSuppliedSchoolId = (req) =>
  req.get('x-school-id') ??
  req.params?.schoolId ??
  req.body?.schoolId ??
  req.query?.schoolId ??
  null;

export const resolveTenant = asyncHandler(async (req, _res, next) => {
  const principal = req.user;
  if (!principal) throw new AppError(ERROR_CODES.AUTH_REQUIRED, 'Authentication is required.');

  const claimed = clientSuppliedSchoolId(req);
  const canCrossTenant = principal.permissions.has(PERMISSIONS.CROSS_TENANT_ACCESS);

  /* ---------------------------------------------------------------------- */
  /* School-scoped users: the principal decides, full stop.                  */
  /* ---------------------------------------------------------------------- */
  if (!canCrossTenant) {
    if (!principal.schoolId) {
      throw new AppError(ERROR_CODES.TENANT_REQUIRED, 'This account is not linked to a school.');
    }

    // Asking for a different school is a security event, not a validation error.
    if (claimed && String(claimed) !== principal.schoolId) {
      await recordCrossTenantAttempt(req, {
        targetSchoolId: isObjectId(String(claimed)) ? claimed : null,
        resource: req.originalUrl?.split('?')[0],
      });
      throw tenantMismatch({ claimed: String(claimed), actual: principal.schoolId });
    }

    req.tenant = { schoolId: principal.schoolId, crossTenant: false };
    return next();
  }

  /* ---------------------------------------------------------------------- */
  /* System admins: may act inside a tenant, but must name it.               */
  /* ---------------------------------------------------------------------- */
  if (!claimed) {
    // Legitimate for platform-wide endpoints; `requireTenant` catches the rest.
    req.tenant = { schoolId: null, crossTenant: true };
    return next();
  }

  if (!isObjectId(String(claimed))) {
    throw new AppError(ERROR_CODES.TENANT_REQUIRED, 'A valid school identifier is required.');
  }

  const school = await School.findById(claimed).select('_id name status');
  if (!school) {
    /*
     * Its own code, not a plain NOT_FOUND. A system admin's chosen school is
     * persisted in the browser and can outlive the school itself — deleted, or
     * the database reseeded under an open tab. The client clears the stored id
     * and retries when it sees this, which it cannot safely do for a generic
     * 404: "that student does not exist" must not drop the tenant.
     */
    throw new AppError(
      ERROR_CODES.TENANT_NOT_FOUND,
      'That school no longer exists. Choose another to continue.',
    );
  }

  // Cross-tenant access is permitted, never silent (docs/RBAC.md).
  securityEvent({
    event: SECURITY_EVENT.CROSS_TENANT_ATTEMPT,
    severity: 'LOW',
    req,
    targetSchoolId: school._id,
    detail: { authorized: true, resource: req.originalUrl?.split('?')[0] },
  });

  req.tenant = {
    schoolId: String(school._id),
    schoolName: school.name,
    schoolStatus: school.status,
    crossTenant: true,
  };
  req.log = req.log?.child({ schoolId: req.tenant.schoolId, crossTenant: true });

  return next();
});

/**
 * Guards endpoints that are meaningless without a tenant. A SYSTEM_ADMIN hitting
 * `/buses` without naming a school lands here rather than reading every bus on
 * the platform by accident.
 */
export const requireTenant = (req, _res, next) => {
  if (!req.tenant?.schoolId) {
    return next(
      new AppError(
        ERROR_CODES.TENANT_REQUIRED,
        'This endpoint requires a school. Supply the x-school-id header.',
      ),
    );
  }
  return next();
};

/** Restricts an endpoint to system admins. */
export const requirePlatformScope = (req, _res, next) => {
  if (!req.user?.permissions.has(PERMISSIONS.CROSS_TENANT_ACCESS)) {
    return next(forbidden('This endpoint is restricted to platform administrators.'));
  }
  return next();
};

export default resolveTenant;
