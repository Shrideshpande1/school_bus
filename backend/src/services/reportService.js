/**
 * Reports (`SC-18`, `TM-07`) — what the term just past actually looked like.
 *
 * `reports.view` has sat in `constants/permissions.js` and in two role bundles
 * since M1 with no route referencing it. A permission nobody checks is not a
 * permission, it is a string; the same was true of `incident.*` before M21.
 *
 * ## Why the data fixes came first
 *
 * Three fields had to be made real before a single chart could be drawn, and
 * each of them is the sort of defect a chart *hides* rather than reveals:
 *
 *   - `Trip.delayMinutes` was declared and never written. A punctuality chart
 *     over it would have rendered a flat line of perfect zeros — not an empty
 *     chart that prompts a question, but a confident claim that every bus has
 *     always been exactly on time.
 *   - `Bus.capacity` is a live, editable field. Utilisation measured against it
 *     means a seat count corrected this morning restates every month the
 *     school has ever looked at. `Trip.busCapacity` freezes it per trip.
 *   - `TripStudent` carried no day, so per-day attendance had to collect a
 *     month of trip ids and pass them back as a filter. `TripStudent.serviceDate`
 *     makes it one indexed aggregation.
 *
 * Old rows have none of the three. Nothing here invents a value for them: a
 * trip with no capacity snapshot is counted as *unmeasured* and reported as
 * such, because a denominator guessed from today's data looks exactly like a
 * measurement and cannot be told apart from one on a chart.
 *
 * ## Tenant and relationship scoping
 *
 * Every aggregation below opens with `schoolId` inside `$match`, not with a
 * filter applied to the result. An aggregation that groups first and filters
 * afterwards has already read another school's documents, and the amount of
 * data crossing a tenant boundary is not a performance question.
 *
 * `ctx.scope` is applied for the same reason even though **`reports.view` is
 * not in the contractor bundle today** (`CO-05` stays open; granting it is a
 * decision about what a haulage firm is owed, not a data fix). The scoping is
 * written now because the alternative is a surface that becomes a leak on the
 * day somebody adds one line to `roles.js` — which is precisely how `CO-02`
 * and `CO-03` happened: ten services written without a contractor in mind, and
 * one of them handed a firm every rival's trips. Default-deny beats
 * remembering.
 */
import mongoose from 'mongoose';

import { Trip } from '../models/Trip.js';
import { TripStudent } from '../models/TripStudent.js';
import { MANIFEST_STATUS, TRIP_STATUS } from '../constants/domain.js';
import { toServiceDate } from './tripService.js';

const DAY_MS = 86_400_000;

const oid = (value) => new mongoose.Types.ObjectId(String(value));

/**
 * The longest window a single request may ask for.
 *
 * A year, because "the whole academic year" is the one genuinely common long
 * question and refusing it would push people to ask for it in twelve requests
 * instead. Beyond that the daily series stops being readable as a chart long
 * before the aggregation stops being affordable, so the limit protects the
 * reader as much as the database.
 */
const MAX_WINDOW_DAYS = 366;

/** The default window: the last four weeks, which is what a term review asks for. */
const DEFAULT_WINDOW_DAYS = 28;

/**
 * Minutes of lateness a school does not count as late.
 *
 * Five, and it is a judgement rather than a fact. A bus that pulls out at
 * 07:33 against an 07:30 timetable has not failed anybody — the children were
 * collected, the stops are in front of it, and the driver is making the time
 * up before the first one. Reporting that as a failure trains people to ignore
 * the report. It lives here as a named constant so that a school arguing for
 * three or ten is changing one line rather than reading a magic number out of
 * an aggregation.
 */
export const ON_TIME_GRACE_MINUTES = 5;

/**
 * Minutes of *earliness* that counts as a problem.
 *
 * Deliberately tighter than the late grace, and that asymmetry is the point.
 * Leaving late inconveniences the school; leaving early strands a child at a
 * stop they reached at the printed time, which is a safety outcome and not a
 * punctuality one. Three minutes early is a different event from three minutes
 * late, so the reports count them in different columns instead of averaging
 * them into a number that reads as "roughly on time".
 */
export const EARLY_DEPARTURE_MINUTES = 3;

/** Manifest statuses that mean the child was actually on the bus. */
const TRAVELLED = [MANIFEST_STATUS.ONBOARD, MANIFEST_STATUS.OFFBOARD];

