/**
 * VehicleIncident — something happened to a bus or to a run (`SC-15`).
 *
 * The last collection the specification's `docs/DATABASE.md` named and nothing
 * built, and the half of `WORKFLOWS.md §3` that was missing: steps 2 and 3,
 * "create incident" and "notify school operations". Everything either side of
 * them existed. A crew member could already put a trip into `BREAKDOWN`, and
 * `transferBusTemporarily` already accepted an `incidentId` — pointing, since
 * M3, at a model that did not exist. This is that model.
 *
 * ## Why this is not an EmergencyEvent
 *
 * They look similar and are used at completely different moments.
 *
 * An **emergency** is a button. Somebody is in trouble now, the software's job
 * is to get out of the way, and nothing about it is optional: no description
 * is required, no validation can refuse it, everyone is told immediately.
 *
 * An **incident** is a record. The bus has a flat tyre, the engine will not
 * start, somebody clipped a wing mirror in the school gate. There is time to
 * say what happened, it needs investigating rather than answering, and what
 * the office does about it — sending a replacement vehicle — is part of the
 * record rather than a separate story.
 *
 * Collapsing the two would make every flat tyre an emergency, and a safety
 * alert that fires for flat tyres is one nobody reads.
 *
 * ## What is frozen, and why
 *
 * `studentsOnboard` and `studentIds` are copied here at the moment the
 * incident is reported, exactly as `EmergencyEvent` does it and for the same
 * reason: the manifest keeps changing and this does not. "Who was on that bus
 * when it broke down" is the first question anybody asks, and reconstructing
 * it afterwards from attendance events is both slow and arguable.
 */
import mongoose from 'mongoose';
import { INCIDENT_STATUS, INCIDENT_TYPE } from '../constants/domain.js';
import { optionalPoint } from './shared/pointSchema.js';
import { publicId, PREFIX } from '../utils/publicId.js';

const { Schema } = mongoose;

/** An append-only note, so the handling of an incident is traceable. */
const updateSchema = new Schema(
  {
    at: { type: Date, required: true, default: () => new Date() },
    byUserId: { type: Schema.Types.ObjectId, ref: 'User' },
    byName: { type: String, maxlength: 160 },
    note: { type: String, required: true, maxlength: 2000 },
  },
  { _id: true },
);

const vehicleIncidentSchema = new Schema(
  {
    schoolId: { type: Schema.Types.ObjectId, ref: 'School', required: true, index: true },

    publicId: {
      type: String,
      unique: true,
      immutable: true,
      default: () => publicId(PREFIX.INCIDENT),
    },

    type: { type: String, enum: Object.values(INCIDENT_TYPE), required: true, index: true },

    /**
     * Required, unlike an emergency's.
     *
     * Reporting one of these is not done under pressure, and an incident log
     * full of rows saying `VEHICLE_BREAKDOWN` and nothing else is a log that
     * answers no question anybody later asks.
     */
    description: { type: String, required: true, trim: true, maxlength: 2000 },

    /** A *vehicle* incident. The bus is what it is about. */
    busId: { type: Schema.Types.ObjectId, ref: 'Bus', required: true, index: true },
    tripId: { type: Schema.Types.ObjectId, ref: 'Trip', default: null, index: true },
    routeId: { type: Schema.Types.ObjectId, ref: 'Route', default: null },

    reportedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    reportedByName: { type: String, maxlength: 160 },
    reportedByRole: { type: String, maxlength: 40 },
    reportedAt: { type: Date, required: true, default: () => new Date(), index: true },

    /** Where it happened, when the reporter's device could say. */
    location: optionalPoint(),
    locationAccuracy: { type: Number },

    /** Frozen at report time. See the note at the top of the file. */
    studentsOnboard: { type: Number, default: 0 },
    studentIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Student' }], default: [] },

    /**
     * Did this take the vehicle off the road?
     *
     * The one operational fact that separates "log it and carry on" from
     * "forty children need another bus", and the thing the office filters on.
     */
    vehicleOutOfService: { type: Boolean, default: false, index: true },

    status: {
      type: String,
      enum: Object.values(INCIDENT_STATUS),
      default: INCIDENT_STATUS.OPEN,
      required: true,
      index: true,
    },

    acknowledgedAt: Date,
    acknowledgedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },

    resolvedAt: Date,
    resolvedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    resolutionNote: { type: String, maxlength: 2000 },

    updates: { type: [updateSchema], default: [] },

    /* Workflow §3, steps 4 and 5 ------------------------------------------- */

    /**
     * The bus sent instead, and when.
     *
     * Recorded on the incident rather than only on the transport assignments,
     * because "what did we do about it" belongs with "what happened". The
     * assignments are the operative records and carry `incidentId` back the
     * other way; this is the readable end of the same link.
     */
    replacementBusId: { type: Schema.Types.ObjectId, ref: 'Bus', default: null },
    replacementAt: Date,
    replacementBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    /** How many children were moved onto it. */
    studentsTransferred: { type: Number, default: 0 },
  },
  { timestamps: true, collection: 'vehicleIncidents' },
);

/* Indexes ------------------------------------------------------------------ */

/** The safety screen: open first, newest first. */
vehicleIncidentSchema.index({ schoolId: 1, status: 1, reportedAt: -1 });
vehicleIncidentSchema.index({ schoolId: 1, reportedAt: -1 });
/** A vehicle's own history, which is what a renewal or a sale asks for. */
vehicleIncidentSchema.index({ schoolId: 1, busId: 1, reportedAt: -1 });
vehicleIncidentSchema.index({ location: '2dsphere' }, { sparse: true });

/* Retention ---------------------------------------------------------------- */

/**
 * Never deleted.
 *
 * `CLAUDE.md` requires emergency and student-safety records to be retained,
 * and `INCIDENT_TYPE` includes `STUDENT_SAFETY` and `ACCIDENT` — so the rule
 * applies to this collection whether or not any individual row happens to be
 * about a tyre. Enforced on the schema rather than in the service, because the
 * whole value of the collection rests on the rows surviving somebody's
 * cleanup script.
 */
const refuseDeletion = function refuse(next) {
  next(new Error('Vehicle incidents are retained and cannot be deleted.'));
};

vehicleIncidentSchema.pre('deleteOne', refuseDeletion);
vehicleIncidentSchema.pre('deleteMany', refuseDeletion);
vehicleIncidentSchema.pre('findOneAndDelete', refuseDeletion);

vehicleIncidentSchema.virtual('isOpen').get(function isOpen() {
  return this.status !== INCIDENT_STATUS.RESOLVED && this.status !== INCIDENT_STATUS.CLOSED;
});

export const VehicleIncident = mongoose.model('VehicleIncident', vehicleIncidentSchema);
export default VehicleIncident;
