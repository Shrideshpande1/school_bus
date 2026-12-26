/**
 * Platform analytics (`SA-12`).
 *
 * The one place in this product where **not** filtering by `schoolId` is the
 * correct thing to do, which is exactly why it is a file of its own rather
 * than a flag on `reportService`.
 *
 * ## Why not a parameter on the school reports
 *
 * `reportService` takes a `ctx` and every aggregation in it opens with
 * `schoolId: oid(ctx.schoolId)`. Adding an "all tenants" mode there would put
 * a branch inside the four functions whose job is to be unconditionally
 * tenant-scoped — and the failure, if that branch were ever reachable by a
 * school administrator, is one school reading every other school's numbers.
 * A separate module with no `ctx` at all cannot be called that way by
 * accident: there is no school to pass it.
 *
 * The protection is therefore structural and not a check: these functions
 * live behind `requirePlatformScope` *and* `platform.analytics.view`, and
 * they take a window, never a tenant.
 *
 * ## What it answers
 *
 * The questions a platform operator actually has, which are not the
 * questions a school has. A school asks "did my buses run on time"; the
 * platform asks "is the business growing, is anybody about to churn, and
 * which tenants are carrying the load".
 *
 * Money is integer paise throughout, as `CLAUDE.md` requires. Nothing here
 * converts to rupees.
 */
import { School } from '../models/School.js';
import { Student } from '../models/Student.js';
import { Bus } from '../models/Bus.js';
import { Trip } from '../models/Trip.js';
import { TripStudent } from '../models/TripStudent.js';
import { Payment } from '../models/Payment.js';
import { Subscription } from '../models/Subscription.js';
import { ErrorLog } from '../models/ErrorLog.js';

import { resolveWindow } from './reportService.js';
import {
  MANIFEST_STATUS,
  PAYMENT_STATUS,
  SCHOOL_STATUS,
  SUBSCRIPTION_STATUS,
  TRIP_STATUS,
} from '../constants/domain.js';

/**
 * A child who actually travelled.
 *
 * Both, not just `ONBOARD`: a child who boarded and was then dropped off ends
 * the day `OFFBOARD`, and counting only `ONBOARD` would report the morning
 * run and silently discard the afternoon one. The same pair that
 * `reportService` calls `TRAVELLED`.
 */
const TRAVELLED = [MANIFEST_STATUS.ONBOARD, MANIFEST_STATUS.OFFBOARD];

const DAY_MS = 24 * 60 * 60 * 1000;

/** `Date` -> "2026-10-02". Stable regardless of who is reading it. */
const dayKey = (date) => new Date(date).toISOString().slice(0, 10);

/**
 * Fill the gaps in a daily series.
 *
 * The same reasoning as `reportService.alignToDays`: a day with nothing in it
 * produces no group, and a chart drawn straight from the groups closes the
 * gap, so a fortnight of school holidays becomes a line sloping smoothly
 * through it. Duplicated rather than shared because the two modules have no
 * other seam and exporting a private helper to create one would be the
 * larger coupling.
 */
function alignToDays(window, byDay, blank) {
  const out = [];
  for (let t = window.from.getTime(); t <= window.to.getTime(); t += DAY_MS) {
    const key = dayKey(new Date(t));
    out.push({ date: key, ...blank, ...(byDay.get(key) ?? {}) });
  }
  return out;
}

const byKey = (rows, key = '_id') => new Map(rows.map((r) => [r[key], r]));

/* -------------------------------------------------------------------------- */
/* 1. Growth — tenants over time                                              */
/* -------------------------------------------------------------------------- */

/**
 * Schools gained per day, and the running total.
 *
 * Cumulative is the number anybody actually looks at, and it cannot be
 * computed from the window alone: a count that starts at zero on the first
 * day of the window would describe a company founded that morning. So the
 * schools that already existed are counted once, before the series starts.
 */
export async function growth(range = {}) {
  const window = resolveWindow(range);

  const [before, perDay] = await Promise.all([
    School.countDocuments({ createdAt: { $lt: window.from } }),
    School.aggregate([
      { $match: { createdAt: { $gte: window.from, $lt: window.toExclusive } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
          added: { $sum: 1 },
        },
      },
    ]),
  ]);

  const map = byKey(perDay);
  let running = before;

  const series = alignToDays(window, map, { added: 0 }).map((row) => {
    running += row.added;
    return { date: row.date, added: row.added, total: running };
  });

  return {
    window: { from: window.from, to: window.to, days: window.days },
    startedAt: before,
    added: running - before,
    series,
  };
}

