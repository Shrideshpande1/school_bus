/**
 * User — every human who can sign in.
 *
 * One collection for all roles. A driver, a parent and a system admin differ by
 * their role and their links, not by where they are stored; that keeps
 * authentication in one place instead of seven.
 *
 * `schoolId` is required for every role except SYSTEM_ADMIN, which operates
 * across tenants and must name a school explicitly on each request.
 *
 * Note the deliberate absence of a `busId` on parents or students here: who
 * travels on which bus is a TransportAssignment, never a field (ADR-005).
 */
import mongoose from 'mongoose';
import { ROLES, ROLE_VALUES } from '../constants/roles.js';
import { USER_STATUS, AUTH_PROVIDER } from '../constants/domain.js';
import { publicId, PREFIX } from '../utils/publicId.js';
import { placeSchema } from './shared/addressSchema.js';

const { Schema } = mongoose;

const userSchema = new Schema(
  {
    publicId: {
      type: String,
      unique: true,
      immutable: true,
      default: () => publicId(PREFIX.USER),
    },

    /** Null only for SYSTEM_ADMIN. Enforced in the pre-validate hook below. */
    schoolId: {
      type: Schema.Types.ObjectId,
      ref: 'School',
      default: null,
      index: true,
    },

    role: { type: String, enum: ROLE_VALUES, required: true, index: true },

    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      maxlength: 254,
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Enter a valid email address.'],
    },
    phone: { type: String, trim: true, maxlength: 20 },

    firstName: { type: String, required: true, trim: true, maxlength: 80 },
    lastName: { type: String, trim: true, maxlength: 80, default: '' },

    /**
     * `select: false` so a stray `User.find()` cannot put a hash into a response
     * body or a log line. The auth service opts in explicitly.
     */
    passwordHash: { type: String, select: false },

    authProviders: {
      type: [String],
      enum: Object.values(AUTH_PROVIDER),
      default: [AUTH_PROVIDER.LOCAL],
    },
    /**
     * Google's stable subject claim. Never the email: a person can change that.
     *
     * Deliberately has no `default: null`. A `sparse` unique index skips only
     * *missing* values, not nulls, so defaulting this to null would make the
     * second user at any school collide with the first.
     */
    googleSub: { type: String, select: false },

    status: {
      type: String,
      enum: Object.values(USER_STATUS),
      default: USER_STATUS.ACTIVE,
      index: true,
    },

    /**
     * Set when an administrator created this account with a temporary password.
     *
     * This is the single gate, not `status` — two sources of truth for "may this
     * person act yet" is how one of them ends up stale. `status` is display:
     * PENDING_INVITE means nobody has signed in yet. The middleware that blocks
     * every route but the password change reads only this flag, and
     * `changePassword` is the only thing that clears it.
     *
     * Email delivery is deferred (CLAUDE.md), so the temporary password is shown
     * to the administrator once and passed on out of band. That makes the forced
     * change the thing standing between a password an admin typed and an account
     * that can watch a child's bus.
     */
    mustChangePassword: { type: Boolean, default: false },

    /**
     * Relationship links. Which one is populated depends on the role, and each
     * is what narrows access beyond the role itself (docs/RBAC.md).
     */
    contractorId: { type: Schema.Types.ObjectId, ref: 'Contractor', default: null, index: true },
    staffId: { type: Schema.Types.ObjectId, default: null }, // Driver / Caretaker / Teacher record
    /** Children, for PARENT. The authoritative parent-child link. */
    childStudentIds: {
      type: [{ type: Schema.Types.ObjectId, ref: 'Student' }],
      default: [],
    },

    /**
     * Permissions granted on top of the role, and permissions revoked from it.
     * Both default empty: the role matrix answers almost every case, and an
     * exception should be visible as an exception.
     */
    extraPermissions: { type: [String], default: [] },
    deniedPermissions: { type: [String], default: [] },

    locale: { type: String, default: 'en-IN', maxlength: 16 },
    avatarUrl: { type: String, maxlength: 500 },

    /**
     * Where this person lives. In practice this is the parent's home, and it
     * is what a child's own address defaults to.
     *
     * `select: false`: a parent's home address is personal data about a
     * family, and most reads of a user — a crew list, an audit row, a
     * notification fan-out — have no business carrying it.
     */
    address: { type: placeSchema, default: undefined, select: false },

    lastLoginAt: Date,
    lastLoginIp: { type: String, maxlength: 64 },

    /** Brute-force throttling. Redis counts attempts; this survives a Redis flush. */
    failedLoginCount: { type: Number, default: 0 },
    lockedUntil: { type: Date, default: null },

    /** Invalidates every access token issued before this moment. */
    tokensValidFrom: { type: Date, default: () => new Date() },

    deactivatedAt: Date,
    deactivatedReason: { type: String, maxlength: 500 },
  },
  {
    timestamps: true,
    collection: 'users',
    toJSON: {
      virtuals: true,
      transform(_doc, ret) {
        // Defence in depth: even if a caller selected them, they do not serialise.
        delete ret.passwordHash;
        delete ret.googleSub;
        delete ret.__v;
        return ret;
      },
    },
  },
);

/**
 * Email is unique per school, not globally. The same person may be a parent at
 * one school and a teacher at another, and must be able to use one address for
 * both. SYSTEM_ADMIN rows have `schoolId: null`, which this index treats as a
 * single additional namespace — exactly the intent.
 */
userSchema.index({ schoolId: 1, email: 1 }, { unique: true });
userSchema.index({ schoolId: 1, role: 1, status: 1 });
/**
 * Unique only among accounts that actually have a Google identity. A partial
 * filter rather than `sparse`, because sparse would still treat every `null` as
 * a value and reject all but one account without Google sign-in.
 */
userSchema.index(
  { googleSub: 1 },
  { unique: true, partialFilterExpression: { googleSub: { $type: 'string' } } },
);
userSchema.index({ childStudentIds: 1 });

userSchema.virtual('fullName').get(function fullName() {
  return [this.firstName, this.lastName].filter(Boolean).join(' ');
});

userSchema.virtual('isLocked').get(function isLocked() {
  return Boolean(this.lockedUntil && this.lockedUntil > new Date());
});

/**
 * The tenancy invariant, enforced at the schema level so no code path can create
 * a school user without a school or a system admin pinned to one.
 */
userSchema.pre('validate', function enforceTenancy(next) {
  if (this.role === ROLES.SYSTEM_ADMIN) {
    if (this.schoolId) {
      return next(new Error('A SYSTEM_ADMIN must not belong to a school.'));
    }
  } else if (!this.schoolId) {
    return next(new Error(`Role ${this.role} requires a schoolId.`));
  }
  return next();
});

userSchema.methods.isActive = function isActiveUser() {
  return this.status === USER_STATUS.ACTIVE && !this.isLocked;
};

export const User = mongoose.model('User', userSchema);
export default User;
