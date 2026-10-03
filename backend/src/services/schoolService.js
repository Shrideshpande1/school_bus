/**
 * A school's own record, from inside the tenant.
 *
 * Distinct from `platformService`, which reads schools *across* tenants and is
 * reached only with `platform.cross_tenant`. Everything here is scoped to
 * `ctx.schoolId`, which `resolveTenant` derived from the principal — so there
 * is no identifier to pass and therefore none to get wrong.
 */
import { School } from '../models/School.js';
import { notFound } from '../errors/AppError.js';
import { recordAudit } from './auditService.js';
import { diffFields } from './crudService.js';
import { AUDIT_ACTION } from '../constants/domain.js';

/**
 * `status`, `suspendedAt` and `suspendedReason` are not returned.
 *
 * A school knowing it is suspended is fine — it finds out at the login screen.
 * Putting the field on an object the UI binds a form to is how it ends up in a
 * PATCH, and a tenant must not be able to lift its own suspension.
 */
const SAFE_FIELDS =
  'publicId name slug address location primaryContact emergencyContact ' +
  'timezone locale settings features createdAt';

export async function getOwnSchool(ctx) {
  const school = await School.findById(ctx.schoolId).select(SAFE_FIELDS).lean();
  if (!school) throw notFound('School');
  return school;
}

/**
 * Update the fields a school owns.
 *
 * Nested objects are merged rather than replaced, so sending one setting does
 * not silently reset the other five to their defaults — the same reasoning as
 * `platformService.updateSchool`, and the same flattening.
 *
 * `features` is deliberately not updatable here. The flags are what a plan
 * sells (M11); a school switching on `advancedReports` for itself would be
 * helping itself to it.
 */
export async function updateOwnSchool(ctx, data, { req } = {}) {
  const before = await School.findById(ctx.schoolId).lean();
  if (!before) throw notFound('School');

  const flattened = {};
  for (const [key, value] of Object.entries(data)) {
    if (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date)) {
      for (const [inner, innerValue] of Object.entries(value)) {
        if (innerValue !== undefined) flattened[`${key}.${inner}`] = innerValue;
      }
    } else if (value !== undefined) {
      flattened[key] = value;
    }
  }

  const school = await School.findByIdAndUpdate(
    ctx.schoolId,
    { $set: flattened },
    { new: true },
  )
    .select(SAFE_FIELDS)
    .lean();

  await recordAudit({
    action: AUDIT_ACTION.SCHOOL_UPDATED,
    req,
    schoolId: ctx.schoolId,
    target: { type: 'School', id: school._id, publicId: school.publicId, label: school.name },
    changes: diffFields(before, school, Object.keys(data)),
  });

  return school;
}

export default { getOwnSchool, updateOwnSchool };
