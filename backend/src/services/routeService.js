/**
 * Routes and stops.
 *
 * The rule worth the file: stop sequences stay contiguous and in order. A gap
 * or a duplicate is not a cosmetic problem — "next stop" and ETA are computed
 * by walking the sequence, and a duplicate makes the bus appear to arrive
 * somewhere twice.
 *
 * Reordering is done by rewriting the whole sequence in a transaction. Updating
 * stops one at a time would transiently violate the unique index on
 * (routeId, sequence), and the partial failure would leave the route unusable.
 */
import mongoose from 'mongoose';
import { RouteStop } from '../models/RouteStop.js';
import { School } from '../models/School.js';
import { TransportAssignment, assignmentInForceAt } from '../models/TransportAssignment.js';
import { routeRepo, stopRepo } from '../repositories/index.js';
import { createCrudService } from './crudService.js';
import { recordAudit } from './auditService.js';
import { AppError, conflict } from '../errors/AppError.js';
import { ERROR_CODES } from '../constants/errorCodes.js';
import { AUDIT_ACTION } from '../constants/domain.js';
import { toPoint, fromPoint, pathLengthMeters } from '../utils/geo.js';
import { supportsTransactions } from '../config/db.js';
import { asBoolean, asString, parseFilters } from '../utils/pagination.js';

const routeCrud = createCrudService({
  repo: routeRepo,
  resourceType: 'Route',
  createdAction: AUDIT_ACTION.ROUTE_CREATED,
  updatedAction: AUDIT_ACTION.ROUTE_UPDATED,
  label: (doc) => doc?.name,
  auditFields: ['name', 'code', 'area', 'corridorMeters', 'morningStartTime', 'afternoonStartTime', 'isActive'],
});

/* -------------------------------------------------------------------------- */
/* Routes                                                                     */
/* -------------------------------------------------------------------------- */

export function listRoutes(ctx, query) {
  const filters = parseFilters(query, { isActive: asBoolean, area: asString });
  return routeRepo.list(ctx, { filter: filters, query, defaultSort: { name: 1 } });
}

/** A route with its stops in order, and how many children use it. */
export async function getRoute(ctx, id) {
  const route = await routeRepo.findByIdOrFail(ctx, id);

  const [stops, assignedCount] = await Promise.all([
    RouteStop.find({ schoolId: ctx.schoolId, routeId: route._id, isActive: true })
      .sort({ sequence: 1 })
      .lean(),
    TransportAssignment.countDocuments({
      schoolId: ctx.schoolId,
      routeId: route._id,
      ...assignmentInForceAt(),
    }),
  ]);

  return {
    ...route,
    // Human-ordered at the API boundary; GeoJSON order inside (utils/geo.js).
    stops: stops.map((s) => ({ ...s, coordinates: fromPoint(s.location) })),
    assignedStudentCount: assignedCount,
  };
}

export const createRoute = (ctx, data, options) => routeCrud.create(ctx, normalizeRoute(data), options);

export const updateRoute = (ctx, id, data, options) =>
  routeCrud.update(ctx, id, normalizeRoute(data), options);

/** Accept a human-ordered path at the boundary and store GeoJSON. */
function normalizeRoute(data) {
  if (!Array.isArray(data.path)) return data;

  const coordinates = data.path.map(({ lat, lng }) => toPoint(lat, lng).coordinates);
  const { path: _dropped, ...rest } = data;

  return {
    ...rest,
    path: coordinates.length >= 2 ? { type: 'LineString', coordinates } : undefined,
    distanceKm:
      coordinates.length >= 2
        ? Number((pathLengthMeters(data.path) / 1000).toFixed(2))
        : rest.distanceKm,
  };
}

/* -------------------------------------------------------------------------- */
/* Stops                                                                      */
/* -------------------------------------------------------------------------- */

export async function listStops(ctx, routeId) {
  // Confirms the route is ours before listing anything under it.
  const route = await routeRepo.findByIdOrFail(ctx, routeId);

  const stops = await RouteStop.find({ schoolId: ctx.schoolId, routeId: route._id })
    .sort({ sequence: 1 })
    .lean();

  return stops.map((s) => ({ ...s, coordinates: fromPoint(s.location) }));
}

/**
 * Add a stop.
 *
 * Without a sequence it goes on the end. With one, the stops at and after that
 * position shift down — which is what "insert before stop 3" has to mean.
 */
/**
 * One school stop per route, and no more.
 *
 * `isSchool` marks the end a run begins and finishes at — the campus. Two of
 * them on one route means the crew screen, the ETA and every "where does this
 * run end" question have two answers and no way to choose, and the one that
 * loses is whichever the code happened to read second. Caught on the way in,
 * where the office can still see which stop they meant.
 */
