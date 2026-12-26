/**
 * The platform plane.
 *
 * Everything here deliberately reads across tenants, which makes it the one
 * part of the application that does not go through `tenantRepository`. That is
 * not an oversight and it is meant to be greppable: these functions take no
 * tenant context, they are mounted behind `requirePlatformScope`, and every
 * caller must hold `platform.cross_tenant` plus the specific permission for
 * what they are reading.
 *
 * Three things a system admin needs, and nothing else yet: which schools
 * exist and what state they are in, what broke, and what someone tried that
 * they should not have. Subscriptions and billing are a later milestone.
 */
import mongoose from 'mongoose';
import { School } from '../models/School.js';
import { User } from '../models/User.js';
import { Bus } from '../models/Bus.js';
import { Student } from '../models/Student.js';
import { Trip } from '../models/Trip.js';
import { ErrorLog } from '../models/ErrorLog.js';
import { SecurityLog } from '../models/SecurityLog.js';
import { AuditLog } from '../models/AuditLog.js';
import { EmergencyEvent } from '../models/EmergencyEvent.js';
import { notFound, conflict, validationError } from '../errors/AppError.js';
import { recordAudit } from './auditService.js';
import { diffFields } from './crudService.js';
import { generateTemporaryPassword } from './userService.js';
import { subscribe } from './billingService.js';
import { hashPassword } from '../utils/password.js';
import { supportsTransactions } from '../config/db.js';
import { ROLES } from '../constants/roles.js';
import { parsePagination, parseSort } from '../utils/pagination.js';
import { toServiceDate } from './tripService.js';
import {
  SCHOOL_STATUS,
  INCIDENT_STATUS,
  AUDIT_ACTION,
  TRIP_ACTIVE_STATUSES,
  USER_STATUS,
  AUTH_PROVIDER,
} from '../constants/domain.js';
import { ERROR_SEVERITY } from '../constants/errorCodes.js';

const DAY_MS = 86_400_000;

/** `$group` by a field into a plain `{ value: count }` object. */
const tally = (rows) => Object.fromEntries(rows.map((row) => [row._id ?? 'UNKNOWN', row.count]));

const countBy = (model, field, match = {}) =>
  model.aggregate([
    ...(Object.keys(match).length ? [{ $match: match }] : []),
    { $group: { _id: `$${field}`, count: { $sum: 1 } } },
  ]);

/* -------------------------------------------------------------------------- */
/* Summary                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * The platform overview, in one round trip.
 *
 * Counts only. A system admin opening this wants to know whether anything
 * needs them this morning, not to browse — browsing is what the lists below are
 * for.
 */
export async function platformSummary() {
  const now = new Date();
  const since24h = new Date(now.getTime() - DAY_MS);
  const day = toServiceDate();

  const [
    schoolsByStatus,
    usersByRole,
    buses,
    students,
    tripsToday,
    activeTrips,
    openEmergencies,
    errorsBySeverity,
    unresolvedErrors,
    securityByEvent,
  ] = await Promise.all([
    countBy(School, 'status'),
    countBy(User, 'role', { status: { $ne: 'INACTIVE' } }),
    Bus.countDocuments({ isActive: true }),
    Student.countDocuments({ isActive: true }),
    Trip.countDocuments({ serviceDate: { $gte: day, $lt: new Date(day.getTime() + DAY_MS) } }),
    Trip.countDocuments({ status: { $in: TRIP_ACTIVE_STATUSES } }),
    EmergencyEvent.countDocuments({
      status: { $in: [INCIDENT_STATUS.OPEN, INCIDENT_STATUS.ACKNOWLEDGED, INCIDENT_STATUS.INVESTIGATING] },
    }),
    countBy(ErrorLog, 'severity', { occurredAt: { $gte: since24h } }),
    ErrorLog.countDocuments({ resolvedAt: null, severity: { $in: [ERROR_SEVERITY.HIGH, ERROR_SEVERITY.CRITICAL] } }),
    countBy(SecurityLog, 'event', { occurredAt: { $gte: since24h } }),
  ]);

  const byStatus = tally(schoolsByStatus);

  return {
    schools: {
      total: Object.values(byStatus).reduce((sum, n) => sum + n, 0),
      active: byStatus[SCHOOL_STATUS.ACTIVE] ?? 0,
      trial: byStatus[SCHOOL_STATUS.TRIAL] ?? 0,
      suspended: byStatus[SCHOOL_STATUS.SUSPENDED] ?? 0,
      cancelled: byStatus[SCHOOL_STATUS.CANCELLED] ?? 0,
    },
    usage: {
      users: Object.values(tally(usersByRole)).reduce((sum, n) => sum + n, 0),
      usersByRole: tally(usersByRole),
      buses,
      students,
      tripsToday,
      activeTrips,
    },
    health: {
      openEmergencies,
      unresolvedSeriousErrors: unresolvedErrors,
      errorsLast24h: tally(errorsBySeverity),
      securityEventsLast24h: tally(securityByEvent),
    },
    generatedAt: now,
  };
}

