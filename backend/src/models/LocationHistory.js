/**
 * LocationHistory — sampled bus positions (ADR-006).
 *
 * One point every 45 seconds or so, not every GPS tick. Enough to redraw the
 * route a bus actually took; nothing like enough to be a surveillance record of
 * a child's journey, which is deliberate. docs/SECURITY.md asks for the minimum
 * necessary and a bounded retention, and both are easier to honour if the data
 * was never collected at full resolution.
 *
 * A TTL index expires points automatically, so retention is enforced by the
 * database rather than by a cleanup job somebody has to remember to run.
 */
import mongoose from 'mongoose';
import { requiredPoint } from './shared/pointSchema.js';
import { env } from '../config/env.js';

const { Schema } = mongoose;

const locationHistorySchema = new Schema(
  {
    schoolId: { type: Schema.Types.ObjectId, ref: 'School', required: true, index: true },
    busId: { type: Schema.Types.ObjectId, ref: 'Bus', required: true, index: true },
    tripId: { type: Schema.Types.ObjectId, ref: 'Trip', default: null, index: true },
    deviceId: { type: String, maxlength: 128, default: null },

    location: requiredPoint(),

    /** Kilometres per hour. Null when the device did not report it. */
    speed: { type: Number, default: null },
    /** Degrees, 0 = north. */
    heading: { type: Number, default: null },
    /** Metres. A large value means the point should be drawn, not trusted. */
    accuracy: { type: Number, default: null },

    recordedAt: { type: Date, required: true, default: () => new Date() },
  },
  { timestamps: false, collection: 'locationHistory' },
);

/** Replaying one trip, oldest point first. */
locationHistorySchema.index({ tripId: 1, recordedAt: 1 });
locationHistorySchema.index({ schoolId: 1, busId: 1, recordedAt: -1 });
locationHistorySchema.index({ location: '2dsphere' });

/**
 * Automatic expiry. `LOCATION_HISTORY_RETENTION_DAYS` is the policy; MongoDB
 * enforces it. Changing the value needs the index rebuilding, which is noted in
 * docs/DEPLOYMENT.md — a silent change here would not take effect.
 */
locationHistorySchema.index(
  { recordedAt: 1 },
  { expireAfterSeconds: env.LOCATION_HISTORY_RETENTION_DAYS * 86_400 },
);

export const LocationHistory = mongoose.model('LocationHistory', locationHistorySchema);
export default LocationHistory;
