/**
 * Is the school ready to run a day?
 *
 * One screen's worth of truth, asked before anything is created rather than
 * discovered afterwards. The product used to let a day be assembled piece by
 * piece in any order — a bus here, a driver there, a route next week — and
 * nothing ever said the pieces did not meet. A trip would be created for a bus
 * with no crew, the crew app would match nothing to the person holding the
 * phone, and the first anybody knew of it was a driver on a kerb with no
 * button to press.
 *
 * So this answers, per bus, the only question that matters at half past six:
 * *can this vehicle run today, and if not, what is missing and where is it
 * fixed?* Every blocker carries the screen that fixes it, because "driver
 * missing" without a way to add one is the same dead end in nicer words.
 *
 * Read-only. It creates nothing and repairs nothing — `ensureDayTrips` does
 * that, and it uses the same rules from here so the two cannot disagree.
 */
import { Bus } from '../models/Bus.js';
import { Route } from '../models/Route.js';
import { RouteStop } from '../models/RouteStop.js';
import { Driver } from '../models/Driver.js';
import { Caretaker } from '../models/Caretaker.js';
import { Trip } from '../models/Trip.js';
import { School } from '../models/School.js';
import { TransportAssignment, assignmentInForceOnDay } from '../models/TransportAssignment.js';
import { BUS_STATUS, CREW_MODE, TRIP_TYPE } from '../constants/domain.js';

/**
 * The steps, in the order a school actually does them.
 *
 * Deliberately a list and not a set of booleans scattered through the UI: the
 * order is the funnel, and a screen that renders this array top to bottom is
 * telling the office what to do next without anybody writing a wizard.
 */
export const READINESS_STEPS = Object.freeze([
  {
    code: 'SCHOOL_LOCATION',
    label: 'The school on the map',
    fix: '/settings',
    fixLabel: 'Set the campus',
  },
  { code: 'ROUTE', label: 'A usual route', fix: '/routes', fixLabel: 'Set up routes' },
  { code: 'STOPS', label: 'Stops on that route', fix: '/routes', fixLabel: 'Add stops' },
  {
    code: 'SCHOOL_STOP',
    label: 'The school as the end of the route',
    fix: '/routes',
    fixLabel: 'Add the school stop',
  },
  { code: 'DRIVER', label: 'A driver on the bus', fix: '/buses', fixLabel: 'Assign a driver' },
  { code: 'CARETAKER', label: 'A caretaker on the bus', fix: '/buses', fixLabel: 'Assign a caretaker' },
  { code: 'STUDENTS', label: 'Children assigned to the bus', fix: '/students', fixLabel: 'Assign children' },
]);

const step = (code) => READINESS_STEPS.find((s) => s.code === code);

const blocker = (code, detail) => ({ ...step(code), detail });

/**
 * What one bus is missing before it can run on `day`.
 *
 * `STUDENTS` is a warning rather than a blocker. A bus with no children is a
 * bus that will run an empty manifest, which is pointless but not unsafe, and
 * a school part-way through enrolment would otherwise be told its whole fleet
 * is broken.
 */
export function busBlockers(bus, { route, stopCount, schoolStopCount, driver, caretaker, studentCount }) {
  const blockers = [];
  const warnings = [];

  if (!bus.defaultRouteId) blockers.push(blocker('ROUTE', 'This bus has no usual route.'));
  else if (!route) blockers.push(blocker('ROUTE', 'The route set on this bus no longer exists.'));
  else if (!stopCount) blockers.push(blocker('STOPS', `${route.name} has no stops yet.`));
  /*
   * A run with no campus end is a run with nowhere to arrive. It is a warning
   * rather than a blocker: the trip is still workable — the children board at
   * their stops either way — and refusing the whole day over a missing marker
   * would be the heavier mistake.
   */
  else if (!schoolStopCount) {
    warnings.push(blocker('SCHOOL_STOP', `${route.name} does not end at the school.`));
  }

  if (!bus.defaultDriverId) blockers.push(blocker('DRIVER', 'No driver is set on this bus.'));
  else if (!driver) blockers.push(blocker('DRIVER', 'The driver set on this bus no longer exists.'));

  const driverOnly = (bus.crewMode ?? CREW_MODE.DRIVER_AND_CARETAKER) === CREW_MODE.DRIVER_ONLY;

  if (!driverOnly) {
    if (!bus.defaultCaretakerId) {
      blockers.push(blocker('CARETAKER', 'This bus carries a caretaker, and none is set.'));
    } else if (!caretaker) {
      blockers.push(blocker('CARETAKER', 'The caretaker set on this bus no longer exists.'));
    }
  }

  if (!studentCount) warnings.push(blocker('STUDENTS', 'No children are assigned to this bus yet.'));

  return { blockers, warnings };
}

/**
 * The whole fleet's readiness for one day, plus whatever already exists for it.
 *
 * @param {object} ctx
 * @param {Date}   day  the service date, already normalised by the caller
 */
