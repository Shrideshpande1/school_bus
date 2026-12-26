/**
 * Bus devices (ADR-003).
 *
 * A device reports where a bus is; the bus is what the report is about. Keeping
 * them separate is what lets a caretaker replace a phone without the vehicle
 * changing identity.
 *
 * Revocation is the operationally important part. A lost phone still reporting
 * a position is worse than no position at all, because the map looks live while
 * being wrong — so a revoked device is rejected at ingest, and the record is
 * kept rather than deleted because it is part of that trip's history.
 */
import { BusDevice } from '../models/BusDevice.js';
import { Trip } from '../models/Trip.js';
import { busRepo, deviceRepo } from '../repositories/index.js';
import { recordAudit } from './auditService.js';
import {
  notFound,
  conflict,
  tripNotActive,
  deviceRevoked,
  noActiveAssignment,
} from '../errors/AppError.js';
import { AUDIT_ACTION, DEVICE_STATUS, isTripActive } from '../constants/domain.js';
import { asEnum, asString, parseFilters } from '../utils/pagination.js';
import { env } from '../config/env.js';

export function listDevices(ctx, query) {
  const filters = parseFilters(query, {
    busId: asString,
    status: asEnum(Object.values(DEVICE_STATUS)),
  });

  return deviceRepo.list(ctx, {
    filter: filters,
    query,
    populate: [
      { path: 'busId', select: 'fleetNumber registrationNumber publicId' },
      { path: 'userId', select: 'firstName lastName role publicId' },
    ],
    defaultSort: { lastSeenAt: -1 },
  });
}

/**
 * Register a device against a bus.
 *
 * Re-registering a device the school already knows reactivates it rather than
 * failing. A caretaker reinstalling the app should not need an administrator,
 * and a previously revoked device coming back is worth recording.
 */
export async function registerDevice(ctx, data, { req } = {}) {
  /*
   * Through the repository, not `Bus.findOne`: the repository applies the
   * relationship scope as well as the tenant, so a contractor cannot register
   * a device — and with it a GPS feed — against a rival's bus. It answers
   * "not found" rather than "forbidden" for a bus in the same school that is
   * not theirs, which is the right disclosure.
   */
  const bus = await busRepo.findById(ctx, data.busId, { select: 'fleetNumber publicId' });

  if (!bus) throw notFound('Bus');

  const existing = await BusDevice.findOne({ schoolId: ctx.schoolId, deviceId: data.deviceId });

  if (existing) {
    const wasRevoked = existing.status === DEVICE_STATUS.REVOKED;

    Object.assign(existing, {
      busId: bus._id,
      label: data.label ?? existing.label,
      deviceType: data.deviceType ?? existing.deviceType,
      userId: data.userId ?? existing.userId,
      platform: data.platform ?? existing.platform,
      osVersion: data.osVersion ?? existing.osVersion,
      appVersion: data.appVersion ?? existing.appVersion,
      status: DEVICE_STATUS.ACTIVE,
      revokedAt: null,
      revokedBy: null,
      revokedReason: null,
    });
    await existing.save();

    await recordAudit({
      action: AUDIT_ACTION.DEVICE_REGISTERED,
      req,
      schoolId: ctx.schoolId,
      target: { type: 'BusDevice', id: existing._id, publicId: existing.publicId, label: existing.label },
      context: { bus: bus.fleetNumber, reactivated: wasRevoked },
    });

    return existing.toObject();
  }

  const device = await BusDevice.create({
    ...data,
    schoolId: ctx.schoolId,
    busId: bus._id,
    registeredBy: req?.user?.id,
  });

  await recordAudit({
    action: AUDIT_ACTION.DEVICE_REGISTERED,
    req,
    schoolId: ctx.schoolId,
    target: { type: 'BusDevice', id: device._id, publicId: device.publicId, label: device.label },
    context: { bus: bus.fleetNumber },
  });

  return device.toObject();
}

/**
 * Enrol the phone a crew member is actually holding, for the trip they are
 * actually running.
 *
 * `registerDevice` above is an administrator's tool: it binds any device to any
 * bus and is gated on `device.register`, which neither `DRIVER` nor `CARETAKER`
 * holds. That left the crew app unable to report a position at all — the device
 * id it sends has to exist before `trackingService.authorizeFix` will accept a
 * fix, and nobody could create one without an administrator doing it by hand
 * for every phone in the fleet. In practice that meant no bus ever reported.
 *
 * So this is the narrow version of the same thing, and every narrowing matters:
 * the bus is never taken from the request, it is read off the trip; the caller
 * must be the driver or the caretaker recorded on that trip; and the trip must
 * be one that is actually running. A crew member can therefore enrol a phone
 * against the vehicle they are sitting in, during the journey they are making,
 * and against nothing else. It is audited like any other registration.
 */