/* -------------------------------------------------------------------------- */
/* The window                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Normalise the requested range into whole service days.
 *
 * Both ends are inclusive to the caller and the upper bound is exclusive
 * internally, because `serviceDate` is stored at UTC midnight: asking for
 * `$lte` the last day would be correct today and would silently drop the final
 * day the moment anybody stores a trip at any other hour.
 *
 * An inverted range is swapped rather than refused. It is a client bug, the
 * intent is unambiguous, and answering it is kinder than a validation error on
 * a date picker.
 */
export function resolveWindow({ from, to } = {}) {
  const end = toServiceDate(to ?? new Date());
  const start = from ? toServiceDate(from) : new Date(end.getTime() - (DEFAULT_WINDOW_DAYS - 1) * DAY_MS);

  const [lo, hi] = start <= end ? [start, end] : [end, start];

  const days = Math.round((hi.getTime() - lo.getTime()) / DAY_MS) + 1;
  const clamped = days > MAX_WINDOW_DAYS ? new Date(hi.getTime() - (MAX_WINDOW_DAYS - 1) * DAY_MS) : lo;

  return {
    from: clamped,
    to: hi,
    /** Exclusive upper bound, for `$lt`. */
    toExclusive: new Date(hi.getTime() + DAY_MS),
    days: Math.min(days, MAX_WINDOW_DAYS),
    truncated: days > MAX_WINDOW_DAYS,
  };
}

/**
 * The `$match` every trip aggregation starts with.
 *
 * Tenant first, then the window, then the relationship filter. `ctx.schoolId`
 * arrives as a string from the request context and an aggregation does not
 * coerce it — a string here matches nothing and would make every report in
 * this file return an empty chart that looks like a quiet month.
 */
function tripMatch(ctx, window) {
  return {
    schoolId: oid(ctx.schoolId),
    serviceDate: { $gte: window.from, $lt: window.toExclusive },
    ...(ctx.scope ? ctx.scope.filterFor('Trip') : {}),
  };
}

/**
 * The `$match` every manifest aggregation starts with.
 *
 * Async, and only for the contractor case. `TripStudent` carries the school and
 * now the day, so the ordinary path is a single indexed match with no join at
 * all — that is what `serviceDate` was added for. It does not carry a bus,
 * because which vehicle a child rode is the trip's fact and duplicating it onto
 * thirty manifest rows is how the two come to disagree. So a contractor, and
 * only a contractor, pays for one extra lookup to turn their fleet into a set
 * of trip ids.
 */
async function manifestMatch(ctx, window) {
  const base = {
    schoolId: oid(ctx.schoolId),
    serviceDate: { $gte: window.from, $lt: window.toExclusive },
  };

  if (!ctx.scope) return base;

  const tripIds = await Trip.distinct('_id', tripMatch(ctx, window));
  return { ...base, tripId: { $in: tripIds } };
}

/** `Date` -> "2026-10-02". The x-axis key, stable regardless of the reader's locale. */
const dayKey = (date) => new Date(date).toISOString().slice(0, 10);

/**
 * Fill the gaps in a daily series.
 *
 * A day with no trips produces no group, and a chart drawn straight from the
 * groups closes the gap — a week of holidays becomes a line that slopes
 * smoothly through it, which is a lie about what happened. Every day in the
 * window gets a row, zeroed.
 */
function alignToDays(window, rowsByDay, blank) {
  const out = [];
  for (let t = window.from.getTime(); t <= window.to.getTime(); t += DAY_MS) {
    const key = dayKey(new Date(t));
    out.push({ date: key, ...blank, ...(rowsByDay.get(key) ?? {}) });
  }
  return out;
}

const percent = (part, whole) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);

/* -------------------------------------------------------------------------- */
/* 1. Overview — the headline figures for the window                          */
/* -------------------------------------------------------------------------- */

/**
 * What happened over the window, in the order an administrator asks it.
 *
 * Did the trips run, did they finish cleanly, and how many children did we
 * actually move. The reconciliation overrides are last on the list and are the
 * reason to open the screen: an override means a trip finished with a child
 * still marked aboard, and one of those in a month matters more than every
 * other number here.
 */
