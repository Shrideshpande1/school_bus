/**
 * Session — one refresh-token family per signed-in device.
 *
 * Access tokens are short-lived JWTs and are not stored. Refresh tokens are, as
 * hashes, because they are long-lived and must be revocable: a caretaker who
 * loses a phone needs that device cut off without disturbing the rest of the
 * fleet.
 *
 * Rotation with reuse detection
 * -----------------------------
 * Each refresh mints a new token and marks the previous one used. If a token
 * that was already used comes back, the plausible explanations are a stolen
 * token or a cloned device — so the entire family is revoked and a security
 * event is written. Legitimate clients never replay a refresh token.
 */
import mongoose from 'mongoose';
import { createHash, randomBytes } from 'node:crypto';

const { Schema } = mongoose;

const sessionSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    schoolId: { type: Schema.Types.ObjectId, ref: 'School', default: null, index: true },

    /**
     * Identifies the chain of rotations descending from one sign-in. Revoking a
     * family logs out that device and nothing else.
     */
    familyId: { type: String, required: true, index: true },

    /** SHA-256 of the current refresh token. The token itself is never stored. */
    tokenHash: { type: String, required: true, unique: true },

    /** Hash of the token this one replaced, so a replay can be traced. */
    previousTokenHash: { type: String, default: null, index: true },

    device: {
      /** Stable per-installation identifier supplied by the crew app. */
      deviceId: { type: String, maxlength: 128, default: null },
      userAgent: { type: String, maxlength: 400 },
      browser: { type: String, maxlength: 80 },
      os: { type: String, maxlength: 80 },
      label: { type: String, maxlength: 120 },
    },

    ip: { type: String, maxlength: 64 },

    issuedAt: { type: Date, default: () => new Date() },
    lastUsedAt: { type: Date, default: () => new Date() },
    expiresAt: { type: Date, required: true },

    /** Set when this token is rotated away. A used token must never work again. */
    usedAt: { type: Date, default: null },

    /**
     * How many times this spent token has been forgiven as a race.
     *
     * Two tabs waking together present the same cookie, and the slower one
     * arrives holding a token the faster one has already rotated. Forgiving
     * that is what keeps the user signed in; forgiving it without limit would
     * turn one captured token into an unlimited session mint, so the grace
     * window is bounded by a count as well as by time.
     */
    replayCount: { type: Number, default: 0, min: 0 },

    revokedAt: { type: Date, default: null },
    revokedReason: {
      type: String,
      enum: ['LOGOUT', 'LOGOUT_ALL', 'ROTATED', 'REUSE_DETECTED', 'ADMIN_REVOKED', 'EXPIRED', 'PASSWORD_CHANGED', null],
      default: null,
    },
  },
  { timestamps: true, collection: 'sessions' },
);

/** Expired sessions are swept by MongoDB rather than a cron job. */
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
sessionSchema.index({ userId: 1, revokedAt: 1 });
sessionSchema.index({ familyId: 1, usedAt: 1, revokedAt: 1 });

sessionSchema.virtual('isActive').get(function isActive() {
  return !this.revokedAt && !this.usedAt && this.expiresAt > new Date();
});

/* -------------------------------------------------------------------------- */
/* Token helpers                                                              */
/* -------------------------------------------------------------------------- */

/**
 * 256 bits of entropy. Refresh tokens are opaque random strings, not JWTs —
 * there is nothing to read in them, and their only meaning is a database lookup.
 */
export const generateRefreshToken = () => randomBytes(32).toString('base64url');

/**
 * Plain SHA-256, deliberately. Unlike a password, a refresh token is already
 * high-entropy and unguessable, so a slow KDF would buy nothing and would make
 * every token refresh cost hundreds of milliseconds.
 */
export const hashRefreshToken = (token) => createHash('sha256').update(token).digest('hex');

export const generateFamilyId = () => randomBytes(16).toString('base64url');

export const Session = mongoose.model('Session', sessionSchema);
export default Session;