/* -------------------------------------------------------------------------- */
/* Schools                                                                    */
/* -------------------------------------------------------------------------- */

const SCHOOL_SORTABLE = ['name', 'status', 'createdAt'];

/**
 * The school list, each row carrying the three numbers that say whether a
 * tenant is actually being used: people, buses, children.
 *
 * Counted with a `$lookup` pipeline rather than a query per school, because the
 * obvious loop is three round trips per row and this list is the first thing
 * the screen loads.
 */
export async function listSchools(query = {}) {
  const { page, limit, skip } = parsePagination(query);
  const sort = parseSort(query.sort, SCHOOL_SORTABLE, { name: 1 });

  const match = {};
  if (query.status) match.status = query.status;
  if (query.q) {
    const escaped = String(query.q).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'i');
    match.$or = [{ name: regex }, { slug: regex }, { publicId: regex }];
  }

  const countOf = (from, as) => ({
    $lookup: {
      from,
      let: { schoolId: '$_id' },
      pipeline: [
        { $match: { $expr: { $eq: ['$schoolId', '$$schoolId'] }, isActive: { $ne: false } } },
        { $count: 'n' },
      ],
      as,
    },
  });

  const [rows, total] = await Promise.all([
    School.aggregate([
      { $match: match },
      { $sort: sort },
      { $skip: skip },
      { $limit: limit },
      countOf('users', 'userCount'),
      countOf('buses', 'busCount'),
      countOf('students', 'studentCount'),
      {
        $project: {
          publicId: 1,
          name: 1,
          slug: 1,
          status: 1,
          timezone: 1,
          createdAt: 1,
          suspendedAt: 1,
          suspendedReason: 1,
          city: '$address.city',
          contactName: '$primaryContact.name',
          contactEmail: '$primaryContact.email',
          users: { $ifNull: [{ $first: '$userCount.n' }, 0] },
          buses: { $ifNull: [{ $first: '$busCount.n' }, 0] },
          students: { $ifNull: [{ $first: '$studentCount.n' }, 0] },
        },
      },
    ]),
    School.countDocuments(match),
  ]);

  return { items: rows, total, page, limit };
}

/**
 * Create a tenant, together with the account that will run it.
 *
 * The two are made in one call on purpose. A school with no administrator is a
 * tenant nobody can sign in to, so it would need a second, easily-forgotten step
 * before it was usable at all — and in the window between them the only way in
 * would be another system admin.
 *
 * Both writes go through a transaction where the deployment supports one: a
 * school whose admin failed to create is worse than no school, because the slug
 * is taken and the next attempt collides.
 *
 * Returns the first administrator's temporary password exactly once.
 */
