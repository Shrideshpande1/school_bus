/**
 * Operations dashboard.
 *
 * One endpoint rather than eight, because this screen is opened constantly and
 * eight parallel requests from every admin tab is a self-inflicted load problem.
 * Everything here is a count or a short list; nothing paginates.
 *
 * What it reports is chosen by what someone standing at a transport desk at
 * 07:30 actually needs to know, in that order: is anything wrong, are the buses
 * moving, and are the children accounted for. Totals that never change — how
 * many students are enrolled — are at the bottom, because they are context
 * rather than information.
 */
import { Trip } from '../models/Trip.js';
import { TripStudent } from '../models/TripStudent.js';
import { Bus } from '../models/Bus.js';
import { Student } from '../models/Student.js';
import { Route } from '../models/Route.js';
import { EmergencyEvent } from '../models/EmergencyEvent.js';
import { RouteDeviationEvent } from '../models/RouteDeviationEvent.js';
import { fleetPositions } from './trackingService.js';
import { offlineDevices } from './deviceService.js';
import { toServiceDate } from './tripService.js';
import {
  TRIP_ACTIVE_STATUSES,
  TRIP_STATUS,
  MANIFEST_STATUS,
  INCIDENT_STATUS,
  DEVIATION_STATUS,
  GPS_HEALTH,
} from '../constants/domain.js';

/**
 * Everything the dashboard shows, in one round trip.
 *
 * @param {object} ctx
 * @param {object} principal used to scope the fleet view — a contractor
 *   administrator sees their own buses, not the school's
 */