/* -------------------------------------------------------------------------- */
/* 2. Operations — what every tenant did, added together                      */
/* -------------------------------------------------------------------------- */

/**
 * Trips and boardings per day across the whole platform.
 *
 * The two series are drawn together on purpose: trips with no boardings is a
 * fleet running empty, and boardings with no trips is impossible and means
 * something is wrong with the data rather than with the buses.
 */
export async function operations(range = {}) {
  const window = resolveWindow(range);
  const span = { $gte: window.from, $lt: window.toExclusive };

  const [trips, boardings] = await Promise.all([
    Trip.aggregate([
      { $match: { serviceDate: span } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$serviceDate' } },
          trips: { $sum: 1 },
          completed: {
            $sum: { $cond: [{ $eq: ['$status', TRIP_STATUS.COMPLETED] }, 1, 0] },
          },
          cancelled: {
            $sum: { $cond: [{ $eq: ['$status', TRIP_STATUS.CANCELLED] }, 1, 0] },
          },
        },
      },
    ]),
    TripStudent.aggregate([
      { $match: { serviceDate: span, status: { $in: TRAVELLED } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$serviceDate' } },
          boardings: { $sum: 1 },
        },
      },
    ]),
  ]);

  const tripMap = byKey(trips);
  const boardMap = byKey(boardings);

  const series = alignToDays(window, tripMap, {
    trips: 0,
    completed: 0,
    cancelled: 0,
  }).map((row) => ({
    date: row.date,
    trips: row.trips,
    completed: row.completed,
    cancelled: row.cancelled,
    boardings: boardMap.get(row.date)?.boardings ?? 0,
  }));

  const totals = series.reduce(
    (acc, row) => ({
      trips: acc.trips + row.trips,
      completed: acc.completed + row.completed,
      cancelled: acc.cancelled + row.cancelled,
      boardings: acc.boardings + row.boardings,
    }),
    { trips: 0, completed: 0, cancelled: 0, boardings: 0 },
  );

  return { window: { from: window.from, to: window.to, days: window.days }, totals, series };
}

/* -------------------------------------------------------------------------- */
/* 3. Revenue — only what was actually confirmed                              */
/* -------------------------------------------------------------------------- */

/**
 * Money in, by day, in paise.
 *
 * **Confirmed payments only.** A declared payment is a school saying it has
 * paid; the platform confirming it is a different record with a different
 * permission (`CLAUDE.md`: a tenant never confirms its own payment), and
 * counting declarations as revenue would let any school inflate this chart by
 * filling in a form.
 *
 * `confirmedAt`, not `createdAt`: the day the money was recognised, not the
 * day somebody said it was coming.
 */
export async function revenue(range = {}) {
  const window = resolveWindow(range);
  const span = { $gte: window.from, $lt: window.toExclusive };

  const [perDay, byPackage, liveCount] = await Promise.all([
    Payment.aggregate([
      { $match: { status: PAYMENT_STATUS.CONFIRMED, confirmedAt: span } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$confirmedAt' } },
          /*
           * What arrived, not what was claimed. `confirmedAmountPaise` is
           * set when the figure on the bank statement differs from the one
           * the school typed — banks take charges and people transpose
           * digits — and summing the claim would make this chart a record
           * of what schools say they sent.
           */
          paise: { $sum: { $ifNull: ['$confirmedAmountPaise', '$amountPaise'] } },
          payments: { $sum: 1 },
        },
      },
    ]),
    Subscription.aggregate([
      {
        $match: {
          status: { $in: [SUBSCRIPTION_STATUS.ACTIVE, SUBSCRIPTION_STATUS.TRIAL] },
        },
      },
      {
        $group: {
          _id: '$packageName',
          schools: { $sum: 1 },
          // What this package is worth per year across every school on it.
          annualPaise: { $sum: '$pricePerYearPaise' },
          trials: { $sum: { $cond: ['$isTrial', 1, 0] } },
        },
      },
      { $sort: { schools: -1 } },
    ]),
    Subscription.countDocuments({
      status: { $in: [SUBSCRIPTION_STATUS.ACTIVE, SUBSCRIPTION_STATUS.TRIAL] },
    }),
  ]);

  const series = alignToDays(window, byKey(perDay), { paise: 0, payments: 0 });

  return {
    window: { from: window.from, to: window.to, days: window.days },
    confirmedPaise: series.reduce((sum, r) => sum + r.paise, 0),
    payments: series.reduce((sum, r) => sum + r.payments, 0),
    series,
    packages: byPackage.map((p) => ({
      packageName: p._id ?? 'Unnamed',
      schools: p.schools,
      trials: p.trials,
      annualPaise: p.annualPaise,
    })),
    liveSubscriptions: liveCount,
  };
}

