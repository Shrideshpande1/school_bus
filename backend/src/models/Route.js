/**
 * Route — an ordered run between the school and a set of stops.
 *
 * Stops live in their own collection rather than embedded: they are referenced
 * by transport assignments and by every boarding event, and an embedded
 * subdocument id is awkward to reference across collections.
 *
 * `path` is the drawn shape of the road, distinct from the stop coordinates.
 * Deviation detection measures distance from this corridor, so a route that
 * follows a curved road needs the curve — joining stop to stop with straight
 * lines would flag a bus as off-route every time the road bends.
 */
import mongoose from 'mongoose';
import { publicId, PREFIX } from '../utils/publicId.js';
import { optionalLineString } from './shared/pointSchema.js';

const { Schema } = mongoose;

const routeSchema = new Schema(
  {
    schoolId: { type: Schema.Types.ObjectId, ref: 'School', required: true, index: true },

    publicId: {
      type: String,
      unique: true,
      immutable: true,
      default: () => publicId(PREFIX.ROUTE),
    },

    name: { type: String, required: true, trim: true, maxlength: 120 },
    code: { type: String, trim: true, uppercase: true, maxlength: 20 },
    description: { type: String, maxlength: 500 },

    /** Rough area the route serves, for the admin route list. */
    area: { type: String, trim: true, maxlength: 120 },

    /**
     * The road shape, [longitude, latitude] per point.
     * Optional: a route is usable from its stops alone, and deviation detection
     * falls back to the stop-to-stop line until a path is drawn.
     */
    path: optionalLineString(),

    /** Metres either side of `path` before a bus counts as off-route. */
    corridorMeters: { type: Number, default: 150, min: 30, max: 1000 },

    distanceKm: { type: Number, min: 0 },
    estimatedDurationMinutes: { type: Number, min: 0 },

    /** Planned departure times, as "HH:mm" in the school's timezone. */
    morningStartTime: { type: String, match: /^([01]\d|2[0-3]):[0-5]\d$/ },
    afternoonStartTime: { type: String, match: /^([01]\d|2[0-3]):[0-5]\d$/ },

    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true, collection: 'routes' },
);

routeSchema.index({ schoolId: 1, name: 1 }, { unique: true });
routeSchema.index({ schoolId: 1, isActive: 1 });
/** Only indexed where a path exists; `path.coordinates` defaults to undefined. */
routeSchema.index({ path: '2dsphere' }, { sparse: true });

export const Route = mongoose.model('Route', routeSchema);
export default Route;