async function assertSingleSchoolStop(ctx, routeId, { exceptStopId, session } = {}) {
  const query = RouteStop.findOne({
    schoolId: ctx.schoolId,
    routeId,
    isSchool: true,
    ...(exceptStopId ? { _id: { $ne: exceptStopId } } : {}),
  }).select('name');

  const existing = await (session ? query.session(session).lean() : query.lean());

  if (existing) {
    throw new AppError(
      ERROR_CODES.CONFLICT,
      `${existing.name} is already the school stop on this route. A run has one campus end, not two.`,
    );
  }
}

export async function addStop(ctx, routeId, data, { req } = {}) {
  const route = await routeRepo.findByIdOrFail(ctx, routeId);

  return withTransaction(async (session) => {
    const existing = await RouteStop.find({ schoolId: ctx.schoolId, routeId: route._id })
      .sort({ sequence: 1 })
      .session(session)
      .lean();

    if (data.isSchool) await assertSingleSchoolStop(ctx, route._id, { session });

    const sequence = data.sequence ?? existing.length + 1;

    if (sequence < 1 || sequence > existing.length + 1) {
      throw new AppError(
        ERROR_CODES.ROUTE_STOP_SEQUENCE_INVALID,
        `Position must be between 1 and ${existing.length + 1}.`,
      );
    }

    /*
     * Shift downwards, highest first. Going the other way would momentarily put
     * two stops at the same sequence and trip the unique index.
     */
    const toShift = existing.filter((s) => s.sequence >= sequence).reverse();
    for (const stop of toShift) {
      await RouteStop.updateOne(
        { _id: stop._id },
        { $set: { sequence: stop.sequence + 1 } },
        { session },
      );
    }

    const [stop] = await RouteStop.create(
      [
        {
          schoolId: ctx.schoolId,
          routeId: route._id,
          name: data.name,
          landmark: data.landmark,
          sequence,
          location: toPoint(data.lat, data.lng),
          geofenceRadiusMeters: data.geofenceRadiusMeters,
          morningArrivalTime: data.morningArrivalTime,
          afternoonArrivalTime: data.afternoonArrivalTime,
          dwellMinutes: data.dwellMinutes,
          isSchool: data.isSchool,
          notes: data.notes,
        },
      ],
      session ? { session, ordered: true } : {},
    );

    await recordAudit({
      action: AUDIT_ACTION.ROUTE_UPDATED,
      req,
      schoolId: ctx.schoolId,
      target: { type: 'Route', id: route._id, publicId: route.publicId, label: route.name },
      context: { change: 'stop added', stop: stop.name, sequence },
      session,
    });

    return stop;
  });
}

export async function updateStop(ctx, stopId, data, { req } = {}) {
  const stop = await stopRepo.findByIdOrFail(ctx, stopId, { lean: false });

  const { lat, lng, sequence: _sequenceIgnored, ...rest } = data;

  if (rest.isSchool && !stop.isSchool) {
    await assertSingleSchoolStop(ctx, stop.routeId, { exceptStopId: stop._id });
  }

  // Sequence changes go through `reorderStops`, which can keep the set consistent.
  Object.assign(stop, rest);
  if (lat !== undefined && lng !== undefined) {
    stop.location = toPoint(lat, lng);
  }
  await stop.save();

  await recordAudit({
    action: AUDIT_ACTION.ROUTE_UPDATED,
    req,
    schoolId: ctx.schoolId,
    target: { type: 'RouteStop', id: stop._id, publicId: stop.publicId, label: stop.name },
    context: { change: 'stop updated' },
  });

  return stop.toObject();
}

/**
 * Reorder a route's stops.
 *
 * Takes the complete list of stop ids in their new order and rewrites every
 * sequence. Rewriting the whole set rather than applying a delta is what keeps
 * it consistent: there is no intermediate state in which two stops share a
 * position, and a partial failure rolls back.
 */
export async function reorderStops(ctx, routeId, orderedStopIds, { req } = {}) {
  const route = await routeRepo.findByIdOrFail(ctx, routeId);

  return withTransaction(async (session) => {
    const stops = await RouteStop.find({ schoolId: ctx.schoolId, routeId: route._id })
      .session(session)
      .lean();

    const known = new Set(stops.map((s) => String(s._id)));
    const requested = orderedStopIds.map(String);

    if (requested.length !== stops.length || !requested.every((id) => known.has(id))) {
      throw new AppError(
        ERROR_CODES.ROUTE_STOP_SEQUENCE_INVALID,
        'The new order must list every stop on this route exactly once.',
      );
    }
    if (new Set(requested).size !== requested.length) {
      throw new AppError(ERROR_CODES.ROUTE_STOP_SEQUENCE_INVALID, 'A stop was listed more than once.');
    }

    /*
     * Park every stop at a negative sequence first. The unique index on
     * (routeId, sequence) means a direct rewrite would collide with a position
     * not yet vacated; negatives are a range nothing else occupies.
     */
    for (const [index, stopId] of requested.entries()) {
      await RouteStop.updateOne({ _id: stopId }, { $set: { sequence: -(index + 1) } }, { session });
    }
    for (const [index, stopId] of requested.entries()) {
      await RouteStop.updateOne({ _id: stopId }, { $set: { sequence: index + 1 } }, { session });
    }

    await recordAudit({
      action: AUDIT_ACTION.ROUTE_UPDATED,
      req,
      schoolId: ctx.schoolId,
      target: { type: 'Route', id: route._id, publicId: route.publicId, label: route.name },
      context: { change: 'stops reordered', count: requested.length },
      session,
    });

    return RouteStop.find({ schoolId: ctx.schoolId, routeId: route._id })
      .sort({ sequence: 1 })
      .session(session)
      .lean();
  });
}