export async function createSchool(data, { req } = {}) {
  const slug = String(data.slug).toLowerCase();

  const clash = await School.findOne({ slug }).select('_id').lean();
  if (clash) throw conflict('A school with that short name already exists.');

  const { admin, ...schoolFields } = data;
  const temporaryPassword = generateTemporaryPassword();

  const result = await withTransaction(async (session) => {
    const [school] = await School.create(
      [{ ...schoolFields, slug, status: schoolFields.status ?? SCHOOL_STATUS.TRIAL }],
      session ? { session } : {},
    );

    const [user] = await User.create(
      [
        {
          schoolId: school._id,
          role: ROLES.SCHOOL_ADMIN,
          email: admin.email.toLowerCase(),
          firstName: admin.firstName,
          lastName: admin.lastName ?? '',
          phone: admin.phone,
          passwordHash: await hashPassword(temporaryPassword),
          authProviders: [AUTH_PROVIDER.LOCAL],
          status: USER_STATUS.PENDING_INVITE,
          mustChangePassword: true,
        },
      ],
      session ? { session } : {},
    );

    return { school, user };
  });

  /*
   * Put them on a package in the same act (`SA-19`, `SA-26`).
   *
   * Optional, and left out it behaves exactly as before — which is what
   * keeps every school created before billing shipped working. But a school
   * created from here on normally arrives on something, which is what makes
   * "no subscription" a statement about history rather than a hole anybody
   * can walk through.
   *
   * Outside the transaction deliberately. A school with an administrator and
   * no subscription is a working school that somebody can sell to; a
   * subscription whose school was rolled back is a billing record pointing
   * at nothing. If this throws, the school still exists and the failure is
   * reported — the opposite order would lose the tenant over a catalogue
   * typo.
   */
  let subscription = null;
  if (data.package?.packageId) {
    subscription = await subscribe(
      { actor: { id: req?.user?.id ?? null } },
      result.school._id,
      {
        packageId: data.package.packageId,
        term: data.package.term,
        trial: data.package.trial === true,
      },
      { req },
    );
  }

  await recordAudit({
    action: AUDIT_ACTION.SCHOOL_CREATED,
    req,
    schoolId: result.school._id,
    target: {
      type: 'School',
      id: result.school._id,
      publicId: result.school.publicId,
      label: result.school.name,
    },
    // No password here, and no `changes` block that could carry one.
    context: { administrator: result.user.email, packageCode: subscription?.packageCode ?? null },
  });

  return {
    school: result.school.toObject(),
    administrator: {
      id: result.user.publicId,
      email: result.user.email,
      fullName: result.user.fullName,
    },
    subscription,
    temporaryPassword,
  };
}

/**
 * Edit a school's profile, settings and feature flags.
 *
 * Status is deliberately not editable here — it goes through `setSchoolStatus`,
 * which is a separate permission and demands a reason, so suspending a tenant
 * cannot happen as a side effect of correcting its address.
 */
export async function updateSchool(schoolId, data, { req } = {}) {
  if (!mongoose.isValidObjectId(schoolId)) throw notFound('School');

  const before = await School.findById(schoolId).lean();
  if (!before) throw notFound('School');

  const { status: _ignored, slug: _immutable, ...patch } = data;

  // Nested objects are merged rather than replaced, so sending one setting does
  // not silently reset the other eleven to their defaults.
  const flattened = {};
  for (const [key, value] of Object.entries(patch)) {
    if (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date)) {
      for (const [inner, innerValue] of Object.entries(value)) {
        if (innerValue !== undefined) flattened[`${key}.${inner}`] = innerValue;
      }
    } else if (value !== undefined) {
      flattened[key] = value;
    }
  }

  const school = await School.findByIdAndUpdate(schoolId, { $set: flattened }, { new: true }).lean();

  await recordAudit({
    action: AUDIT_ACTION.SCHOOL_UPDATED,
    req,
    schoolId: school._id,
    target: { type: 'School', id: school._id, publicId: school.publicId, label: school.name },
    changes: diffFields(before, school, Object.keys(patch)),
  });

  return school;
}

export async function getSchool(schoolId) {
  if (!mongoose.isValidObjectId(schoolId)) throw notFound('School');

  const school = await School.findById(schoolId).lean();
  if (!school) throw notFound('School');

  const [users, buses, students, activeTrips] = await Promise.all([
    User.countDocuments({ schoolId, status: { $ne: 'INACTIVE' } }),
    Bus.countDocuments({ schoolId, isActive: true }),
    Student.countDocuments({ schoolId, isActive: true }),
    Trip.countDocuments({ schoolId, status: { $in: TRIP_ACTIVE_STATUSES } }),
  ]);

  return { ...school, counts: { users, buses, students, activeTrips } };
}

/**
 * Change a school's status.
 *
 * Suspension is the sharpest tool on this screen: it is what stops a tenant
 * that has not paid, and it is also what would stop a school's parents seeing
 * where their children are. So it takes a reason, it is audited, and it is a
 * separate permission from ordinary school editing.
 */
