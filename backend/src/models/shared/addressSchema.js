/**
 * A postal address with an optional point on the map.
 *
 * Shared, because three different things need one and they must agree: the
 * school's campus, a parent's home, and a child's home when it is not their
 * parent's. Each is a place a bus has to reach or avoid, so each needs both
 * halves — the words a person writes down, and the coordinates the software
 * can measure against a stop.
 *
 * `location` is deliberately separate from the lines above it rather than
 * derived on read. Geocoding is a network call to a third party that may be
 * unconfigured, rate-limited or simply wrong about a lane in a small town, so
 * the point is stored once, may be corrected by hand on a map, and is never
 * silently recomputed from the text underneath it. `geocodedAt` records when
 * it was last derived, and nothing overwrites a point a human placed.
 */
import mongoose from 'mongoose';
import { optionalPoint } from './pointSchema.js';

const { Schema } = mongoose;

/** How the coordinates came to be, which decides whether they may be replaced. */
export const LOCATION_SOURCE = Object.freeze({
  /** Derived from the text by the geocoder. Safe to recompute. */
  GEOCODED: 'GEOCODED',
  /** Dropped on a map by a person. Never recomputed automatically. */
  MANUAL: 'MANUAL',
});

/** The words. Everything a person writes on an envelope, and nothing else. */
const addressFields = {
  line1: { type: String, trim: true, maxlength: 200 },
    line2: { type: String, trim: true, maxlength: 200 },
    /** Locality or area — the part of an Indian address a driver actually uses. */
    area: { type: String, trim: true, maxlength: 120 },
    landmark: { type: String, trim: true, maxlength: 200 },
    city: { type: String, trim: true, maxlength: 80 },
    district: { type: String, trim: true, maxlength: 80 },
    state: { type: String, trim: true, maxlength: 80 },
    postalCode: { type: String, trim: true, maxlength: 16 },
  country: { type: String, trim: true, maxlength: 80, default: 'India' },
};

/** The words alone: a school's postal address, a contractor's office. */
export const addressSchema = new Schema({ ...addressFields }, { _id: false });

/**
 * The words and the point: a home a bus has to reach.
 *
 * Used where the coordinates matter — a parent's home, a child's. The school's
 * campus keeps its point at the top of its own document, where it has always
 * been and where `2dsphere` already indexes it.
 */
export const placeSchema = new Schema(
  {
    ...addressFields,
    location: optionalPoint(),
    locationSource: { type: String, enum: Object.values(LOCATION_SOURCE), default: undefined },
    geocodedAt: { type: Date, default: undefined },
  },
  { _id: false },
);

/** Is there enough here to send a bus to? */
export const hasAddressText = (address) =>
  Boolean(address && (address.line1 || address.area || address.landmark));

/** One line, for a crew screen or a search result. */
export const formatAddress = (address) =>
  [address?.line1, address?.line2, address?.area, address?.landmark, address?.city, address?.postalCode]
    .map((part) => (part ?? '').trim())
    .filter(Boolean)
    .join(', ');

export default addressSchema;
