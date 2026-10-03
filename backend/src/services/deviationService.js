/**
 * Route deviations — the half of `docs/WORKFLOWS.md §4` that was missing.
 *
 * Detection has worked since M5: `geofenceService` raises a
 * `RouteDeviationEvent` once a bus is off its corridor far enough, long enough,
 * with a GPS fix accurate enough to believe. Steps 4 and 6 — the caretaker says
 * *why*, an administrator resolves it — had no route and no screen, so the
 * operations dashboard could report "two buses off route with no reason given"
 * and clicking through led nowhere.
 *
 * The two halves are deliberately separate permissions. A caretaker explains;
 * an administrator decides whether the explanation closes the matter. Letting
 * the crew resolve their own deviation would make the record self-certifying,
 * which is the one thing it must not be — a bus off its route with children on
 * board is exactly the event somebody else should sign off.
 */
import { RouteDeviationEvent } from '../models/RouteDeviationEvent.js';
import { Trip } from '../models/Trip.js';
import { notFound, forbidden, conflict } from '../errors/AppError.js';
import { recordAudit } from './auditService.js';
import { notify } from './notificationService.js';
import { parsePagination } from '../utils/pagination.js';
import {
  DEVIATION_STATUS,
  AUDIT_ACTION,
  NOTIFICATION_EVENT,
} from '../constants/domain.js';

const POPULATE = [
  { path: 'busId', select: 'fleetNumber publicId' },
  { path: 'routeId', select: 'name code' },
  { path: 'tripId', select: 'publicId tripType serviceDate status' },
  { path: 'reportedBy', select: 'firstName lastName role' },
  { path: 'resolvedBy', select: 'firstName lastName role' },
];

/** Open means "still wants a human": detected, acknowledged, or explained. */
const OPEN_STATUSES = [
  DEVIATION_STATUS.DETECTED,
  DEVIATION_STATUS.ACKNOWLEDGED,
  DEVIATION_STATUS.AUTHORIZED,
];

export async function listDeviations(ctx, query = {}) {
  const { page, limit, skip } = parsePagination(query);

  const filter = { schoolId: ctx.schoolId };
  if (query.status) filter.status = query.status;
  if (query.open === 'true') filter.status = { $in: OPEN_STATUSES };
  if (query.tripId) filter.tripId = query.tripId;
  if (query.busId) filter.busId = query.busId;

  const sinceHours = Number.parseInt(query.sinceHours, 10);
  if (Number.isInteger(sinceHours) && sinceHours > 0) {
    filter.detectedAt = { $gte: new Date(Date.now() - sinceHours * 3_600_000) };
  }

  const [items, total] = await Promise.all([
    RouteDeviationEvent.find(filter)
      .populate(POPULATE)
      .sort({ detectedAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    RouteDeviationEvent.countDocuments(filter),
  ]);

  return { items, total, page, limit };
}

export async function getDeviation(ctx, id) {
  const event = await RouteDeviationEvent.findOne({ _id: id, schoolId: ctx.schoolId })
    .populate(POPULATE)
    .lean();

  if (!event) throw notFound('Deviation');
  return event;
}

/**
 * The crew's half: why the bus left its route.
 *
 * Restricted to the crew actually on that trip. A caretaker on bus three has no
 * standing to explain what bus seven was doing, and `trackingService` already
 * establishes crew membership the same way — by `staffId` against the trip's
 * driver and caretaker.
 *
 * Giving a reason moves the event to AUTHORIZED, not RESOLVED: it is now
 * explained, and still waiting for somebody to agree.
 */
export async function explainDeviation(ctx, id, { reason, note }, { req } = {}) {
  const event = await RouteDeviationEvent.findOne({ _id: id, schoolId: ctx.schoolId });
  if (!event) throw notFound('Deviation');

  if (event.status === DEVIATION_STATUS.RESOLVED) {
    throw conflict('That deviation has already been resolved.');
  }

  const principal = req?.user;
  const staffId = principal?.staffId ? String(principal.staffId) : null;

  // A school administrator may record a reason on the crew's behalf — they
  // hold `route_deviation.resolve`, which is the wider capability.
  const isCrewOnThisTrip = await (async () => {
    if (!staffId) return false;
    const trip = await Trip.findById(event.tripId).select('driverId caretakerId').lean();
    if (!trip) return false;
    return String(trip.driverId) === staffId || String(trip.caretakerId) === staffId;
  })();

  if (!isCrewOnThisTrip && !principal?.permissions?.has('route_deviation.resolve')) {
    throw forbidden('Only the crew on that trip can give a reason for it.');
  }

  event.reason = reason;
  event.reasonNote = note;
  event.reportedBy = principal?.id ?? null;
  event.reportedAt = new Date();
  event.status = DEVIATION_STATUS.AUTHORIZED;
  await event.save();

  await recordAudit({
    action: AUDIT_ACTION.DEVIATION_RESOLVED,
    req,
    schoolId: ctx.schoolId,
    target: { type: 'RouteDeviationEvent', id: event._id, publicId: event.publicId },
    context: { change: 'reason given', reason },
  });

  // The office is told, because an explained deviation still needs signing off
  // and nobody watches a list they have no reason to open.
  notify({
    event: NOTIFICATION_EVENT.ROUTE_DEVIATION,
    schoolId: ctx.schoolId,
    tripId: event.tripId,
    notifyStaff: true,
    title: 'A route deviation was explained',
    body: `${reason.replace(/_/g, ' ').toLowerCase()}${note ? ` — ${note}` : ''}`,
  });

  return getDeviation(ctx, event._id);
}

/**
 * The office's half: this one is dealt with.
 *
 * A note is required. "Resolved" with no account of why is the same as an open
 * event nobody will look at again, and this is a safety record — `CLAUDE.md`
 * says these are retained according to policy and never silently discarded.
 */
export async function resolveDeviation(ctx, id, { note }, { req } = {}) {
  const event = await RouteDeviationEvent.findOne({ _id: id, schoolId: ctx.schoolId });
  if (!event) throw notFound('Deviation');

  if (event.status === DEVIATION_STATUS.RESOLVED) {
    throw conflict('That deviation has already been resolved.');
  }

  event.status = DEVIATION_STATUS.RESOLVED;
  event.resolvedAt = new Date();
  event.resolvedBy = req?.user?.id ?? null;
  event.resolutionNote = note;
  await event.save();

  await recordAudit({
    action: AUDIT_ACTION.DEVIATION_RESOLVED,
    req,
    schoolId: ctx.schoolId,
    target: { type: 'RouteDeviationEvent', id: event._id, publicId: event.publicId },
    context: { note },
  });

  return getDeviation(ctx, event._id);
}

/** What the crew sees: the open deviations on the trip they are running. */
export function deviationsForTrip(ctx, tripId) {
  return RouteDeviationEvent.find({
    schoolId: ctx.schoolId,
    tripId,
    status: { $in: OPEN_STATUSES },
  })
    .populate(POPULATE)
    .sort({ detectedAt: -1 })
    .lean();
}

export default {
  listDeviations,
  getDeviation,
  explainDeviation,
  resolveDeviation,
  deviationsForTrip,
};