export async function setSchoolStatus(schoolId, { status, reason }, { req } = {}) {
  if (!mongoose.isValidObjectId(schoolId)) throw notFound('School');

  const before = await School.findById(schoolId).select('name status').lean();
  if (!before) throw notFound('School');

  const suspending = status === SCHOOL_STATUS.SUSPENDED;

  const school = await School.findByIdAndUpdate(
    schoolId,
    {
      status,
      // Cleared on reinstatement, so a school that is active does not keep
      // showing a suspension reason from six months ago.
      suspendedAt: suspending ? new Date() : null,
      suspendedReason: suspending ? reason : null,
    },
    { new: true },
  ).lean();

  await recordAudit({
    action: AUDIT_ACTION.SCHOOL_UPDATED,
    req,
    schoolId: school._id,
    target: { type: 'School', id: school._id, publicId: school.publicId, label: school.name },
    changes: { status: { from: before.status, to: status } },
    context: { reason },
  });

  return school;
}

/* -------------------------------------------------------------------------- */
/* Logs                                                                       */
/* -------------------------------------------------------------------------- */

/** Shared time-window and school filtering for the three log collections. */
function logFilter(query = {}) {
  const filter = {};

  const sinceHours = Number.parseInt(query.sinceHours, 10);
  if (Number.isInteger(sinceHours) && sinceHours > 0) {
    filter.occurredAt = { $gte: new Date(Date.now() - sinceHours * 3_600_000) };
  }

  if (query.schoolId && mongoose.isValidObjectId(query.schoolId)) {
    filter.schoolId = new mongoose.Types.ObjectId(String(query.schoolId));
  }

  return filter;
}

