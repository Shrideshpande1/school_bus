/**
 * The school calendar: timetables, events and holidays.
 *
 * Three collections and one reason to keep them in one service — they are
 * read together. A parent asking "what is happening next month" wants their
 * child's Wednesday, the sports day on the 14th and the two days the school
 * is shut, in one answer. Three screens that each fetch one of those would be
 * three screens nobody cross-references.
 *
 * The operational half matters as much as the calendar half. A declared
 * holiday with `affectsTransport` must stop the trip generator producing runs
 * for a day nobody travels, which it had no way of knowing before — see
 * `isTransportHoliday`, which `tripService` calls.
 */
import mongoose from 'mongoose';

import { Timetable } from '../models/Timetable.js';
import { SchoolEvent } from '../models/SchoolEvent.js';
import { Holiday } from '../models/Holiday.js';
import { SchoolClass } from '../models/SchoolClass.js';
import { Student } from '../models/Student.js';

import { classScopeFor } from './teacherService.js';
import { recordAudit } from './auditService.js';
import { notFound, forbidden, conflict } from '../errors/AppError.js';
import { AUDIT_ACTION, WEEKDAY_ORDER } from '../constants/domain.js';

const oid = (value) => new mongoose.Types.ObjectId(String(value));
const str = (value) => (value ? String(value) : null);

/** UTC midnight, matching `Trip.serviceDate`. See the note on the Holiday model. */
export const toCalendarDate = (value = new Date()) => {
  const date = value instanceof Date ? new Date(value) : new Date(value);
  date.setUTCHours(0, 0, 0, 0);
  return date;
};

/* -------------------------------------------------------------------------- */
/* Holidays                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Is this service date one the buses do not run?
 *
 * Called by the trip generator, so it is deliberately cheap and deliberately
 * narrow: a holiday the office declared for the calendar but on which
 * transport still operates returns false.
 *
 * @returns {Promise<{holiday: boolean, name?: string}>}
 */
export async function isTransportHoliday(schoolId, serviceDate) {
  const day = toCalendarDate(serviceDate);

  const match = await Holiday.findOne({
    schoolId: oid(schoolId),
    isActive: true,
    affectsTransport: true,
    date: { $lte: day },
    // A single-day holiday has no end date; a vacation covers a run of them.
    $or: [{ endDate: null, date: day }, { endDate: { $gte: day } }],
  })
    .select('name publicId')
    .lean();

  return match ? { holiday: true, name: match.name, publicId: match.publicId } : { holiday: false };
}

export function listHolidays(ctx, { from, to, limit = 200 } = {}) {
  const filter = { schoolId: oid(ctx.schoolId), isActive: true };

  if (from || to) {
    filter.$and = [];
    // A vacation straddling the window counts: it began before and ends inside.
    if (to) filter.$and.push({ date: { $lte: toCalendarDate(to) } });
    if (from) {
      filter.$and.push({
        $or: [{ endDate: { $gte: toCalendarDate(from) } }, { date: { $gte: toCalendarDate(from) } }],
      });
    }
  }

  return Holiday.find(filter).sort({ date: 1 }).limit(Math.min(limit, 500)).lean();
}

export async function declareHoliday(ctx, data, { req } = {}) {
  const date = toCalendarDate(data.date);
  const endDate = data.endDate ? toCalendarDate(data.endDate) : null;

  if (endDate && endDate < date) {
    throw conflict('A holiday cannot end before it starts.');
  }

  const holiday = await Holiday.create({
    ...data,
    date,
    endDate,
    schoolId: ctx.schoolId,
    declaredBy: ctx.actor?.id ?? null,
    authorName: ctx.actor?.fullName ?? null,
  });

  await recordAudit({
    action: AUDIT_ACTION.HOLIDAY_DECLARED,
    req,
    schoolId: ctx.schoolId,
    target: { type: 'Holiday', id: holiday._id, publicId: holiday.publicId, label: holiday.name },
    context: { date, endDate, affectsTransport: holiday.affectsTransport },
  });

  return holiday.toObject();
}

/**
 * Withdrawing one.
 *
 * Deactivated rather than deleted: trips were — or were not — generated on
 * the strength of it, and a decision that changed the timetable of a school
 * should leave a trace.
 */
export async function withdrawHoliday(ctx, id, { req } = {}) {
  const holiday = await Holiday.findOne({ schoolId: oid(ctx.schoolId), publicId: up(id) });
  if (!holiday) throw notFound('Holiday');

  holiday.isActive = false;
  await holiday.save();

  await recordAudit({
    action: AUDIT_ACTION.HOLIDAY_WITHDRAWN,
    req,
    schoolId: ctx.schoolId,
    target: { type: 'Holiday', id: holiday._id, publicId: holiday.publicId, label: holiday.name },
  });

  return holiday.toObject();
}

