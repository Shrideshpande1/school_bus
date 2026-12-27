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
import { LOCATION_SOURCE } from '../models/shared/addressSchema.js';
import { withLocation } from './geocodeService.js';
import { toPoint } from '../utils/geo.js';

/**
 * `status`, `suspendedAt` and `suspendedReason` are not returned.
 *
 * A school knowing it is suspended is fine — it finds out at the login screen.
 * Putting the field on an object the UI binds a form to is how it ends up in a
 * PATCH, and a tenant must not be able to lift its own suspension.
 */
const SAFE_FIELDS =
  'publicId name slug address location locationSource primaryContact emergencyContact ' +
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

  const patch = { ...data };

  /*
   * The campus on the map.
   *
   * Two ways in, and the order matters. A pin dropped by hand wins: somebody
   * who knows the gate is on the far side of the compound is better informed
   * than a geocoder, and `locationSource: MANUAL` is what stops the next save
   * quietly moving it back. Otherwise, when the address has been written and
   * there is no point yet, we ask the geocoder — and if that is unconfigured
   * or unsure, the address is still saved and the map simply waits for a pin.
   */
  const pinCleared = patch.location === null;

  if (patch.location) {
    patch.location = toPoint(patch.location.lat, patch.location.lng);
    patch.locationSource = LOCATION_SOURCE.MANUAL;
  } else if (patch.address) {
    const merged = { ...(before.address ?? {}), ...patch.address };
    /*
     * A cleared pin is somebody saying the point is wrong. Carrying the old
     * one forward because the text happens to match would refuse them in
     * silence, so the lookup starts from nothing instead.
     */
    const located = await withLocation(
      pinCleared
        ? { ...merged }
        : { ...merged, location: before.location, locationSource: before.locationSource },
      pinCleared ? null : before.address,
    );

    if (located.location && located.locationSource === LOCATION_SOURCE.GEOCODED) {
      patch.location = located.location;
      patch.locationSource = LOCATION_SOURCE.GEOCODED;
    }
  }

  const flattened = {};
  const unset = {};

  /*
   * A removed pin is unset, never set to null: a null in a 2dsphere field is
   * not a point, and the index refuses the next write to the collection
   * rather than this one, which makes it somebody else's bug to find.
   */
  if (pinCleared && patch.location === null) {
    delete patch.location;
    if (patch.locationSource === undefined) {
      unset.location = '';
      unset.locationSource = '';
    }
  }

  for (const [key, value] of Object.entries(patch)) {
    // `location` is one value — flattening it would write `location.type`
    // without `location.coordinates` and leave a point the 2dsphere index
    // refuses on the next write to the collection.
    if (key === 'location') {
      flattened.location = value;
    } else if (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date)) {
      for (const [inner, innerValue] of Object.entries(value)) {
        if (innerValue !== undefined) flattened[`${key}.${inner}`] = innerValue;
      }
    } else if (value !== undefined) {
      flattened[key] = value;
    }
  }

  const school = await School.findByIdAndUpdate(
    ctx.schoolId,
    {
      ...(Object.keys(flattened).length ? { $set: flattened } : {}),
      ...(Object.keys(unset).length ? { $unset: unset } : {}),
    },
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