export async function overview(ctx, range = {}) {
  const window = resolveWindow(range);
  const match = tripMatch(ctx, window);

  const [byStatus, cleanliness, punctualityTotals, carried] = await Promise.all([
    Trip.aggregate([{ $match: match }, { $group: { _id: '$status', n: { $sum: 1 } } }]),

    Trip.aggregate([
      { $match: { ...match, status: TRIP_STATUS.COMPLETED } },
      {
        $group: {
          _id: null,
          completed: { $sum: 1 },
          /*
           * `completedCleanly` is null on a trip that completed before
           * reconciliation recorded it, so `$eq: false` is the only safe test.
           * `$ne: true` would count every one of those old trips as an
           * override and put a fabricated safety alarm at the top of the screen.
           */
          overridden: { $sum: { $cond: [{ $eq: ['$reconciliation.completedCleanly', false] }, 1, 0] } },
          studentsUnaccounted: { $sum: { $size: { $ifNull: ['$reconciliation.unaccountedStudentIds', []] } } },
        },
      },
    ]),

    Trip.aggregate([
      { $match: { ...match, delayMinutes: { $ne: null } } },
      {
        $group: {
          _id: null,
          measured: { $sum: 1 },
          late: { $sum: { $cond: [{ $gt: ['$delayMinutes', ON_TIME_GRACE_MINUTES] }, 1, 0] } },
          early: { $sum: { $cond: [{ $lt: ['$delayMinutes', -EARLY_DEPARTURE_MINUTES] }, 1, 0] } },
          averageDelay: { $avg: '$delayMinutes' },
        },
      },
    ]),

    countChildrenCarried(ctx, window),
  ]);

  const statuses = Object.fromEntries(byStatus.map((row) => [row._id, row.n]));
  const trips = Object.values(statuses).reduce((sum, n) => sum + n, 0);
  const clean = cleanliness[0] ?? { completed: 0, overridden: 0, studentsUnaccounted: 0 };
  const punctual = punctualityTotals[0] ?? null;

  return {
    window: describeWindow(window),

    trips: {
      total: trips,
      completed: clean.completed,
      cancelled: statuses[TRIP_STATUS.CANCELLED] ?? 0,
      /** Still open at the end of the window, or abandoned without completing. */
      unfinished: trips - clean.completed - (statuses[TRIP_STATUS.CANCELLED] ?? 0),
      completionRate: percent(clean.completed, trips),
      byStatus: statuses,
    },

    punctuality: punctual
      ? {
          measuredTrips: punctual.measured,
          onTime: punctual.measured - punctual.late - punctual.early,
          late: punctual.late,
          early: punctual.early,
          onTimeRate: percent(punctual.measured - punctual.late - punctual.early, punctual.measured),
          averageDelayMinutes: Math.round(punctual.averageDelay * 10) / 10,
        }
      : /*
         * Not zeroes. No trip in this window carried a frozen timetable, which
         * is a different statement from "every trip was on time" and the screen
         * says so rather than drawing a perfect score.
         */
        null,

    safety: {
      reconciliationOverrides: clean.overridden,
      studentsUnaccountedFor: clean.studentsUnaccounted,
    },

    students: carried,
  };
}

/** Distinct children moved, and total boardings, over the window. */
async function countChildrenCarried(ctx, window) {
  const match = await manifestMatch(ctx, window);

  const [row] = await TripStudent.aggregate([
    { $match: { ...match, status: { $in: TRAVELLED } } },
    { $group: { _id: '$studentId', boardings: { $sum: 1 } } },
    { $group: { _id: null, distinctStudents: { $sum: 1 }, boardings: { $sum: '$boardings' } } },
  ]);

  return { distinctStudents: row?.distinctStudents ?? 0, boardings: row?.boardings ?? 0 };
}

/* -------------------------------------------------------------------------- */
/* 2. Attendance over time                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Who travelled, day by day (`SC-18`).
 *
 * One row per calendar day in the window, including the days nothing ran. The
 * four columns are the four things that can happen to a child on a manifest and
 * they are kept separate on purpose:
 *
 *   `travelled`   boarded, whether or not they have been marked off yet
 *   `absent`      marked absent by the crew — a known outcome
 *   `unmarked`    still `EXPECTED` when the trip finished — an *unknown*
 *                 outcome, and the one worth looking at
 *   `notTravelling` declared in advance as not riding today
 *
 * Collapsing `unmarked` into `absent` is the tempting simplification and it
 * destroys the only signal here that means something is wrong: a child nobody
 * recorded either way is not the same as a child a caretaker marked absent,
 * and a rising `unmarked` line means the crew app is not being used rather
 * than that attendance is falling.
 */