/* -------------------------------------------------------------------------- */
/* Events                                                                     */
/* -------------------------------------------------------------------------- */

export function listEvents(ctx, { from, to, kind, limit = 200 } = {}) {
  const filter = { schoolId: oid(ctx.schoolId), isActive: true };
  if (kind) filter.kind = kind;

  if (from) filter.$or = [{ endsOn: { $gte: toCalendarDate(from) } }, { startsOn: { $gte: toCalendarDate(from) } }];
  if (to) filter.startsOn = { ...(filter.startsOn ?? {}), $lte: toCalendarDate(to) };

  return SchoolEvent.find(filter)
    .populate('classIds', 'name publicId')
    .sort({ startsOn: 1 })
    .limit(Math.min(limit, 500))
    .lean();
}

export async function createEvent(ctx, data, { req } = {}) {
  const event = await SchoolEvent.create({
    ...data,
    startsOn: toCalendarDate(data.startsOn),
    endsOn: data.endsOn ? toCalendarDate(data.endsOn) : null,
    schoolId: ctx.schoolId,
    createdBy: ctx.actor?.id ?? null,
    authorName: ctx.actor?.fullName ?? null,
  });

  await recordAudit({
    action: AUDIT_ACTION.EVENT_CREATED,
    req,
    schoolId: ctx.schoolId,
    target: { type: 'SchoolEvent', id: event._id, publicId: event.publicId, label: event.title },
  });

  return event.toObject();
}

export async function updateEvent(ctx, id, data, { req } = {}) {
  const event = await SchoolEvent.findOne({ schoolId: oid(ctx.schoolId), publicId: up(id) });
  if (!event) throw notFound('Event');

  Object.assign(event, data);
  if (data.startsOn) event.startsOn = toCalendarDate(data.startsOn);
  if (data.endsOn !== undefined) event.endsOn = data.endsOn ? toCalendarDate(data.endsOn) : null;
  await event.save();

  await recordAudit({
    action: AUDIT_ACTION.EVENT_UPDATED,
    req,
    schoolId: ctx.schoolId,
    target: { type: 'SchoolEvent', id: event._id, publicId: event.publicId, label: event.title },
  });

  return event.toObject();
}

export const cancelEvent = (ctx, id, options) => updateEvent(ctx, id, { isActive: false }, options);

/* -------------------------------------------------------------------------- */
/* Timetables                                                                 */
/* -------------------------------------------------------------------------- */

const up = (id) => String(id).toUpperCase();

/** Periods in the order a week is read, not the order they were typed. */
const sortPeriods = (periods = []) =>
  [...periods].sort(
    (a, b) =>
      WEEKDAY_ORDER.indexOf(a.day) - WEEKDAY_ORDER.indexOf(b.day) || a.order - b.order,
  );

/**
 * Current timetables, narrowed to the caller's own classes where they have
 * any.
 *
 * `classScopeFor` returns null for everybody who is not a teacher, so the
 * office sees the school and a teacher sees their own — the same seam the
 * student and class lists use, rather than a second rule written here.
 */
export async function listTimetables(ctx, { classId } = {}) {
  const scope = await classScopeFor(ctx, ctx.actor);

  const filter = { schoolId: oid(ctx.schoolId), supersededAt: null };

  if (scope !== null) filter.classId = { $in: scope.map(oid) };
  if (classId) {
    // A teacher asking for a class they do not teach gets nothing, not an
    // error — the same reasoning as "not found" over "forbidden".
    const asked = str(classId);
    filter.classId =
      scope === null || scope.includes(asked) ? oid(asked) : { $in: [] };
  }

  const items = await Timetable.find(filter)
    .populate('classId', 'name level publicId sections')
    .sort({ 'classId.level': 1 })
    .lean();

  return items.map((t) => ({ ...t, periods: sortPeriods(t.periods) }));
}

/** One class's current timetable, plus how many versions came before it. */
export async function getTimetableFor(ctx, classId) {
  const scope = await classScopeFor(ctx, ctx.actor);
  if (scope !== null && !scope.includes(str(classId))) throw notFound('Timetable');

  const current = await Timetable.findOne({
    schoolId: oid(ctx.schoolId),
    classId: oid(classId),
    supersededAt: null,
  })
    .populate('classId', 'name level publicId')
    .lean();

  if (!current) throw notFound('Timetable');

  return { ...current, periods: sortPeriods(current.periods) };
}

