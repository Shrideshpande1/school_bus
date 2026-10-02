/**
 * Atomic sequence counters.
 *
 * Trip public ids carry a daily sequence — TRIP-20261002-0007 — which cannot be
 * derived by counting documents. Counting is a read-modify-write: two trips
 * created at the same moment pick the same number, and the unique index then
 * rejects one of them.
 *
 * Retrying inside the transaction does not help either. A duplicate key aborts
 * the transaction, and the session cannot be reused afterwards — which is
 * exactly the "Transaction has been aborted" failure that sent us here.
 *
 * So the number comes from an atomic `$inc` taken *before* the transaction
 * opens. `findOneAndUpdate` with `upsert` is a single atomic operation at the
 * server, so concurrent callers always get distinct values.
 *
 * A number can be burned if the transaction that claimed it then fails, leaving
 * a gap in the day's sequence. That is the right trade: a gap is cosmetic,
 * whereas two trips sharing an id is a collision in the identifier operations
 * staff use to talk about them.
 */
import mongoose from 'mongoose';

const { Schema } = mongoose;

const counterSchema = new Schema(
  {
    /** Scope of the sequence, e.g. `trip:<schoolId>:20261002`. */
    _id: { type: String, required: true },
    seq: { type: Number, required: true, default: 0 },
  },
  { versionKey: false, collection: 'counters' },
);

/**
 * Claim the next value for a scope.
 * Atomic at the server; no read-then-write, and no retry needed.
 */
counterSchema.statics.next = async function next(scope) {
  const doc = await this.findOneAndUpdate(
    { _id: scope },
    { $inc: { seq: 1 } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  ).lean();

  return doc.seq;
};

export const Counter = mongoose.model('Counter', counterSchema);
export default Counter;
