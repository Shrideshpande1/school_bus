/**
 * Emergencies (docs/WORKFLOWS.md §5).
 *
 * Raising one is the single path in this codebase with no obstacles in front of
 * it. Everywhere else validation refuses bad input; here the design assumption
 * is that whoever pressed the button is in a situation where every second of
 * friction is a cost, so a type and a location are enough and nothing can
 * reject the attempt.
 *
 * What happens next is deliberately wide: the school is told, the trip is
 * flagged, and the parents of the children *on that bus* are told — because
 * they will hear about it anyway, and hearing it from the school first is
 * better than hearing it from another parent.
 *
 * Nothing here deletes. Resolution is a state change with a note, so the record
 * of what happened and who handled it survives permanently.
 */
import mongoose from 'mongoose';
import { EmergencyEvent } from '../models/EmergencyEvent.js';
import { Trip } from '../models/Trip.js';
import { Bus } from '../models/Bus.js';
import { TripStudent } from '../models/TripStudent.js';
import { School } from '../models/School.js';
import { User } from '../models/User.js';
import { recordAudit } from './auditService.js';
import { notify } from './notificationService.js';
import { broadcast } from '../sockets/index.js';
import { AppError, notFound, conflict } from '../errors/AppError.js';
import { ERROR_CODES } from '../constants/errorCodes.js';
import {
  EMERGENCY_TYPE,
  INCIDENT_STATUS,
  TRIP_STATUS,
  AUDIT_ACTION,
  MANIFEST_STATUS,
  NOTIFICATION_EVENT,
  canTransition,
} from '../constants/domain.js';
import { ROLES } from '../constants/roles.js';
import { toPoint } from '../utils/geo.js';
import { logger } from '../config/logger.js';

const log = logger.child({ module: 'emergency' });

/** Plain-language type, for a message somebody reads under pressure. */
const TYPE_LABEL = {
  [EMERGENCY_TYPE.MEDICAL]: 'Medical emergency',
  [EMERGENCY_TYPE.ACCIDENT]: 'Road accident',
  [EMERGENCY_TYPE.STUDENT_SAFETY]: 'Student safety',
  [EMERGENCY_TYPE.VEHICLE]: 'Vehicle emergency',
  [EMERGENCY_TYPE.SECURITY]: 'Security concern',
  [EMERGENCY_TYPE.OTHER]: 'Emergency',
};

/* -------------------------------------------------------------------------- */
/* Raising                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Raise an emergency.
 *
 * @param {object} params
 * @param {string} params.type      one of EMERGENCY_TYPE
 * @param {{lat,lng}} params.location captured by the device
 * @param {string} [params.tripId]  when raised from a running trip
 * @param {string} [params.description] optional, deliberately
 */
export async function raiseEmergency(ctx, params, { req } = {}) {
  const { type, location, locationAccuracy, tripId, description } = params;

  if (!location?.lat || !location?.lng) {
    throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'An emergency must record where it happened.');
  }

  /*
   * Context is gathered best-effort. A crew member raising an emergency from a
   * bus with no active trip — at the depot, before setting off — must still be
   * able to; the record simply carries less.
   */
  const trip = tripId
    ? await Trip.findOne({ _id: tripId, schoolId: ctx.schoolId })
        .select('_id publicId busId routeId status')
        .lean()
    : null;

  const bus = trip?.busId
    ? await Bus.findById(trip.busId).select('fleetNumber registrationNumber').lean()
    : null;

  /* Who was on board at this moment, frozen. */
  const onboard = trip
    ? await TripStudent.find({ tripId: trip._id, status: MANIFEST_STATUS.ONBOARD })
        .select('studentId studentName')
        .lean()
    : [];

  const emergency = await EmergencyEvent.create({
    schoolId: ctx.schoolId,
    type,
    description,
    busId: trip?.busId ?? null,
    tripId: trip?._id ?? null,
    routeId: trip?.routeId ?? null,
    triggeredBy: req?.user?.id,
    triggeredByName: req?.user?.fullName,
    triggeredByRole: req?.user?.role,
    location: toPoint(location.lat, location.lng),
    locationAccuracy,
    studentsOnboard: onboard.length,
    studentIds: onboard.map((s) => s.studentId),
    status: INCIDENT_STATUS.OPEN,
    raisedAt: new Date(),
  });

  /* Flag the trip, so the fleet view shows it without a separate lookup. */
  if (trip && canTransition(trip.status, TRIP_STATUS.EMERGENCY)) {
    await Trip.updateOne(
      { _id: trip._id },
      {
        $set: { status: TRIP_STATUS.EMERGENCY },
        $push: {
          timeline: {
            at: new Date(),
            type: 'EMERGENCY_RAISED',
            message: `${TYPE_LABEL[type]} raised by ${req?.user?.fullName ?? 'crew'}`,
            actorId: req?.user?.id,
            location: toPoint(location.lat, location.lng),
          },
        },
      },
    );
  }

  await alert(ctx, emergency, { bus, trip, onboard });

  await recordAudit({
    action: AUDIT_ACTION.EMERGENCY_TRIGGERED,
    req,
    schoolId: ctx.schoolId,
    target: { type: 'EmergencyEvent', id: emergency._id, publicId: emergency.publicId },
    context: {
      emergencyType: type,
      bus: bus?.fleetNumber,
      trip: trip?.publicId,
      studentsOnboard: onboard.length,
    },
  });

  log.error(
    {
      emergency: emergency.publicId,
      type,
      bus: bus?.fleetNumber,
      studentsOnboard: onboard.length,
      raisedBy: req?.user?.fullName,
    },
    'EMERGENCY RAISED',
  );

  return { emergency: emergency.toObject(), bus, studentsOnboard: onboard.length };
}