export async function fleetReadiness(ctx, day) {
  /*
   * The campus point, reported once for the school rather than against every
   * vehicle. Nothing on the map can be checked without it — not how far a
   * child lives from their stop, not where a run ends — so it is the first
   * line of the panel and the first thing a new school is asked for.
   */
  const school = await School.findById(ctx.schoolId).select('name location address').lean();

  const schoolBlockers = school?.location
    ? []
    : [
        {
          ...step('SCHOOL_LOCATION'),
          detail: 'The school is not on the map yet, so nothing can be measured against it.',
        },
      ];

  const buses = await Bus.find({
    schoolId: ctx.schoolId,
    status: { $nin: [BUS_STATUS.RETIRED] },
  })
    .select('fleetNumber registrationNumber status crewMode defaultRouteId defaultDriverId defaultCaretakerId')
    .sort({ fleetNumber: 1 })
    .lean();

  if (buses.length === 0) {
    return {
      serviceDate: day,
      school: { located: Boolean(school?.location), blockers: schoolBlockers },
      buses: [],
      summary: { total: 0, ready: 0, blocked: 0, tripsExisting: 0, tripsMissingCrew: 0 },
    };
  }

  const ids = (list, key) => list.map((b) => b[key]).filter(Boolean);

  /*
   * Five queries for the whole fleet rather than five per bus. A school with
   * forty vehicles opening this screen every morning is the case that decides
   * the shape here.
   */
  const [routes, stopCounts, drivers, caretakers, trips, assignments] = await Promise.all([
    Route.find({ schoolId: ctx.schoolId, _id: { $in: ids(buses, 'defaultRouteId') } })
      .select('name')
      .lean(),
    RouteStop.aggregate([
      { $match: { routeId: { $in: ids(buses, 'defaultRouteId') } } },
      {
        $group: {
          _id: '$routeId',
          count: { $sum: 1 },
          schoolStops: { $sum: { $cond: ['$isSchool', 1, 0] } },
        },
      },
    ]),
    Driver.find({ schoolId: ctx.schoolId, _id: { $in: ids(buses, 'defaultDriverId') } })
      .select('firstName lastName status')
      .lean(),
    Caretaker.find({ schoolId: ctx.schoolId, _id: { $in: ids(buses, 'defaultCaretakerId') } })
      .select('firstName lastName status')
      .lean(),
    Trip.find({ schoolId: ctx.schoolId, serviceDate: day })
      .select('publicId busId tripType status driverId caretakerId crewMode')
      .lean(),
    TransportAssignment.aggregate([
      { $match: { schoolId: ctx.schoolId, ...assignmentInForceOnDay(day) } },
      { $group: { _id: '$busId', count: { $sum: 1 } } },
    ]),
  ]);

  const byId = (list) => new Map(list.map((d) => [String(d._id), d]));
  const counted = (list) => new Map(list.map((d) => [String(d._id), d.count]));
  const grouped = (list) => new Map(list.map((d) => [String(d._id), d]));

  const routeById = byId(routes);
  const driverById = byId(drivers);
  const caretakerById = byId(caretakers);
  const stopsByRoute = grouped(stopCounts);
  const studentsByBus = counted(assignments);

  const name = (person) =>
    person ? `${person.firstName ?? ''} ${person.lastName ?? ''}`.trim() : null;

  const rows = buses.map((bus) => {
    const route = routeById.get(String(bus.defaultRouteId)) ?? null;
    const driver = driverById.get(String(bus.defaultDriverId)) ?? null;
    const caretaker = caretakerById.get(String(bus.defaultCaretakerId)) ?? null;
    const studentCount = studentsByBus.get(String(bus._id)) ?? 0;

    const { blockers, warnings } = busBlockers(bus, {
      route,
      stopCount: stopsByRoute.get(String(bus.defaultRouteId))?.count ?? 0,
      schoolStopCount: stopsByRoute.get(String(bus.defaultRouteId))?.schoolStops ?? 0,
      driver,
      caretaker,
      studentCount,
    });

    const busTrips = trips
      .filter((t) => String(t.busId) === String(bus._id))
      .map((t) => ({
        tripId: String(t._id),
        publicId: t.publicId,
        tripType: t.tripType,
        status: t.status,
        // The field the crew app matches on. Without it the trip exists and
        // belongs to nobody — the failure this whole file is here to prevent.
        hasCrew: Boolean(
          t.driverId &&
            ((t.crewMode ?? bus.crewMode) === CREW_MODE.DRIVER_ONLY || t.caretakerId),
        ),
      }));

    return {
      busId: String(bus._id),
      fleetNumber: bus.fleetNumber,
      registrationNumber: bus.registrationNumber,
      status: bus.status,
      crewMode: bus.crewMode ?? CREW_MODE.DRIVER_AND_CARETAKER,
      route: route ? { id: String(route._id), name: route.name } : null,
      driver: driver ? { id: String(driver._id), name: name(driver) } : null,
      caretaker: caretaker ? { id: String(caretaker._id), name: name(caretaker) } : null,
      studentCount,
      blockers,
      warnings,
      ready: blockers.length === 0,
      trips: busTrips,
      missingTripTypes: Object.values(TRIP_TYPE).filter(
        (type) => !busTrips.some((t) => t.tripType === type),
      ),
    };
  });

  return {
    serviceDate: day,
    school: { located: Boolean(school?.location), blockers: schoolBlockers },
    buses: rows,
    summary: {
      total: rows.length,
      ready: rows.filter((r) => r.ready).length,
      blocked: rows.filter((r) => !r.ready).length,
      tripsExisting: trips.length,
      tripsMissingCrew: rows.reduce(
        (n, r) => n + r.trips.filter((t) => !t.hasCrew).length,
        0,
      ),
    },
  };
}

export default { fleetReadiness, busBlockers, READINESS_STEPS };
