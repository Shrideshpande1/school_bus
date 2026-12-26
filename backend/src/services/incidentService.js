/**
 * Vehicle incidents (`SC-15`, `DR-06`, `TM-08`) — `WORKFLOWS.md §3`.
 *
 * The workflow reads:
 *
 * ```
 *   1  driver/caretaker reports breakdown      existed (a trip state change)
 *   2  create incident                         ← this file
 *   3  notify school operations                ← this file
 *   4  admin selects replacement bus           ← this file
 *   5  create temporary transfer assignment    existed, unreachable
 *   6  notify affected parents                 existed
 *   7  preserve the permanent assignment       existed (ADR-005)
 *   8  track the replacement trip              existed
 * ```
 *
 * Everything except 2, 3 and 4 was already built. Step 5 in particular has
 * accepted an `incidentId` since M3 — `TransportAssignment.incidentId` even
 * declares `ref: 'VehicleIncident'` — pointing at a model that did not exist.
 * The gap was not the hard part of the workflow; it was the part that joined
 * the hard parts to each other, which is why a crew member could report a
 * breakdown and an administrator could send a replacement bus and nothing in
 * the system knew those were the same event.
 *
 * ## What this does not do
 *
 * It does not raise emergencies. A flat tyre and a child in danger are
 * different sizes of thing, and `emergencyService` already does the second
 * one properly. The one place they touch is `escalate`, which is explicit.
 *
 * It does not move children by itself either. `sendReplacement` delegates to
 * `transportAssignmentService.transferBusTemporarily`, which owns the rule
 * that matters — a temporary reassignment must never overwrite a student's
 * permanent one (ADR-005, and `CLAUDE.md` says so in as many words). Copying
 * that logic here to save an import would be the single worst thing this file
 * could do.
 */
import mongoose from 'mongoose';

import { VehicleIncident } from '../models/VehicleIncident.js';
import { Trip } from '../models/Trip.js';
import { Bus } from '../models/Bus.js';
import { TripStudent } from '../models/TripStudent.js';

import { recordAudit } from './auditService.js';
import { notify } from './notificationService.js';
import { transferBusTemporarily } from './transportAssignmentService.js';
import { notFound, conflict, validationError } from '../errors/AppError.js';
import { toPoint } from '../utils/geo.js';
import { logger } from '../config/logger.js';
import {
  AUDIT_ACTION,
  BUS_STATUS,
  INCIDENT_STATUS,
  INCIDENT_TYPE,
  MANIFEST_STATUS,
  NOTIFICATION_EVENT,
  NOTIFICATION_PRIORITY,
  TRIP_STATUS,
  canTransition,
  canTransitionIncident,
} from '../constants/domain.js';

const log = logger.child({ module: 'incidentService' });

const oid = (value) => new mongoose.Types.ObjectId(String(value));
const up = (id) => String(id).toUpperCase();

/** Human wording for the one place a person reads the type. */
const TYPE_LABEL = Object.freeze({
  [INCIDENT_TYPE.VEHICLE_BREAKDOWN]: 'Vehicle breakdown',
  [INCIDENT_TYPE.ACCIDENT]: 'Accident',
  [INCIDENT_TYPE.MEDICAL]: 'Medical',
  [INCIDENT_TYPE.STUDENT_SAFETY]: 'Student safety',
  [INCIDENT_TYPE.SECURITY]: 'Security',
  [INCIDENT_TYPE.DELAY]: 'Delay',
  [INCIDENT_TYPE.OTHER]: 'Incident',
});

/**
 * The incident, narrowed by tenant and by relationship.
 *
 * Applied in the **query**, never checked after the read, so a contractor
 * reaching for an incident on a rival's bus gets "no such incident" rather
 * than a refusal that confirms it exists.
 */
async function find(ctx, id) {
  const filter = { publicId: up(id), schoolId: oid(ctx.schoolId) };
  const scoped = ctx.scope ? { ...filter, ...ctx.scope.filterFor('VehicleIncident') } : filter;

  const incident = await VehicleIncident.findOne(scoped);
  if (!incident) throw notFound('Incident');
  return incident;
}

/* -------------------------------------------------------------------------- */
/* 2 and 3 — report it, and tell the office                                   */
/* -------------------------------------------------------------------------- */

