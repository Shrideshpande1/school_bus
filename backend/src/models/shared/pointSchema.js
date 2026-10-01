/**
 * GeoJSON Point subdocument.
 *
 * Shared by every model that stores a location, because getting this wrong is
 * subtle and the failure is deferred.
 *
 * The trap: declaring `location.type` with `default: 'Point'` inline makes
 * Mongoose write `{ type: 'Point' }` with no coordinates for every document that
 * has no location. A 2dsphere index then rejects the insert with
 * "Point must be an array or object, instead got type missing" — not at the
 * point of the mistake, but on the next write to any document in the collection.
 *
 * Declaring it as a subdocument with `default: undefined` on the parent path
 * means the field is simply absent when unset, which is what a sparse index
 * expects.
 *
 * Coordinates are [longitude, latitude] — GeoJSON order, not the order people
 * say out loud. Build them with `toPoint(lat, lng)` from utils/geo.js.
 */
import mongoose from 'mongoose';

const { Schema } = mongoose;

export const pointSchema = new Schema(
  {
    type: { type: String, enum: ['Point'], required: true, default: 'Point' },
    coordinates: {
      type: [Number],
      required: true,
      validate: {
        validator: (v) =>
          Array.isArray(v) &&
          v.length === 2 &&
          Number.isFinite(v[0]) && v[0] >= -180 && v[0] <= 180 &&
          Number.isFinite(v[1]) && v[1] >= -90 && v[1] <= 90,
        message: 'Coordinates must be [longitude, latitude] within valid ranges.',
      },
    },
  },
  { _id: false },
);

/** An optional location: absent entirely unless set. Use with a sparse index. */
export const optionalPoint = () => ({ type: pointSchema, default: undefined });

/** A required location, e.g. a route stop, which is meaningless without one. */
export const requiredPoint = () => ({ type: pointSchema, required: true });

/**
 * GeoJSON LineString, for a route's drawn path along the road.
 *
 * Same trap as the Point above, and worth stating twice because it bit twice: an
 * inline `type` default writes `{ type: 'LineString' }` with no coordinates for
 * every route without a drawn path, and a sparse 2dsphere index rejects the
 * insert — on the *next* write to the collection, not the one that caused it.
 */
export const lineStringSchema = new Schema(
  {
    type: { type: String, enum: ['LineString'], required: true, default: 'LineString' },
    coordinates: {
      type: [[Number]],
      required: true,
      validate: {
        validator: (v) =>
          Array.isArray(v) &&
          // A line needs two points; one point is a Point, not a LineString.
          v.length >= 2 &&
          v.every(
            (p) =>
              Array.isArray(p) &&
              p.length === 2 &&
              Number.isFinite(p[0]) && p[0] >= -180 && p[0] <= 180 &&
              Number.isFinite(p[1]) && p[1] >= -90 && p[1] <= 90,
          ),
        message: 'A path needs at least two [longitude, latitude] points within valid ranges.',
      },
    },
  },
  { _id: false },
);

/** An optional path: absent entirely unless drawn. Use with a sparse index. */
export const optionalLineString = () => ({ type: lineStringSchema, default: undefined });

export default pointSchema;