/* -------------------------------------------------------------------------- */
/* 4. Tenants — which schools are carrying the load                           */
/* -------------------------------------------------------------------------- */

/**
 * The schools themselves, ranked, with the figures that distinguish them.
 *
 * This is the row's actual request — "a cross-tenant view is a different
 * `$match`, a different permission and a different screen" — and it is the
 * only place in the product where one query returns rows belonging to many
 * tenants at once.
 *
 * Capped and sorted rather than paginated: an operator asks "who are the
 * biggest" and "who has gone quiet", not "show me every school in
 * alphabetical order", which the Schools tab already does.
 */
export async function tenants(range = {}, { limit = 10 } = {}) {
  const window = resolveWindow(range);
  const span = { $gte: window.from, $lt: window.toExclusive };

  const [schools, studentsBySchool, busesBySchool, tripsBySchool] = await Promise.all([
    School.find({ status: { $ne: SCHOOL_STATUS.CANCELLED } })
      .select('name status createdAt')
      .lean(),
    Student.aggregate([
      { $match: { isActive: true } },
      { $group: { _id: '$schoolId', students: { $sum: 1 } } },
    ]),
    Bus.aggregate([
      { $match: { isActive: true } },
      { $group: { _id: '$schoolId', buses: { $sum: 1 } } },
    ]),
    Trip.aggregate([
      { $match: { serviceDate: span } },
      { $group: { _id: '$schoolId', trips: { $sum: 1 } } },
    ]),
  ]);

  const students = new Map(studentsBySchool.map((r) => [String(r._id), r.students]));
  const buses = new Map(busesBySchool.map((r) => [String(r._id), r.buses]));
  const trips = new Map(tripsBySchool.map((r) => [String(r._id), r.trips]));

  const rows = schools.map((s) => ({
    schoolId: s._id,
    name: s.name,
    status: s.status,
    createdAt: s.createdAt,
    students: students.get(String(s._id)) ?? 0,
    buses: buses.get(String(s._id)) ?? 0,
    trips: trips.get(String(s._id)) ?? 0,
  }));

  const busiest = [...rows].sort((a, b) => b.students - a.students).slice(0, limit);

  /*
   * A school with children on the roll and no trips in the window.
   *
   * The most useful number on this screen and the hardest to get from
   * anywhere else: a tenant that has stopped running buses has usually
   * stopped using the product, and nobody finds that out from a billing
   * report until the renewal.
   */
  const quiet = rows
    .filter((r) => r.students > 0 && r.trips === 0 && r.status !== SCHOOL_STATUS.SUSPENDED)
    .sort((a, b) => b.students - a.students)
    .slice(0, limit);

  return {
    window: { from: window.from, to: window.to, days: window.days },
    busiest,
    quiet,
    counted: rows.length,
  };
}

/* -------------------------------------------------------------------------- */
/* 5. Health — the platform's own faults over the window                      */
/* -------------------------------------------------------------------------- */

/**
 * Errors per day, split by how serious they are.
 *
 * `/platform/summary` already carries the last 24 hours. This is the shape
 * over time, which is the thing that says whether a deploy made it worse.
 */
export async function health(range = {}) {
  const window = resolveWindow(range);

  const rows = await ErrorLog.aggregate([
    { $match: { occurredAt: { $gte: window.from, $lt: window.toExclusive } } },
    {
      $group: {
        _id: { $dateToString: { format: '%Y-%m-%d', date: '$occurredAt' } },
        // `count` on the row, not one per document: errors are grouped by
        // fingerprint, so a document is a fault and `count` is how often it
        // happened. Summing documents would report one bad deploy as one error.
        errors: { $sum: '$count' },
        serious: {
          $sum: {
            $cond: [{ $in: ['$severity', ['HIGH', 'CRITICAL']] }, '$count', 0],
          },
        },
      },
    },
  ]);

  const series = alignToDays(window, byKey(rows), { errors: 0, serious: 0 });

  return {
    window: { from: window.from, to: window.to, days: window.days },
    total: series.reduce((sum, r) => sum + r.errors, 0),
    serious: series.reduce((sum, r) => sum + r.serious, 0),
    series,
  };
}

export default { growth, operations, revenue, tenants, health };