async function pagedLogs(model, filter, query, { select, populate }) {
  const { page, limit, skip } = parsePagination(query);

  const [items, total] = await Promise.all([
    model
      .find(filter)
      .select(select)
      .populate(populate ?? [])
      .sort({ occurredAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    model.countDocuments(filter),
  ]);

  return { items, total, page, limit };
}

/**
 * Error log list.
 *
 * The stack trace is excluded here and served only from `getError`. A list
 * endpoint that carried thousands of stack traces would be both enormous and a
 * much larger thing to have leaked by a bug in the client.
 */
/**
 * The same change, applied to several schools at once (`SA-14`).
 *
 * The row sat pending against "needs the upload seam of `PL-27`", and the
 * seam turned out to be the wrong answer: a platform operator suspending
 * eleven schools at the end of a billing cycle is not uploading a file, they
 * are ticking rows in a list they are already looking at.
 *
 * ## It is a loop, not a bulk write
 *
 * `updateMany` would be one query and would route around everything that
 * makes a status change safe: the audit row per school, the suspension
 * timestamp, the reason, and the reinstatement that has to clear both. So
 * each school goes through `setSchoolStatus`, which is the same path the
 * single-school button takes — the only thing "bulk" about this is that the
 * operator pressed one button.
 *
 * ## One school's failure is not the batch's
 *
 * A school deleted between the operator loading the list and pressing the
 * button is an ordinary race, not a reason to leave the other ten unchanged.
 * Each outcome is recorded and returned, in the same shape a broadcast
 * reports its deliveries.
 *
 * ## No "all schools" switch
 *
 * `schoolIds` is required and capped. A bulk endpoint that accepts "every
 * school" is one keystroke away from suspending the entire customer base,
 * and there is no operator need that a list of ids does not meet.
 */
export const MAX_BULK_SCHOOLS = 100;

export async function bulkSetSchoolStatus(
  { schoolIds = [], status, reason },
  { req } = {},
) {
  if (schoolIds.length === 0) {
    throw validationError({ schoolIds: 'Required.' }, 'Choose at least one school.');
  }

  if (schoolIds.length > MAX_BULK_SCHOOLS) {
    throw conflict(
      `That is ${schoolIds.length} schools and the limit is ${MAX_BULK_SCHOOLS} in one operation.`,
    );
  }

  const results = [];

  for (const schoolId of schoolIds) {
    try {
      const school = await setSchoolStatus(schoolId, { status, reason }, { req });
      results.push({ schoolId, name: school.name, status: school.status, changed: true });
    } catch (err) {
      results.push({ schoolId, changed: false, failureReason: String(err.message).slice(0, 300) });
    }
  }

  const changed = results.filter((r) => r.changed);

  await recordAudit({
    action: AUDIT_ACTION.SCHOOLS_BULK_UPDATED,
    req,
    // The platform plane: this happened to many tenants at once, so it
    // belongs to none of them. Each school also has its own row from
    // `setSchoolStatus` above.
    schoolId: null,
    target: { type: 'School', id: null, label: `${changed.length} schools` },
    changes: { status: { to: status } },
    context: { requested: schoolIds.length, changed: changed.length, reason },
  });

  return {
    status,
    requested: schoolIds.length,
    changed: changed.length,
    failed: results.length - changed.length,
    results,
  };
}

export function listErrors(query = {}) {
  const filter = logFilter(query);
  if (query.severity) filter.severity = query.severity;
  if (query.category) filter.category = query.category;
  if (query.resolved === 'true') filter.resolvedAt = { $ne: null };
  if (query.resolved === 'false') filter.resolvedAt = null;
  if (query.correlationId) filter.correlationId = String(query.correlationId);

  return pagedLogs(ErrorLog, filter, query, {
    select:
      'errorId correlationId severity category code statusCode message endpoint routePattern method ' +
      'schoolName userName role occurredAt resolvedAt durationMs',
  });
}

export async function getError(errorId) {
  const error = await ErrorLog.findOne({ errorId: String(errorId).toUpperCase() })
    .populate('resolvedBy', 'firstName lastName')
    .lean();

  if (!error) throw notFound('Error record');
  return error;
}

export async function resolveError(errorId, { note }, { req } = {}) {
  const error = await ErrorLog.findOneAndUpdate(
    { errorId: String(errorId).toUpperCase() },
    { resolvedAt: new Date(), resolvedBy: req?.user?.id ?? null, resolutionNote: note },
    { new: true },
  ).lean();

  if (!error) throw notFound('Error record');

  await recordAudit({
    action: AUDIT_ACTION.ERROR_RESOLVED,
    req,
    schoolId: error.schoolId,
    target: { type: 'ErrorLog', id: error._id, publicId: error.errorId, label: error.code },
    context: { note },
  });

  return error;
}

export function listSecurityEvents(query = {}) {
  const filter = logFilter(query);
  if (query.event) filter.event = query.event;
  if (query.severity) filter.severity = query.severity;

  /*
   * A system admin browsing a tenant writes one authorized cross-tenant
   * record per request — by design, and it buries the rows that mean something.
   * `detail.authorized` is set only on access that was permitted, so excluding
   * it leaves exactly the attempts somebody should look at.
   */
  if (query.excludeAuthorized === 'true') filter['detail.authorized'] = { $ne: true };

  return pagedLogs(SecurityLog, filter, query, {
    // `detail` is already redacted on write, and `identifier` is the email that
    // was typed at a failed login — which is the point of keeping the record.
    select: 'event severity schoolId targetSchoolId userId identifier role method endpoint ip detail correlationId occurredAt',
    populate: [
      { path: 'schoolId', select: 'name' },
      { path: 'targetSchoolId', select: 'name' },
      { path: 'userId', select: 'firstName lastName' },
    ],
  });
}

export function listAuditEvents(query = {}) {
  const filter = logFilter(query);
  if (query.action) filter.action = query.action;
  if (query.crossTenantOnly === 'true') filter['actor.crossTenant'] = true;

  return pagedLogs(AuditLog, filter, query, {
    select: 'action actor target changes context correlationId ip occurredAt schoolId',
    populate: [{ path: 'schoolId', select: 'name' }],
  });
}

/** Transaction when the deployment supports one; see routeService. */
async function withTransaction(fn) {
  if (!(await supportsTransactions())) return fn(null);

  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

export default {
  platformSummary,
  listSchools,
  createSchool,
  updateSchool,
  getSchool,
  setSchoolStatus,
  listErrors,
  getError,
  resolveError,
  listSecurityEvents,
  listAuditEvents,
};
