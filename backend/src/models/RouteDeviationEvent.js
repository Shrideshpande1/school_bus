/**
 * RouteDeviationEvent — the bus left its corridor.
 *
 * Detection raises a flag; a person decides what it means. docs/REALTIME.md is
 * explicit that automatic detection should create an event for a caretaker or
 * an admin to confirm, not an accusation — a diversion, a breakdown and a wrong
 * turn all look identical from a GPS trace.
 *
 * `reason` is therefore nullable and set by a human afterwards. An event that
 * is never given one still says something useful: the bus went off route and
 * nobody explained why.
 */
import mongoose from 'mongoose';
import { DEVIATION_REASON, DEVIATION_STATUS } from '../constants/domain.js';
import { requiredPoint } from './shared/pointSchema.js';
import { publicId, PREFIX } from '../utils/publicId.js';

const { Schema } = mongoose;

const routeDeviationEventSchema = new Schema(
  {
    schoolId: { type: Schema.Types.ObjectId, ref: 'School', required: true, index: true },
    tripId: { type: Schema.Types.ObjectId, ref: 'Trip', required: true, index: true },
    busId: { type: Schema.Types.ObjectId, ref: 'Bus', required: true, index: true },
    routeId: { type: Schema.Types.ObjectId, ref: 'Route', required: true },

    publicId: {
      type: String,
      unique: true,
      immutable: true,
      default: () => publicId(PREFIX.DEVIATION),
    },

    detectedAt: { type: Date, required: true, index: true },
    location: requiredPoint(),

    /** How far outside the corridor, and for how long before it was raised. */
    distanceFromRouteMeters: { type: Number, required: true },
    durationSeconds: { type: Number, default: 0 },

    status: {
      type: String,
      enum: Object.values(DEVIATION_STATUS),
      default: DEVIATION_STATUS.DETECTED,
      index: true,
    },

    /** Supplied by a person. Null means nobody has explained it yet. */
    reason: { type: String, enum: [...Object.values(DEVIATION_REASON), null], default: null },
    reasonNote: { type: String, maxlength: 500 },
    reportedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    reportedAt: Date,

    resolvedAt: Date,
    resolvedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    resolutionNote: { type: String, maxlength: 500 },

    /** Whether parents were told. Driven by the school's notification settings. */
    parentsNotified: { type: Boolean, default: false },
  },
  { timestamps: true, collection: 'routeDeviationEvents' },
);

routeDeviationEventSchema.index({ schoolId: 1, status: 1, detectedAt: -1 });
routeDeviationEventSchema.index({ schoolId: 1, busId: 1, detectedAt: -1 });
routeDeviationEventSchema.index({ tripId: 1, status: 1 });
routeDeviationEventSchema.index({ location: '2dsphere' });

export const RouteDeviationEvent = mongoose.model('RouteDeviationEvent', routeDeviationEventSchema);
export default RouteDeviationEvent;
