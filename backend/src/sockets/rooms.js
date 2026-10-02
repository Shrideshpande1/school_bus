/**
 * Socket room naming and authorization (docs/REALTIME.md §socket security).
 *
 * The rule that matters: **a client never names a room**. It asks to watch a
 * bus or a trip, and this module decides which rooms that entitles it to.
 * Accepting a room name from the client would mean a parent could type
 * `school:<any id>` and receive every bus in another school — the exact failure
 * the whole tenant model exists to prevent.
 *
 * Room shape:
 *   school:{schoolId}   every bus in a school — staff only
 *   bus:{busId}         one bus
 *   trip:{tripId}       one trip
 *   parent:{userId}     notifications addressed to one guardian
 */
import { Trip } from '../models/Trip.js';
import { TripStudent } from '../models/TripStudent.js';
import { Bus } from '../models/Bus.js';
import { PERMISSIONS } from '../constants/permissions.js';
import { SECURITY_EVENT } from '../constants/domain.js';
import { recordSecurityEvent } from '../services/auditService.js';
import { ERROR_SEVERITY } from '../constants/errorCodes.js';

export const ROOM = Object.freeze({
  school: (schoolId) => `school:${schoolId}`,
  bus: (busId) => `bus:${busId}`,
  trip: (tripId) => `trip:${tripId}`,
  parent: (userId) => `parent:${userId}`,
});

/**
 * Rooms a principal may join on connection, without asking for anything.
 *
 * Staff get their school's firehose. A parent gets only their own notification
 * channel — their children's buses are joined per subscription, because which
 * bus a child is on changes day to day.
 */
export function defaultRoomsFor(principal) {
  const rooms = [];

  if (principal.permissions.has(PERMISSIONS.LIVE_LOCATION_VIEW) && principal.schoolId) {
    // Parents hold live_location.view too, but must not get the school stream.
    if (!principal.permissions.has(PERMISSIONS.CHILD_TRANSPORT_VIEW) ||
        principal.permissions.has(PERMISSIONS.TRIP_VIEW)) {
      rooms.push(ROOM.school(principal.schoolId));
    }
  }

  rooms.push(ROOM.parent(principal.id));

  return rooms;
}

/**
 * May this principal watch this bus?
 *
 * Staff: yes, within their school. A contractor administrator: only their own
 * fleet. A parent: only while one of their children is on the bus *today* —
 * which is a relationship check against the trip manifest, not a role check.
 *
 * @returns {Promise<{allowed: boolean, reason?: string}>}
 */
export async function canWatchBus(principal, busId) {
  const bus = await Bus.findById(busId).select('schoolId contractorId fleetNumber').lean();

  if (!bus) return { allowed: false, reason: 'NOT_FOUND' };

  // The tenant boundary, first and unconditionally.
  if (String(bus.schoolId) !== String(principal.schoolId)) {
    return { allowed: false, reason: 'TENANT_MISMATCH' };
  }

  // A contractor administrator sees their own vehicles and no others.
  if (principal.contractorId) {
    return String(bus.contractorId) === String(principal.contractorId)
      ? { allowed: true }
      : { allowed: false, reason: 'OTHER_CONTRACTOR' };
  }

  if (principal.permissions.has(PERMISSIONS.TRIP_VIEW)) {
    return { allowed: true };
  }

  /*
   * Parents. docs/SECURITY.md: do not expose a global bus map to parents. A
   * guardian may watch the bus their child is actually travelling on today, and
   * only while that trip is running — not the fleet, and not yesterday.
   */
  if (principal.childStudentIds?.length) {
    const onboard = await TripStudent.exists({
      schoolId: principal.schoolId,
      studentId: { $in: principal.childStudentIds },
      tripId: {
        $in: await Trip.find({
          schoolId: principal.schoolId,
          busId,
          status: { $in: ['TRIP_READY', 'IN_TRANSIT', 'DELAYED', 'ROUTE_DEVIATION', 'BREAKDOWN', 'EMERGENCY'] },
        }).distinct('_id'),
      },
    });

    return onboard ? { allowed: true } : { allowed: false, reason: 'NO_CHILD_ON_BUS' };
  }

  return { allowed: false, reason: 'NOT_PERMITTED' };
}

/** May this principal watch this trip? Resolves to the same question about its bus. */
export async function canWatchTrip(principal, tripId) {
  const trip = await Trip.findById(tripId).select('schoolId busId').lean();

  if (!trip) return { allowed: false, reason: 'NOT_FOUND' };
  if (String(trip.schoolId) !== String(principal.schoolId)) {
    return { allowed: false, reason: 'TENANT_MISMATCH' };
  }

  return canWatchBus(principal, trip.busId);
}

/**
 * Record a refused join.
 *
 * A single refusal is usually a stale tab asking about yesterday's trip. A
 * pattern of them is someone enumerating ids, which is precisely what
 * docs/ERROR_LOGGING.md wants visible.
 */
export const recordRefusedJoin = (principal, { kind, id, reason }) =>
  recordSecurityEvent({
    event: SECURITY_EVENT.UNAUTHORIZED_ROOM_JOIN,
    severity: reason === 'TENANT_MISMATCH' ? ERROR_SEVERITY.HIGH : ERROR_SEVERITY.LOW,
    userId: principal.id,
    schoolId: principal.schoolId,
    role: principal.role,
    detail: { kind, id: String(id), reason },
  });

export default { ROOM, defaultRoomsFor, canWatchBus, canWatchTrip, recordRefusedJoin };