export async function operationsSummary(ctx, principal) {
  const day = toServiceDate();
  const dayEnd = new Date(day.getTime() + 86_400_000);

  /*
   * A contractor's dashboard is about their own fleet (`CO-07`). Every count
   * on this screen was the school's, which told a haulage firm how many buses
   * their rivals run and how many children the school moves. The fragments
   * come from `scopeService`, so this screen cannot drift from the rest.
   */
  const ownBuses = ctx.scope ? { busId: { $in: ctx.scope.busIds } } : {};

  const todayFilter = {
    schoolId: ctx.schoolId,
    serviceDate: { $gte: day, $lt: dayEnd },
    ...(ctx.scope ? ctx.scope.filterFor('Trip') : {}),
  };

  const [trips, positions, emergencies, deviations, offline, totals] = await Promise.all([
    Trip.find(todayFilter)
      .select('_id publicId status tripType busId routeId startedAt endedAt reconciliation')
      .populate('busId', 'fleetNumber publicId')
      .populate('routeId', 'name code')
      .sort({ tripType: 1 })
      .lean(),

    fleetPositions(ctx, { principal }),

    EmergencyEvent.find({
      schoolId: ctx.schoolId,
      status: { $in: [INCIDENT_STATUS.OPEN, INCIDENT_STATUS.ACKNOWLEDGED, INCIDENT_STATUS.INVESTIGATING] },
      ...ownBuses,
    })
      .select('publicId type raisedAt busId studentsOnboard status')
      .populate('busId', 'fleetNumber')
      .sort({ raisedAt: -1 })
      .limit(10)
      .lean(),

    RouteDeviationEvent.find({
      schoolId: ctx.schoolId,
      status: { $in: [DEVIATION_STATUS.DETECTED, DEVIATION_STATUS.ACKNOWLEDGED] },
      ...ownBuses,
    })
      .select('publicId detectedAt distanceFromRouteMeters busId reason status')
      .populate('busId', 'fleetNumber')
      .sort({ detectedAt: -1 })
      .limit(10)
      .lean(),

    offlineDevices(ctx),

    countTotals(ctx),
  ]);

  const tripIds = trips.map((t) => t._id);

  /*
   * Attendance across every trip today in one aggregation rather than one query
   * per trip. Eight buses is eight extra round trips on a screen that is open
   * all morning and refreshes itself.
   */
  const attendance = await TripStudent.aggregate([
    { $match: { tripId: { $in: tripIds } } },
    { $group: { _id: '$status', count: { $sum: 1 } } },
  ]);

  const byStatus = Object.fromEntries(attendance.map((row) => [row._id, row.count]));

  const running = trips.filter((t) => TRIP_ACTIVE_STATUSES.includes(t.status));
  const completed = trips.filter((t) => t.status === TRIP_STATUS.COMPLETED);

  /*
   * A completed trip that needed an override is surfaced on its own. It means a
   * child was unaccounted for when the bus finished, which is the single most
   * important thing this screen can tell anyone — and it would otherwise be
   * buried in a trip list nobody opens.
   */
  const overridden = completed.filter((t) => t.reconciliation?.completedCleanly === false);

  return {
    serviceDate: day,

    trips: {
      total: trips.length,
      scheduled: trips.filter((t) => t.status === TRIP_STATUS.SCHEDULED || t.status === TRIP_STATUS.TRIP_READY).length,
      running: running.length,
      completed: completed.length,
      items: trips.map((t) => ({
        id: String(t._id),
        publicId: t.publicId,
        status: t.status,
        tripType: t.tripType,
        fleetNumber: t.busId?.fleetNumber ?? null,
        routeName: t.routeId?.name ?? null,
        startedAt: t.startedAt,
        endedAt: t.endedAt,
        completedCleanly: t.reconciliation?.completedCleanly ?? null,
      })),
    },

    students: {
      expected: Object.values(byStatus).reduce((sum, n) => sum + n, 0),
      onboard: byStatus[MANIFEST_STATUS.ONBOARD] ?? 0,
      offboarded: byStatus[MANIFEST_STATUS.OFFBOARD] ?? 0,
      absent: byStatus[MANIFEST_STATUS.ABSENT] ?? 0,
      awaiting: byStatus[MANIFEST_STATUS.EXPECTED] ?? 0,
    },

    fleet: {
      total: positions.length,
      reporting: positions.filter((b) => b.health === GPS_HEALTH.OK).length,
      weakSignal: positions.filter((b) =>
        [GPS_HEALTH.POOR_ACCURACY, GPS_HEALTH.STALE_WARNING].includes(b.health),
      ).length,
      notReporting: positions.filter((b) =>
        [GPS_HEALTH.STALE_ALERT, GPS_HEALTH.STALE_CRITICAL, GPS_HEALTH.OFFLINE].includes(b.health),
      ).length,
    },

    safety: {
      openEmergencies: emergencies.length,
      unexplainedDeviations: deviations.length,
      offlineDevices: offline.length,
      // The one that should never be ignored.
      reconciliationOverrides: overridden.length,
      emergencies: emergencies.map((e) => ({
        publicId: e.publicId,
        type: e.type,
        status: e.status,
        raisedAt: e.raisedAt,
        fleetNumber: e.busId?.fleetNumber ?? null,
        studentsOnboard: e.studentsOnboard,
      })),
      deviations: deviations.map((d) => ({
        publicId: d.publicId,
        detectedAt: d.detectedAt,
        distance: d.distanceFromRouteMeters,
        fleetNumber: d.busId?.fleetNumber ?? null,
        reason: d.reason,
      })),
    },

    totals,
  };
}

/**
 * Enrolment context. Changes rarely; shown last for that reason.
 *
 * A contractor gets the two totals that are theirs — their buses and the
 * routes they serve — and neither enrolment figure. How many children a school
 * has is the school's business, and a contractor holds no student permission
 * anywhere else in the product; this count was the exception.
 */
async function countTotals(ctx) {
  if (ctx.scope) {
    const [buses, routes] = await Promise.all([
      Bus.countDocuments({
        schoolId: ctx.schoolId,
        status: { $ne: 'RETIRED' },
        ...ctx.scope.filterFor('Bus'),
      }),
      Route.countDocuments({
        schoolId: ctx.schoolId,
        isActive: true,
        ...ctx.scope.filterFor('Route'),
      }),
    ]);

    return { buses, students: null, studentsUsingTransport: null, routes };
  }

  const [buses, students, transported, routes] = await Promise.all([
    Bus.countDocuments({ schoolId: ctx.schoolId, status: { $ne: 'RETIRED' } }),
    Student.countDocuments({ schoolId: ctx.schoolId, isActive: true }),
    Student.countDocuments({ schoolId: ctx.schoolId, isActive: true, usesTransport: true }),
    Route.countDocuments({ schoolId: ctx.schoolId, isActive: true }),
  ]);

  return { buses, students, studentsUsingTransport: transported, routes };
}

export default { operationsSummary };