/**
 * Report an incident.
 *
 * The bus is resolved through the caller's own scope, so the `busId` in the
 * body is a *request* rather than an instruction: a contractor naming a
 * rival's vehicle is told it does not exist, and a crew member is held to the
 * bus they are actually on by the same filter.
 *
 * Three side effects, and each is conditional on something real:
 *
 *   - the manifest is frozen, if there is a trip;
 *   - the trip moves to `BREAKDOWN`, if it is a breakdown and the trip is in
 *     a state that allows it;
 *   - the bus goes out of service, if the reporter says it did.
 *
 * None of them can fail the report. An incident that was not recorded because
 * a status update was refused is the worst outcome available here.
 */
export async function report(ctx, data, { req } = {}) {
  /*
   * The bus is resolved through the scope's **own** `Bus` declaration rather
   * than by translating the incident filter, so there is one statement of
   * "which vehicles is this principal allowed to touch" and this file is not
   * a second one.
   */
  const bus = await Bus.findOne({
    _id: oid(data.busId),
    schoolId: oid(ctx.schoolId),
    ...(ctx.scope ? ctx.scope.filterFor('Bus') : {}),
  })
    .select('_id fleetNumber status contractorId')
    .lean();

  if (!bus) throw notFound('Bus');

  const trip = data.tripId
    ? await Trip.findOne({ _id: oid(data.tripId), schoolId: oid(ctx.schoolId), busId: bus._id })
        .select('_id publicId status routeId')
        .lean()
    : null;

  if (data.tripId && !trip) {
    throw validationError(
      { tripId: 'That trip is not on this bus.' },
      'An incident is reported against the trip the bus was running.',
    );
  }

  /* Who was aboard at this moment, frozen. See the note on the model. */
  const onboard = trip
    ? await TripStudent.find({ tripId: trip._id, status: MANIFEST_STATUS.ONBOARD })
        .select('studentId')
        .lean()
    : [];

  const incident = await VehicleIncident.create({
    schoolId: ctx.schoolId,
    type: data.type,
    description: data.description,
    busId: bus._id,
    tripId: trip?._id ?? null,
    routeId: trip?.routeId ?? null,
    reportedBy: req?.user?.id ?? ctx.actor?.id ?? null,
    reportedByName: req?.user?.fullName,
    reportedByRole: req?.user?.role,
    reportedAt: new Date(),
    location:
      data.location?.lat != null ? toPoint(data.location.lat, data.location.lng) : undefined,
    locationAccuracy: data.locationAccuracy,
    studentsOnboard: onboard.length,
    studentIds: onboard.map((s) => s.studentId),
    vehicleOutOfService: data.vehicleOutOfService === true,
    status: INCIDENT_STATUS.OPEN,
  });

  /* The trip, if this stopped it. */
  if (
    trip &&
    data.type === INCIDENT_TYPE.VEHICLE_BREAKDOWN &&
    canTransition(trip.status, TRIP_STATUS.BREAKDOWN)
  ) {
    await Trip.updateOne(
      { _id: trip._id },
      {
        $set: { status: TRIP_STATUS.BREAKDOWN },
        $push: {
          timeline: {
            at: new Date(),
            type: 'INCIDENT_REPORTED',
            message: `${TYPE_LABEL[data.type]} reported by ${req?.user?.fullName ?? 'crew'}`,
            actorId: req?.user?.id,
          },
        },
      },
    );
  }

  /* And the vehicle, if it is not going anywhere. */
  if (incident.vehicleOutOfService && bus.status !== BUS_STATUS.RETIRED) {
    await Bus.updateOne({ _id: bus._id }, { $set: { status: BUS_STATUS.BREAKDOWN } });
  }

  /* Step 3. */
  notify({
    event: NOTIFICATION_EVENT.VEHICLE_INCIDENT,
    schoolId: String(ctx.schoolId),
    notifyStaff: true,
    priority: incident.vehicleOutOfService
      ? NOTIFICATION_PRIORITY.HIGH
      : NOTIFICATION_PRIORITY.NORMAL,
    title: `${TYPE_LABEL[data.type]} — ${bus.fleetNumber}`,
    body: incident.vehicleOutOfService
      ? `${bus.fleetNumber} is off the road with ${onboard.length} child${onboard.length === 1 ? '' : 'ren'} aboard. ${data.description}`
      : data.description,
    incidentId: incident.publicId,
  });

  await recordAudit({
    action: AUDIT_ACTION.INCIDENT_REPORTED,
    req,
    schoolId: ctx.schoolId,
    target: {
      type: 'VehicleIncident',
      id: incident._id,
      publicId: incident.publicId,
      label: `${TYPE_LABEL[data.type]} · ${bus.fleetNumber}`,
    },
    context: {
      incidentType: data.type,
      bus: bus.fleetNumber,
      trip: trip?.publicId ?? null,
      studentsOnboard: onboard.length,
      vehicleOutOfService: incident.vehicleOutOfService,
    },
  });

  log.warn(
    {
      incident: incident.publicId,
      type: data.type,
      bus: bus.fleetNumber,
      studentsOnboard: onboard.length,
      outOfService: incident.vehicleOutOfService,
    },
    'Vehicle incident reported',
  );

  return { ...incident.toObject(), bus: { fleetNumber: bus.fleetNumber, id: bus._id } };
}

