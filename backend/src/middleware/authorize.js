/**
 * Authorization (ADR-009).
 *
 * Routes declare the permission they need. Nothing branches on a role name:
 *
 *   router.get('/', authorize(PERMISSIONS.BUS_VIEW), listBuses)
 *
 * Role membership is one input to the permission set, resolved in
 * `authenticate`. This file only asks whether the principal holds what the route
 * requires.
 *
 * Permissions are a necessary condition, never a sufficient one. A parent holds
 * `child.view`; that does not make every child viewable. The relationship guards
 * at the bottom of this file, and the tenant-scoped repositories, do the rest.
 */
import { PERMISSIONS } from '../constants/permissions.js';
import { SECURITY_EVENT } from '../constants/domain.js';
import { securityEvent } from '../services/auditService.js';
import { forbidden, relationshipRequired, AppError } from '../errors/AppError.js';
import { ERROR_CODES } from '../constants/errorCodes.js';

const deny = (req, required, mode) => {
  securityEvent({
    event: SECURITY_EVENT.PERMISSION_DENIED,
    req,
    detail: { required, mode, held: req.user ? [...req.user.permissions].length : 0 },
  });
  // The message names no permission: telling a caller what they lack is a hint.
  return forbidden('You do not have permission to do that.');
};

/**
 * Requires every listed permission.
 * @param {...string} required
 */
export const authorize = (...required) => (req, _res, next) => {
  if (!req.user) {
    return next(new AppError(ERROR_CODES.AUTH_REQUIRED, 'Authentication is required.'));
  }
  const missing = required.filter((p) => !req.user.permissions.has(p));
  if (missing.length) return next(deny(req, required, 'all'));
  return next();
};

/**
 * Requires at least one of the listed permissions. For endpoints several roles
 * reach by different routes — a trip is readable by an admin via `trip.view` and
 * by a parent via `child.transport.view`.
 */
export const authorizeAny = (...required) => (req, _res, next) => {
  if (!req.user) {
    return next(new AppError(ERROR_CODES.AUTH_REQUIRED, 'Authentication is required.'));
  }
  if (!required.some((p) => req.user.permissions.has(p))) {
    return next(deny(req, required, 'any'));
  }
  return next();
};

export const hasPermission = (req, permission) => Boolean(req.user?.permissions.has(permission));

/* -------------------------------------------------------------------------- */
/* Relationship guards                                                        */
/* -------------------------------------------------------------------------- */

/**
 * A parent may only reach their own children (docs/RBAC.md: parent access is
 * relationship-based, not merely role-based).
 *
 * Callers that hold `student.view` — school staff — pass through, because their
 * access is bounded by the tenant instead.
 *
 * @param {(req) => string|undefined} getStudentId  reads the student id from the request
 */
export const requireOwnChild = (getStudentId) => (req, _res, next) => {
  if (hasPermission(req, PERMISSIONS.STUDENT_VIEW)) return next();

  const studentId = String(getStudentId(req) ?? '');
  if (!studentId) {
    return next(new AppError(ERROR_CODES.VALIDATION_ERROR, 'A student is required.'));
  }

  if (!req.user?.childStudentIds?.includes(studentId)) {
    securityEvent({
      event: SECURITY_EVENT.RELATIONSHIP_DENIED,
      req,
      detail: { relationship: 'parent-child', studentId },
    });
    return next(relationshipRequired('That child is not linked to your account.'));
  }
  return next();
};

/**
 * A contractor administrator may only reach their own contractor's resources.
 * School staff, whose access is already tenant-bounded, pass through.
 */
export const requireOwnContractor = (getContractorId) => (req, _res, next) => {
  if (!req.user?.contractorId) return next();

  const contractorId = String(getContractorId(req) ?? '');
  if (contractorId && contractorId !== req.user.contractorId) {
    securityEvent({
      event: SECURITY_EVENT.RELATIONSHIP_DENIED,
      req,
      detail: { relationship: 'contractor', contractorId },
    });
    return next(relationshipRequired('That resource belongs to another contractor.'));
  }
  return next();
};

/**
 * Narrows a contractor administrator's list queries to their own buses.
 * Read by the repositories when building a query.
 */
export const contractorScope = (req) =>
  req.user?.contractorId ? { contractorId: req.user.contractorId } : {};

export default authorize;