export async function attendance(ctx, range = {}) {
  const window = resolveWindow(range);
  const match = await manifestMatch(ctx, window);

  const rows = await TripStudent.aggregate([
    { $match: match },
    { $group: { _id: { day: '$serviceDate', status: '$status' }, n: { $sum: 1 } } },
  ]);

  const blank = { expected: 0, travelled: 0, absent: 0, unmarked: 0, notTravelling: 0 };
  const byDay = new Map();

  for (const row of rows) {
    const key = dayKey(row._id.day);
    const day = byDay.get(key) ?? { ...blank };

    day.expected += row.n;
    if (TRAVELLED.includes(row._id.status)) day.travelled += row.n;
    else if (row._id.status === MANIFEST_STATUS.ABSENT) day.absent += row.n;
    else if (row._id.status === MANIFEST_STATUS.NOT_TRAVELLING) day.notTravelling += row.n;
    else day.unmarked += row.n;

    byDay.set(key, day);
  }

  const days = alignToDays(window, byDay, blank);
  const totals = days.reduce(
    (sum, day) => {
      for (const key of Object.keys(blank)) sum[key] += day[key];
      return sum;
    },
    { ...blank },
  );

  return {
    window: describeWindow(window),
    days,
    totals: {
      ...totals,
      /*
       * Of the children whose outcome is actually known. Dividing by
       * `expected` would let an unused crew app read as a collapse in
       * attendance, which is a different problem being reported as this one.
       */
      travelledRate: percent(totals.travelled, totals.travelled + totals.absent),
    },
  };
}

/* -------------------------------------------------------------------------- */
/* 3. Punctuality                                                             */
/* -------------------------------------------------------------------------- */

/**
 * How close to the timetable the buses left (`TM-07`).
 *
 * Measured against `Trip.scheduledDepartureAt`, the timetable as it stood on
 * the day, and only over trips that carry one. A trip whose route publishes no
 * time, or that predates the snapshot, is excluded and counted in
 * `unmeasuredTrips` — visible, so nobody reads a thin line as a good month.
 *
 * Two cuts, because they answer different questions. The daily series answers
 * "is it getting worse"; the per-route breakdown answers "which route", which
 * is the one a transport manager can actually act on — a route that is late
 * every morning needs its timetable changed, not its driver spoken to.
 */
export async function punctuality(ctx, range = {}) {
  const window = resolveWindow(range);
  const match = tripMatch(ctx, window);
  const measured = { ...match, delayMinutes: { $ne: null } };

  const buckets = {
    trips: { $sum: 1 },
    late: { $sum: { $cond: [{ $gt: ['$delayMinutes', ON_TIME_GRACE_MINUTES] }, 1, 0] } },
    early: { $sum: { $cond: [{ $lt: ['$delayMinutes', -EARLY_DEPARTURE_MINUTES] }, 1, 0] } },
    averageDelayMinutes: { $avg: '$delayMinutes' },
    worstDelayMinutes: { $max: '$delayMinutes' },
  };

  const [daily, byRoute, unmeasured] = await Promise.all([
    Trip.aggregate([{ $match: measured }, { $group: { _id: '$serviceDate', ...buckets } }]),

    Trip.aggregate([
      { $match: measured },
      { $group: { _id: '$routeId', ...buckets } },
      /*
       * The route's name, for a chart axis that reads as "Latur Market" rather
       * than as an ObjectId. The lookup is bounded by the number of routes a
       * school has — tens — and happens after the group, so it runs once per
       * route rather than once per trip.
       */
      { $lookup: { from: 'routes', localField: '_id', foreignField: '_id', as: 'route' } },
      { $sort: { averageDelayMinutes: -1 } },
    ]),

    Trip.countDocuments({ ...match, delayMinutes: null }),
  ]);

  const shape = (row) => {
    const onTime = row.trips - row.late - row.early;
    return {
      trips: row.trips,
      onTime,
      late: row.late,
      early: row.early,
      onTimeRate: percent(onTime, row.trips),
      averageDelayMinutes: Math.round(row.averageDelayMinutes * 10) / 10,
      worstDelayMinutes: row.worstDelayMinutes,
    };
  };

  const blank = { trips: 0, onTime: 0, late: 0, early: 0, onTimeRate: null, averageDelayMinutes: null, worstDelayMinutes: null };
  const byDay = new Map(daily.map((row) => [dayKey(row._id), shape(row)]));

  return {
    window: describeWindow(window),
    graceMinutes: ON_TIME_GRACE_MINUTES,
    earlyThresholdMinutes: EARLY_DEPARTURE_MINUTES,
    days: alignToDays(window, byDay, blank),
    routes: byRoute.map((row) => ({
      routeId: String(row._id),
      routeName: row.route?.[0]?.name ?? 'Unknown route',
      routeCode: row.route?.[0]?.code ?? null,
      ...shape(row),
    })),
    /** Trips with no timetable to be judged against. Not failures; not successes. */
    unmeasuredTrips: unmeasured,
  };
}

/* -------------------------------------------------------------------------- */
/* 4. Utilisation                                                             */
/* -------------------------------------------------------------------------- */