/* -------------------------------------------------------------------------- */
/* Reading                                                                    */
/* -------------------------------------------------------------------------- */

export function list(ctx, { status, busId, open, limit = 100 } = {}) {
  const filter = { schoolId: oid(ctx.schoolId) };

  if (status) filter.status = status;
  else if (open) {
    filter.status = { $nin: [INCIDENT_STATUS.RESOLVED, INCIDENT_STATUS.CLOSED] };
  }

  if (busId) filter.busId = oid(busId);

  const scoped = ctx.scope ? { ...filter, ...ctx.scope.filterFor('VehicleIncident') } : filter;

  return VehicleIncident.find(scoped)
    .populate('busId', 'fleetNumber registrationNumber')
    .populate('replacementBusId', 'fleetNumber')
    .populate('reportedBy', 'firstName lastName')
    .sort({ reportedAt: -1 })
    .limit(Math.min(Number(limit) || 100, 500))
    .lean();
}

export async function get(ctx, id) {
  const incident = await find(ctx, id);

  return VehicleIncident.findById(incident._id)
    .populate('busId', 'fleetNumber registrationNumber')
    .populate('replacementBusId', 'fleetNumber')
    .populate('reportedBy', 'firstName lastName')
    .populate('studentIds', 'firstName lastName admissionNumber')
    .lean();
}

/** The open ones on a trip, for the crew screen that reported them. */
export function forTrip(ctx, tripId) {
  return VehicleIncident.find({
    schoolId: oid(ctx.schoolId),
    tripId: oid(tripId),
    status: { $nin: [INCIDENT_STATUS.RESOLVED, INCIDENT_STATUS.CLOSED] },
  })
    .select('publicId type description status reportedAt vehicleOutOfService')
    .sort({ reportedAt: -1 })
    .lean();
}

/* -------------------------------------------------------------------------- */
/* Handling it                                                                */
/* -------------------------------------------------------------------------- */

/** Move it along the table in `INCIDENT_TRANSITIONS`. */
export async function setStatus(ctx, id, { status, note }, { req } = {}) {
  const incident = await find(ctx, id);

  if (incident.status === status) {
    throw conflict(`That incident is already ${status.toLowerCase()}.`);
  }

  if (!canTransitionIncident(incident.status, status)) {
    throw conflict(
      `An incident cannot go from ${incident.status.toLowerCase()} to ${status.toLowerCase()}.`,
    );
  }

  const now = new Date();
  incident.status = status;

  if (status === INCIDENT_STATUS.ACKNOWLEDGED) {
    incident.acknowledgedAt = now;
    incident.acknowledgedBy = req?.user?.id ?? null;
  }

  if (note) {
    incident.updates.push({
      at: now,
      byUserId: req?.user?.id ?? null,
      byName: req?.user?.fullName,
      note,
    });
  }

  await incident.save();

  await recordAudit({
    action: AUDIT_ACTION.INCIDENT_UPDATED,
    req,
    schoolId: ctx.schoolId,
    target: {
      type: 'VehicleIncident',
      id: incident._id,
      publicId: incident.publicId,
      label: TYPE_LABEL[incident.type],
    },
    context: { to: status, note: note ?? null },
  });

  return incident.toObject();
}

/** A note on the record, without moving it. */
export async function addNote(ctx, id, note, { req } = {}) {
  const incident = await find(ctx, id);

  incident.updates.push({
    at: new Date(),
    byUserId: req?.user?.id ?? null,
    byName: req?.user?.fullName,
    note,
  });

  await incident.save();

  await recordAudit({
    action: AUDIT_ACTION.INCIDENT_UPDATED,
    req,
    schoolId: ctx.schoolId,
    target: { type: 'VehicleIncident', id: incident._id, publicId: incident.publicId },
    context: { note },
  });

  return incident.toObject();
}