/**
 * Publish a class's timetable.
 *
 * Supersedes the current one rather than editing it. The two writes are
 * ordered so that the unique partial index can never see two live rows for
 * one class: the old one is retired first, and if the insert then fails the
 * class is left with history and no current timetable — visibly wrong and
 * recoverable by republishing, which is the better of the two failures.
 */
export async function publishTimetable(ctx, { classId, sectionId = null, periods, academicYear, changeNote }, { req } = {}) {
  const scope = await classScopeFor(ctx, ctx.actor);
  if (scope !== null && !scope.includes(str(classId))) {
    throw forbidden('You can only publish a timetable for your own class.');
  }

  const klass = await SchoolClass.findOne({ _id: oid(classId), schoolId: oid(ctx.schoolId) })
    .select('name academicYear')
    .lean();
  if (!klass) throw notFound('Class');

  const previous = await Timetable.findOne({
    schoolId: oid(ctx.schoolId),
    classId: oid(classId),
    sectionId: sectionId ? oid(sectionId) : null,
    supersededAt: null,
  });

  const version = (previous?.version ?? 0) + 1;

  if (previous) {
    previous.supersededAt = new Date();
    await previous.save();
  }

  const timetable = await Timetable.create({
    schoolId: ctx.schoolId,
    classId,
    sectionId: sectionId ?? null,
    academicYear: academicYear ?? klass.academicYear,
    periods,
    version,
    changeNote: changeNote ?? null,
    publishedBy: ctx.actor?.id ?? null,
    authorName: ctx.actor?.fullName ?? null,
  });

  if (previous) {
    previous.supersededBy = timetable._id;
    await previous.save();
  }

  await recordAudit({
    action: AUDIT_ACTION.TIMETABLE_PUBLISHED,
    req,
    schoolId: ctx.schoolId,
    target: {
      type: 'Timetable',
      id: timetable._id,
      publicId: timetable.publicId,
      label: `Class ${klass.name}`,
    },
    context: { version, periods: periods.length, changeNote },
  });

  return { ...timetable.toObject(), periods: sortPeriods(timetable.periods) };
}

/** Every version of one class's timetable, newest first. */
export async function timetableHistory(ctx, classId) {
  const scope = await classScopeFor(ctx, ctx.actor);
  if (scope !== null && !scope.includes(str(classId))) throw notFound('Timetable');

  return Timetable.find({ schoolId: oid(ctx.schoolId), classId: oid(classId) })
    .select('publicId version changeNote publishedAt authorName supersededAt')
    .sort({ version: -1 })
    .limit(50)
    .lean();
}

/* -------------------------------------------------------------------------- */
/* The parent's calendar                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Everything a family needs for the weeks ahead, in one round trip.
 *
 * Their children's timetables, the holidays, and the events that concern
 * them. Events naming no class concern the whole school; events naming
 * classes are filtered to the ones this family is actually in, because a
 * parent of a nursery child does not need the class 10 exam schedule
 * (`PA-11`).
 */
export async function familyCalendar(ctx, userId, { from, to } = {}) {
  const children = await Student.find({
    schoolId: oid(ctx.schoolId),
    parentUserIds: userId,
    isActive: true,
  })
    .select('_id publicId firstName lastName classId')
    .populate('classId', 'name level publicId')
    .lean();

  const classIds = [...new Set(children.map((c) => str(c.classId?._id)).filter(Boolean))];

  const [timetables, holidays, events] = await Promise.all([
    classIds.length
      ? Timetable.find({
          schoolId: oid(ctx.schoolId),
          classId: { $in: classIds.map(oid) },
          supersededAt: null,
        })
          .populate('classId', 'name level publicId')
          .lean()
      : [],
    listHolidays(ctx, { from, to }),
    listEvents(ctx, { from, to }),
  ]);

  const mine = new Set(classIds);

  return {
    children: children.map((child) => ({
      id: child.publicId ?? str(child._id),
      name: `${child.firstName} ${child.lastName ?? ''}`.trim(),
      className: child.classId?.name ?? null,
      classId: str(child.classId?._id),
    })),

    timetables: timetables.map((t) => ({ ...t, periods: sortPeriods(t.periods) })),

    holidays,

    events: events.filter(
      (event) =>
        (event.classIds ?? []).length === 0 ||
        event.classIds.some((c) => mine.has(str(c._id ?? c))),
    ),
  };
}

export default {
  isTransportHoliday,
  listHolidays,
  declareHoliday,
  withdrawHoliday,
  listEvents,
  createEvent,
  updateEvent,
  cancelEvent,
  listTimetables,
  getTimetableFor,
  publishTimetable,
  timetableHistory,
  familyCalendar,
  toCalendarDate,
};