/**
 * Remove a stop.
 *
 * Refused while children are assigned to it: deleting it would leave their
 * assignments pointing at nothing, and the manifest would quietly lose a pickup
 * point. The office reassigns first.
 */
export async function removeStop(ctx, stopId, { req } = {}) {
  const stop = await stopRepo.findByIdOrFail(ctx, stopId);

  const assigned = await TransportAssignment.countDocuments({
    schoolId: ctx.schoolId,
    $or: [{ pickupStopId: stop._id }, { dropStopId: stop._id }],
    ...assignmentInForceAt(),
  });

  if (assigned > 0) {
    throw conflict(
      `${assigned} student${assigned === 1 ? ' is' : 's are'} assigned to this stop. Reassign them before removing it.`,
      ERROR_CODES.CONFLICT,
      { assignedStudents: assigned },
    );
  }

  return withTransaction(async (session) => {
    await RouteStop.deleteOne({ _id: stop._id, schoolId: ctx.schoolId }, { session });

    // Close the gap so sequences stay contiguous.
    const remaining = await RouteStop.find({ schoolId: ctx.schoolId, routeId: stop.routeId })
      .sort({ sequence: 1 })
      .session(session)
      .lean();

    for (const [index, s] of remaining.entries()) {
      if (s.sequence !== index + 1) {
        await RouteStop.updateOne({ _id: s._id }, { $set: { sequence: index + 1 } }, { session });
      }
    }

    await recordAudit({
      action: AUDIT_ACTION.ROUTE_UPDATED,
      req,
      schoolId: ctx.schoolId,
      target: { type: 'Route', id: stop.routeId },
      context: { change: 'stop removed', stop: stop.name },
      session,
    });

    return { removed: stop.publicId, remaining: remaining.length };
  });
}

/* -------------------------------------------------------------------------- */

/** Transaction when the deployment supports one; see transportAssignmentService. */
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

/**
 * Put the campus on a route, as the end a run begins and finishes at.
 *
 * One call rather than a form, because every field of it is already known:
 * the name is the school's, the point is the school's, and the position is
 * the last stop of the list — a morning collects its children and arrives
 * here. An afternoon walks the same list the other way, which is why one stop
 * serves both and the flag is `isSchool` rather than `isLastStop`.
 *
 * Idempotent: if the route already has a school stop, its position and
 * coordinates are brought back into line with the campus instead of a second
 * one being created.
 */
export async function ensureSchoolStop(ctx, routeId, { req } = {}) {
  const route = await routeRepo.findByIdOrFail(ctx, routeId);

  const school = await School.findById(ctx.schoolId).select('name location').lean();

  if (!school?.location) {
    throw conflict(
      'The school has no location yet. Set the campus on the map in Settings, then add it to the route.',
      ERROR_CODES.CONFLICT,
      { missing: 'SCHOOL_LOCATION' },
    );
  }

  const existing = await RouteStop.findOne({
    schoolId: ctx.schoolId,
    routeId: route._id,
    isSchool: true,
  });

  if (existing) {
    existing.location = school.location;
    await existing.save();
    return existing.toObject();
  }

  const last = await RouteStop.find({ schoolId: ctx.schoolId, routeId: route._id })
    .sort({ sequence: -1 })
    .limit(1)
    .lean();

  const stop = await RouteStop.create({
    schoolId: ctx.schoolId,
    routeId: route._id,
    name: school.name,
    sequence: (last[0]?.sequence ?? 0) + 1,
    location: school.location,
    isSchool: true,
  });

  await recordAudit({
    action: AUDIT_ACTION.ROUTE_UPDATED,
    req,
    schoolId: ctx.schoolId,
    target: { type: 'Route', id: route._id, publicId: route.publicId, label: route.name },
    context: { change: 'school stop added', stop: stop.name },
  });

  return stop.toObject();
}

export default {
  listRoutes,
  getRoute,
  createRoute,
  updateRoute,
  listStops,
  addStop,
  updateStop,
  reorderStops,
  removeStop,
  ensureSchoolStop,
};
