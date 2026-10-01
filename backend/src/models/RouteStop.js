/**
 * RouteStop — one stop on a route.
 *
 * `geofenceRadiusMeters` drives the automatic arrival signals
 * (STOP_APPROACHING, BUS_AT_STOP, BUS_LEFT_STOP). Those assist the caretaker;
 * they never replace the human confirmation of who boarded. docs/REALTIME.md is
 * explicit about that, and it is the right call — GPS says where the bus is, not
 * which child got on.
 */
import mongoose from 'mongoose';
import { publicId, PREFIX } from '../utils/publicId.js';
import { requiredPoint } from './shared/pointSchema.js';

const { Schema } = mongoose;

const routeStopSchema = new Schema(
  {
    schoolId: { type: Schema.Types.ObjectId, ref: 'School', required: true, index: true },
    routeId: { type: Schema.Types.ObjectId, ref: 'Route', required: true, index: true },

    publicId: {
      type: String,
      unique: true,
      immutable: true,
      default: () => publicId(PREFIX.STOP),
    },

    name: { type: String, required: true, trim: true, maxlength: 120 },
    landmark: { type: String, trim: true, maxlength: 200 },

    /**
     * Position along the route, from 1. Gaps are tolerated so a stop can be
     * inserted without renumbering; only the order matters.
     */
    sequence: { type: Number, required: true, min: 1 },

    location: requiredPoint(),

    /**
     * Radius for arrival detection. 50-150m suits most stops: too tight and a
     * bus pulling in on the far side of a wide road never triggers, too loose
     * and it triggers while still two streets away.
     */
    geofenceRadiusMeters: { type: Number, default: 100, min: 20, max: 500 },

    /** Planned times as "HH:mm" in the school's timezone. */
    morningArrivalTime: { type: String, match: /^([01]\d|2[0-3]):[0-5]\d$/ },
    afternoonArrivalTime: { type: String, match: /^([01]\d|2[0-3]):[0-5]\d$/ },

    /** Minutes the bus waits here, used for ETA along the rest of the route. */
    dwellMinutes: { type: Number, default: 1, min: 0, max: 30 },

    /** Marks the school itself, which is both the start and the end of a run. */
    isSchool: { type: Boolean, default: false },

    isActive: { type: Boolean, default: true, index: true },
    notes: { type: String, maxlength: 500 },
  },
  { timestamps: true, collection: 'routeStops' },
);

routeStopSchema.index({ routeId: 1, sequence: 1 }, { unique: true });
routeStopSchema.index({ schoolId: 1, routeId: 1, isActive: 1 });
routeStopSchema.index({ location: '2dsphere' });

export const RouteStop = mongoose.model('RouteStop', routeStopSchema);
export default RouteStop;