/**
 * Tell everyone who needs to know.
 *
 * Staff first and unconditionally. Parents of the children aboard second — they
 * will hear about it regardless, and hearing it from the school is better than
 * hearing it from another parent at the gate.
 */
async function alert(ctx, emergency, { bus, trip, onboard }) {
  const school = await School.findById(ctx.schoolId).select('name emergencyContact').lean();

  const staff = await User.find({
    schoolId: ctx.schoolId,
    status: 'ACTIVE',
    role: { $in: [ROLES.SCHOOL_ADMIN, ROLES.TRANSPORT_MANAGER] },
  })
    .select('_id')
    .lean();

  const staffIds = staff.map((s) => String(s._id));

  /* Pushed to every open school screen immediately, ahead of the inbox. */
  broadcast(
    'emergency:raised',
    {
      emergencyId: emergency.publicId,
      type: emergency.type,
      label: TYPE_LABEL[emergency.type],
      busId: emergency.busId ? String(emergency.busId) : null,
      fleetNumber: bus?.fleetNumber ?? null,
      tripId: emergency.tripId ? String(emergency.tripId) : null,
      studentsOnboard: emergency.studentsOnboard,
      raisedBy: emergency.triggeredByName,
      location: { lat: emergency.location.coordinates[1], lng: emergency.location.coordinates[0] },
      raisedAt: emergency.raisedAt,
    },
    { schoolId: String(ctx.schoolId), busId: emergency.busId ? String(emergency.busId) : undefined },
  );

  notify({
    event: NOTIFICATION_EVENT.EMERGENCY_RAISED,
    schoolId: String(ctx.schoolId),
    userIds: staffIds,
    busFleetNumber: bus?.fleetNumber ?? 'a bus',
    tripId: trip ? String(trip._id) : undefined,
    busId: emergency.busId ? String(emergency.busId) : undefined,
    occurredAt: emergency.raisedAt,
    detail: {
      summary:
        `${TYPE_LABEL[emergency.type]} on ${bus?.fleetNumber ?? 'a bus'}` +
        `${emergency.studentsOnboard ? ` with ${emergency.studentsOnboard} student(s) on board` : ''}.` +
        ` Raised by ${emergency.triggeredByName ?? 'crew'}.`,
    },
  });

  /*
   * Parents are told that something happened and that the school is handling
   * it. Deliberately not what: the school decides what detail to share, and a
   * message generated from an enum is the wrong place for it.
   */
  for (const student of onboard) {
    notify({
      event: NOTIFICATION_EVENT.EMERGENCY_RAISED,
      schoolId: String(ctx.schoolId),
      studentId: String(student.studentId),
      studentName: student.studentName,
      busFleetNumber: bus?.fleetNumber ?? 'the bus',
      busId: emergency.busId ? String(emergency.busId) : undefined,
      tripId: trip ? String(trip._id) : undefined,
      occurredAt: emergency.raisedAt,
      detail: {
        summary:
          `The school has been alerted to an incident on ${bus?.fleetNumber ?? 'your child’s bus'}` +
          ` and is responding. ${school?.emergencyContact?.phone ? `Contact the school on ${school.emergencyContact.phone}.` : 'The school will be in touch.'}`,
      },
    });
  }

  await EmergencyEvent.updateOne(
    { _id: emergency._id },
    { $set: { notifiedUserIds: staff.map((s) => s._id) } },
  );
}

/* -------------------------------------------------------------------------- */
/* Handling                                                                   */
/* -------------------------------------------------------------------------- */

/** Somebody at the school has seen it. Separate from resolving it. */
export async function acknowledge(ctx, emergencyId, { req } = {}) {
  const emergency = await findOrFail(ctx, emergencyId);

  if (emergency.status !== INCIDENT_STATUS.OPEN) {
    throw conflict('That emergency has already been picked up.');
  }

  emergency.status = INCIDENT_STATUS.ACKNOWLEDGED;
  emergency.acknowledgedAt = new Date();
  emergency.acknowledgedBy = req?.user?.id;
  await emergency.save();

  broadcast(
    'emergency:acknowledged',
    { emergencyId: emergency.publicId, by: req?.user?.fullName },
    { schoolId: String(ctx.schoolId) },
  );

  return emergency.toObject();
}