/**
 * Close it out.
 *
 * A note is required, like resolving a route deviation: "resolved" with no
 * account of what was done is a row that answers nothing the next time the
 * same bus does the same thing.
 *
 * Putting the vehicle back on the road is deliberately a separate decision
 * (`returnToService`) rather than implied. An incident can be resolved
 * administratively while the bus is still in the workshop, and a resolution
 * that silently re-enlists a broken vehicle is how a trip gets scheduled onto
 * it tomorrow morning.
 */
export async function resolve(ctx, id, { note, returnToService }, { req } = {}) {
  const incident = await find(ctx, id);

  if (incident.status === INCIDENT_STATUS.RESOLVED || incident.status === INCIDENT_STATUS.CLOSED) {
    throw conflict('That incident is already resolved.');
  }

  const now = new Date();
  incident.status = INCIDENT_STATUS.RESOLVED;
  incident.resolvedAt = now;
  incident.resolvedBy = req?.user?.id ?? null;
  incident.resolutionNote = note;
  await incident.save();

  if (returnToService === true) {
    await Bus.updateOne(
      { _id: incident.busId, schoolId: oid(ctx.schoolId), status: BUS_STATUS.BREAKDOWN },
      { $set: { status: BUS_STATUS.AVAILABLE } },
    );
  }

  await recordAudit({
    action: AUDIT_ACTION.INCIDENT_RESOLVED,
    req,
    schoolId: ctx.schoolId,
    target: {
      type: 'VehicleIncident',
      id: incident._id,
      publicId: incident.publicId,
      label: TYPE_LABEL[incident.type],
    },
    context: { note, returnToService: returnToService === true },
  });

  notify({
    event: NOTIFICATION_EVENT.INCIDENT_RESOLVED,
    schoolId: String(ctx.schoolId),
    notifyStaff: true,
    title: `${TYPE_LABEL[incident.type]} resolved`,
    body: note,
    incidentId: incident.publicId,
  });

  return incident.toObject();
}

/* -------------------------------------------------------------------------- */
/* 4 and 5 — send another bus                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Put the children on a different vehicle.
 *
 * The step that made `incidentId` meaningful. All this does itself is record
 * the decision; the work is `transferBusTemporarily`, which has owned the
 * part that matters since M3 — the student's **permanent** assignment is
 * untouched, and the replacement is effective-dated and expires.
 *
 * Reported here rather than left to the transfer endpoint because "we sent
 * bus 12 instead" is an answer to "what happened to bus 7", and somebody
 * reading the incident a month later should not have to go looking for it.
 */
export async function sendReplacement(ctx, id, { toBusId, until, reason }, { req } = {}) {
  const incident = await find(ctx, id);

  if (incident.status === INCIDENT_STATUS.CLOSED) {
    throw conflict('That incident is closed.');
  }

  if (String(incident.busId) === String(toBusId)) {
    throw validationError(
      { toBusId: 'That is the bus the incident is about.' },
      'A replacement has to be a different vehicle.',
    );
  }

  const transfer = await transferBusTemporarily(ctx, {
    fromBusId: incident.busId,
    toBusId,
    until,
    incidentId: incident._id,
    reason: reason ?? `${TYPE_LABEL[incident.type]} — ${incident.publicId}`,
    req,
  });

  const moved = transfer?.affectedCount ?? 0;

  incident.replacementBusId = oid(toBusId);
  incident.replacementAt = new Date();
  incident.replacementBy = req?.user?.id ?? null;
  incident.studentsTransferred = moved;

  // Sending a replacement is working on it, so the status says so rather
  // than leaving a handled incident sitting in the open queue.
  if (incident.status === INCIDENT_STATUS.OPEN) {
    incident.status = INCIDENT_STATUS.INVESTIGATING;
  }

  await incident.save();

  await recordAudit({
    action: AUDIT_ACTION.INCIDENT_REPLACEMENT_SENT,
    req,
    schoolId: ctx.schoolId,
    target: {
      type: 'VehicleIncident',
      id: incident._id,
      publicId: incident.publicId,
      label: TYPE_LABEL[incident.type],
    },
    context: { toBusId: String(toBusId), studentsTransferred: moved, until: until ?? null },
  });

  return { incident: incident.toObject(), transfer };
}

export default {
  report,
  list,
  get,
  forTrip,
  setStatus,
  addNote,
  resolve,
  sendReplacement,
};