export async function enrolForTrip(ctx, { tripId, deviceId, ...data }, { req } = {}) {
  const trip = await Trip.findOne({ _id: tripId, schoolId: ctx.schoolId })
    .select('status busId driverId caretakerId publicId')
    .lean();

  if (!trip) throw notFound('Trip');

  if (!isTripActive(trip.status)) throw tripNotActive(trip.status);

  /*
   * `staffId` is the driver/caretaker record, not the user — the same identity
   * `authorizeFix` checks, so a device cannot be enrolled by anyone who would
   * then be refused when they tried to use it.
   */
  const staffId = req?.user?.staffId ? String(req.user.staffId) : null;
  const isCrew =
    staffId && (String(trip.driverId) === staffId || String(trip.caretakerId) === staffId);

  if (!isCrew) throw noActiveAssignment();

  const existing = await BusDevice.findOne({ schoolId: ctx.schoolId, deviceId });

  /*
   * A revoked device does not re-enrol itself. Revocation is how a school
   * stops a lost or stolen phone reporting, and a path that let the phone undo
   * that by asking again would make the control worthless. It takes an
   * administrator, through `registerDevice`.
   */
  if (existing?.status === DEVICE_STATUS.REVOKED) throw deviceRevoked();

  if (existing) {
    existing.busId = trip.busId;
    existing.userId = req?.user?.id ?? existing.userId;
    existing.label = data.label ?? existing.label;
    existing.platform = data.platform ?? existing.platform;
    existing.appVersion = data.appVersion ?? existing.appVersion;
    existing.status = DEVICE_STATUS.ACTIVE;
    await existing.save();

    await recordAudit({
      action: AUDIT_ACTION.DEVICE_REGISTERED,
      req,
      schoolId: ctx.schoolId,
      target: { type: 'BusDevice', id: existing._id, publicId: existing.publicId, label: existing.label },
      context: { trip: trip.publicId, selfEnrolled: true, rebound: String(existing.busId) !== String(trip.busId) },
    });

    return existing.toObject();
  }

  const device = await BusDevice.create({
    ...data,
    deviceId,
    schoolId: ctx.schoolId,
    busId: trip.busId,
    userId: req?.user?.id,
    deviceType: data.deviceType ?? 'PHONE',
    registeredBy: req?.user?.id,
  });

  await recordAudit({
    action: AUDIT_ACTION.DEVICE_REGISTERED,
    req,
    schoolId: ctx.schoolId,
    target: { type: 'BusDevice', id: device._id, publicId: device.publicId, label: device.label },
    context: { trip: trip.publicId, selfEnrolled: true },
  });

  return device.toObject();
}

export async function revokeDevice(ctx, id, { reason, req } = {}) {
  const device = await deviceRepo.findByIdOrFail(ctx, id, { lean: false });

  if (device.status === DEVICE_STATUS.REVOKED) {
    throw conflict('That device has already been revoked.');
  }

  device.status = DEVICE_STATUS.REVOKED;
  device.revokedAt = new Date();
  device.revokedBy = req?.user?.id;
  device.revokedReason = reason;
  await device.save();

  await recordAudit({
    action: AUDIT_ACTION.DEVICE_REVOKED,
    req,
    schoolId: ctx.schoolId,
    target: { type: 'BusDevice', id: device._id, publicId: device.publicId, label: device.label },
    context: { reason },
  });

  return device.toObject();
}

/**
 * Resolve a device for GPS ingest.
 *
 * Returns null rather than throwing for an unknown or revoked device: the
 * caller decides how to respond, and the tracking endpoint must not leak which
 * device identifiers exist.
 */
export async function activeDeviceFor(ctx, deviceId) {
  const device = await BusDevice.findOne({
    schoolId: ctx.schoolId,
    deviceId,
    status: DEVICE_STATUS.ACTIVE,
  }).lean();

  return device ?? null;
}

/** Record contact from a device. Called on every GPS ping. */
export function touchDevice(deviceObjectId, { withLocation = false } = {}) {
  const now = new Date();
  const update = { lastSeenAt: now };
  if (withLocation) update.lastLocationAt = now;

  return BusDevice.updateOne({ _id: deviceObjectId }, { $set: update });
}

/**
 * Devices that have gone quiet.
 *
 * "Offline" is deliberately a longer silence than the GPS staleness thresholds:
 * a bus between fixes is not an offline device, and conflating the two would
 * fill the dashboard with alerts every time a phone changed cell tower.
 */
export function offlineDevices(ctx, { minutes } = {}) {
  const threshold = minutes ?? Math.ceil(env.GPS_STALE_CRITICAL_SECONDS / 60);
  const cutoff = new Date(Date.now() - threshold * 60_000);

  return BusDevice.find({
    schoolId: ctx.schoolId,
    status: DEVICE_STATUS.ACTIVE,
    $or: [{ lastSeenAt: { $lt: cutoff } }, { lastSeenAt: null }],
    ...(ctx.scope ? ctx.scope.filterFor('Device') : {}),
  })
    .populate('busId', 'fleetNumber publicId')
    .sort({ lastSeenAt: 1 })
    .lean();
}

export default {
  listDevices,
  registerDevice,
  revokeDevice,
  activeDeviceFor,
  touchDevice,
  offlineDevices,
};