/** Append a note while it is still live. Never replaces what came before. */
export async function addUpdate(ctx, emergencyId, note, { req } = {}) {
  const emergency = await findOrFail(ctx, emergencyId);

  emergency.updates.push({ note, byUserId: req?.user?.id, byName: req?.user?.fullName });
  await emergency.save();

  broadcast(
    'emergency:update',
    { emergencyId: emergency.publicId, note, by: req?.user?.fullName },
    { schoolId: String(ctx.schoolId) },
  );

  return emergency.toObject();
}

/**
 * Close it.
 *
 * A note is required. An emergency that was resolved without anybody recording
 * how is indistinguishable, months later, from one that was simply dismissed.
 */
export async function resolveEmergency(ctx, emergencyId, { note, req } = {}) {
  if (!note?.trim()) {
    throw new AppError(
      ERROR_CODES.VALIDATION_ERROR,
      'Record what happened and how it was resolved. This is kept permanently.',
    );
  }

  const emergency = await findOrFail(ctx, emergencyId);

  if (emergency.status === INCIDENT_STATUS.RESOLVED || emergency.status === INCIDENT_STATUS.CLOSED) {
    throw conflict('That emergency has already been resolved.');
  }

  emergency.status = INCIDENT_STATUS.RESOLVED;
  emergency.resolvedAt = new Date();
  emergency.resolvedBy = req?.user?.id;
  emergency.resolutionNote = note;
  await emergency.save();

  /* Bring the trip back, if it is still running and nothing else is wrong. */
  if (emergency.tripId) {
    const trip = await Trip.findById(emergency.tripId).select('status').lean();

    if (trip?.status === TRIP_STATUS.EMERGENCY) {
      await Trip.updateOne(
        { _id: emergency.tripId },
        {
          $set: { status: TRIP_STATUS.IN_TRANSIT },
          $push: {
            timeline: {
              at: new Date(),
              type: 'EMERGENCY_RESOLVED',
              message: `Emergency resolved: ${note}`,
              actorId: req?.user?.id,
            },
          },
        },
      );
    }
  }

  broadcast(
    'emergency:resolved',
    { emergencyId: emergency.publicId, by: req?.user?.fullName },
    { schoolId: String(ctx.schoolId) },
  );

  await recordAudit({
    action: AUDIT_ACTION.EMERGENCY_RESOLVED,
    req,
    schoolId: ctx.schoolId,
    target: { type: 'EmergencyEvent', id: emergency._id, publicId: emergency.publicId },
    context: { note, minutesOpen: Math.round((Date.now() - emergency.raisedAt.getTime()) / 60_000) },
  });

  return emergency.toObject();
}

/* -------------------------------------------------------------------------- */
/* Reads                                                                      */
/* -------------------------------------------------------------------------- */

export function listEmergencies(ctx, { status, limit = 50 } = {}) {
  const filter = { schoolId: ctx.schoolId };
  if (status) filter.status = status;

  return EmergencyEvent.find(filter)
    .populate('busId', 'fleetNumber registrationNumber publicId')
    .populate('triggeredBy', 'firstName lastName role publicId')
    .populate('tripId', 'publicId tripType')
    .sort({ status: 1, raisedAt: -1 })
    .limit(Math.min(limit, 200))
    .lean();
}

/** Open emergencies. The number the safety dashboard leads with. */
export const openEmergencies = (ctx) =>
  EmergencyEvent.find({
    schoolId: ctx.schoolId,
    status: { $in: [INCIDENT_STATUS.OPEN, INCIDENT_STATUS.ACKNOWLEDGED, INCIDENT_STATUS.INVESTIGATING] },
  })
    .populate('busId', 'fleetNumber publicId')
    .populate('triggeredBy', 'firstName lastName role')
    .sort({ raisedAt: -1 })
    .lean();

export async function getEmergency(ctx, emergencyId) {
  const emergency = await EmergencyEvent.findOne(scopedFilter(ctx, emergencyId))
    .populate('busId', 'fleetNumber registrationNumber publicId')
    .populate('triggeredBy', 'firstName lastName role publicId phone')
    .populate('tripId', 'publicId tripType serviceDate')
    .populate('studentIds', 'firstName lastName admissionNumber publicId')
    .lean();

  if (!emergency) throw notFound('Emergency');
  return emergency;
}

/* -------------------------------------------------------------------------- */

const scopedFilter = (ctx, id) =>
  mongoose.isValidObjectId(id)
    ? { _id: id, schoolId: ctx.schoolId }
    : { publicId: String(id).toUpperCase(), schoolId: ctx.schoolId };

async function findOrFail(ctx, id) {
  const emergency = await EmergencyEvent.findOne(scopedFilter(ctx, id));
  if (!emergency) throw notFound('Emergency');
  return emergency;
}

export { TYPE_LABEL };
export default {
  raiseEmergency,
  acknowledge,
  addUpdate,
  resolveEmergency,
  listEmergencies,
  openEmergencies,
  getEmergency,
};