/**
 * How full the buses ran (`SC-18`, `CO-05`).
 *
 * Seats carried against seats available, per vehicle, over completed trips —
 * and *only* against the capacity frozen on each trip. A trip created before
 * `Trip.busCapacity` existed contributes its boardings to `boardings` and
 * contributes nothing at all to the ratio, and the count of those trips is
 * returned so the screen can say "measured over 42 of 61 trips" instead of
 * presenting a figure drawn from two thirds of the evidence as though it came
 * from all of it.
 *
 * Completed trips only. A cancelled run has no passengers and a running one has
 * not finished collecting them; either would pull a school's average down for
 * reasons that have nothing to do with how full its buses are.
 */
export async function utilisation(ctx, range = {}) {
  const window = resolveWindow(range);

  /** Children actually aboard this trip, counted from the manifest. */
  const carriedPerTrip = {
    $lookup: {
      from: 'tripStudents',
      let: { trip: '$_id' },
      pipeline: [
        { $match: { $expr: { $eq: ['$tripId', '$$trip'] }, status: { $in: TRAVELLED } } },
        { $count: 'n' },
      ],
      as: 'carried',
    },
  };

  const rows = await Trip.aggregate([
    { $match: { ...tripMatch(ctx, window), status: TRIP_STATUS.COMPLETED } },
    carriedPerTrip,
    {
      $addFields: {
        carriedCount: { $ifNull: [{ $arrayElemAt: ['$carried.n', 0] }, 0] },
        /*
         * `$gt: 0` rather than `$ne: null`, because a zero-seat snapshot is as
         * useless a denominator as a missing one and would divide by zero.
         */
        hasCapacity: { $gt: [{ $ifNull: ['$busCapacity', 0] }, 0] },
      },
    },
    {
      $group: {
        _id: '$busId',
        trips: { $sum: 1 },
        measuredTrips: { $sum: { $cond: ['$hasCapacity', 1, 0] } },
        boardings: { $sum: '$carriedCount' },
        // Both halves of the ratio are summed over the measured trips only, so
        // an unmeasured trip cannot contribute a numerator without a denominator.
        measuredBoardings: { $sum: { $cond: ['$hasCapacity', '$carriedCount', 0] } },
        seatsOffered: { $sum: { $cond: ['$hasCapacity', '$busCapacity', 0] } },
        peakAboard: { $max: '$carriedCount' },
        latestCapacity: { $last: '$busCapacity' },
      },
    },
    { $lookup: { from: 'buses', localField: '_id', foreignField: '_id', as: 'bus' } },
    { $sort: { boardings: -1 } },
  ]);

  const buses = rows.map((row) => ({
    busId: String(row._id),
    fleetNumber: row.bus?.[0]?.fleetNumber ?? 'Unknown bus',
    trips: row.trips,
    measuredTrips: row.measuredTrips,
    boardings: row.boardings,
    measuredBoardings: row.measuredBoardings,
    seatsOffered: row.seatsOffered,
    capacity: row.latestCapacity ?? null,
    peakAboard: row.peakAboard,
    /** Null, not zero, when nothing in the window carried a capacity snapshot. */
    utilisationRate: percent(row.measuredBoardings, row.seatsOffered),
  }));

  /*
   * Summed from the per-bus numerator and denominator, never averaged from the
   * per-bus percentages: a fifty-seat bus at 90% and a twelve-seat van at 10%
   * is not a fleet running at half capacity.
   */
  const totals = buses.reduce(
    (sum, bus) => ({
      trips: sum.trips + bus.trips,
      measuredTrips: sum.measuredTrips + bus.measuredTrips,
      boardings: sum.boardings + bus.boardings,
      seatsOffered: sum.seatsOffered + bus.seatsOffered,
      measuredBoardings: sum.measuredBoardings + bus.measuredBoardings,
    }),
    { trips: 0, measuredTrips: 0, boardings: 0, seatsOffered: 0, measuredBoardings: 0 },
  );

  return {
    window: describeWindow(window),
    buses,
    totals: {
      ...totals,
      unmeasuredTrips: totals.trips - totals.measuredTrips,
      utilisationRate: percent(totals.measuredBoardings, totals.seatsOffered),
    },
  };
}

/* -------------------------------------------------------------------------- */

/** The window, as the client should label the screen. */
const describeWindow = (window) => ({
  from: window.from,
  to: window.to,
  days: window.days,
  /** True when the request asked for more than a year and was cut back. */
  truncated: window.truncated,
});

export default { overview, attendance, punctuality, utilisation, resolveWindow };
