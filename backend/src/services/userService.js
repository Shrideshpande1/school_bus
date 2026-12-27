/**
 * Account management.
 *
 * The one service that creates things which can sign in, which makes it the one
 * place privilege escalation could live. Three rules are enforced here and are
 * the reason this is not a `createCrudService` like the directories:
 *
 *   1. Only school-scoped roles can be created. There is no path to a
 *      SYSTEM_ADMIN through a tenant-scoped endpoint.
 *   2. Nobody can create an account holding a permission they do not hold
 *      themselves. Otherwise `user.create` is quietly equivalent to every
 *      permission in the product.
 *   3. Relationship links are verified against the caller's school — a parent's
 *      children and a staff member's record must both already be in it.
 *
 * Passwords are generated here, never accepted from the caller. An administrator
 * typing one chooses a weak one and then knows it; this returns a strong
 * temporary password exactly once, and the account cannot do anything until the
 * person it belongs to has replaced it (`mustChangePassword`).
 */
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { User } from '../models/User.js';
import { Student } from '../models/Student.js';
import { LOCATION_SOURCE } from '../models/shared/addressSchema.js';
import { withLocation } from './geocodeService.js';
import { toPoint } from '../utils/geo.js';
import { Driver } from '../models/Driver.js';
import { Caretaker } from '../models/Caretaker.js';
import { Teacher } from '../models/Teacher.js';
import { Session } from '../models/Session.js';
import { hashPassword } from '../utils/password.js';
import { AppError, notFound, forbidden, conflict } from '../errors/AppError.js';
import { ERROR_CODES } from '../constants/errorCodes.js';
import { recordAudit } from './auditService.js';
import { parsePagination, parseSort } from '../utils/pagination.js';
import { ROLES, SCHOOL_SCOPED_ROLES, permissionsForRole } from '../constants/roles.js';
import { ESCALATING_PERMISSIONS } from '../constants/permissions.js';
import { USER_STATUS, AUDIT_ACTION, AUTH_PROVIDER } from '../constants/domain.js';

/* -------------------------------------------------------------------------- */
/* Temporary passwords                                                        */
/* -------------------------------------------------------------------------- */

/**
 * No `0/O`, `1/l/I`, `5/S`, `8/B`. Somebody reads this off a screen and types it
 * into a phone, and a password that is merely strong but gets mistyped four
 * times just locks the account the administrator was trying to create.
 */
const ALPHABET = 'ABCDEFGHJKMNPQRTUVWXYZabcdefghijkmnpqrstuvwxyz2346789';
const TEMP_LENGTH = 14;

/**
 * Rejection-sampled so each character is uniformly distributed. `% length` on a
 * random byte is biased toward the start of the alphabet, which is small but
 * free to avoid.
 */
export function generateTemporaryPassword(length = TEMP_LENGTH) {
  const max = Math.floor(256 / ALPHABET.length) * ALPHABET.length;
  let out = '';

  while (out.length < length) {
    for (const byte of crypto.randomBytes(length)) {
      if (byte >= max) continue;
      out += ALPHABET[byte % ALPHABET.length];
      if (out.length === length) break;
    }
  }

  return out;
}

/* -------------------------------------------------------------------------- */
/* Guards                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * The escalation guard.
 *
 * Without it, `user.create` is every permission in the product: create a
 * SCHOOL_ADMIN, sign in as them, do anything. A SYSTEM_ADMIN holds a superset of
 * everything school-scoped, so this never obstructs them; it stops a
 * narrower role minting a wider one.
 */
function assertCanGrantRole(actor, role) {
  if (!SCHOOL_SCOPED_ROLES.includes(role)) {
    throw forbidden('That role cannot be created here.');
  }

  const held = actor?.permissions ?? new Set();
  const wanted = new Set(permissionsForRole(role));

  /*
   * Only the administrative permissions are compared, not the whole set. Roles
   * are not a hierarchy — a PARENT holds `child.view` and a DRIVER holds
   * `tracking.publish`, neither of which a SCHOOL_ADMIN has, and a school admin
   * creating a driver is the ordinary case rather than an escalation. What is
   * escalation is minting an account that can create further accounts, reach
   * another tenant, or read the platform's logs. See ESCALATING_PERMISSIONS.
   */
  const escalating = ESCALATING_PERMISSIONS.filter((p) => wanted.has(p) && !held.has(p));

  if (escalating.length > 0) {
    // The role is named so the UI can say which one was refused; the
    // permissions that would have been escalated are not disclosed.
    throw forbidden('You cannot create an account with more access than your own.', { role });
  }
}

/**
 * Point a staff record back at the account that signs in as them.
 *
 * `User.staffId` is the direction the request path reads (`trackingService`
 * checks crew membership with it). The reverse is what lets a lookup start from
 * the staff record — which `teacherService.classScopeFor` does. Writing one
 * without the other is how the two drift.
 */
async function linkStaffRecord(ctx, role, staffId, userId) {
  const Model = STAFF_MODEL[role];
  if (!Model || !staffId) return;

  // Clear any previous holder first: the index on `Teacher.userId` is unique,
  // so moving a login between staff records must release the old one.
  await Model.updateMany(
    { schoolId: ctx.schoolId, userId },
    { $set: { userId: null } },
  );
  await Model.updateOne({ _id: staffId, schoolId: ctx.schoolId }, { $set: { userId } });
}

/** Which collection a staff role's `staffId` must point into. */
const STAFF_MODEL = {
  [ROLES.DRIVER]: Driver,
  [ROLES.CARETAKER]: Caretaker,
  [ROLES.TEACHER]: Teacher,
};

/**
 * Resolve and verify the relationship links for a role.
 *
 * A driver login that points at another school's driver record, or a parent
 * linked to a child who is not theirs, is not a data-quality problem — it
 * decides who may watch a child's bus.
 */
async function resolveLinks(ctx, { role, staffId, childStudentIds, contractorId }) {
  const links = { staffId: null, childStudentIds: [], contractorId: contractorId ?? null };

  const Model = STAFF_MODEL[role];
  if (Model && staffId) {
    const staff = await Model.findOne({ _id: staffId, schoolId: ctx.schoolId }).select('_id contractorId').lean();
    if (!staff) throw notFound('Staff record');
    links.staffId = staff._id;
    // A contractor's driver inherits the contractor, which is what narrows them.
    links.contractorId = contractorId ?? staff.contractorId ?? null;
  }

  if (role === ROLES.PARENT && childStudentIds?.length) {
    const children = await Student.find({
      _id: { $in: childStudentIds },
      schoolId: ctx.schoolId,
    })
      .select('_id')
      .lean();

    if (children.length !== childStudentIds.length) {
      throw notFound('One or more of those students');
    }
    links.childStudentIds = children.map((c) => c._id);
  }

  return links;
}

/* -------------------------------------------------------------------------- */
/* Reads                                                                      */
/* -------------------------------------------------------------------------- */

const SORTABLE = ['lastName', 'firstName', 'email', 'role', 'createdAt', 'lastLoginAt'];

const SAFE_FIELDS =
  'publicId firstName lastName email phone role status mustChangePassword ' +
  'contractorId staffId childStudentIds lastLoginAt createdAt';

export async function listUsers(ctx, query = {}) {
  const { page, limit, skip } = parsePagination(query);
  const sort = parseSort(query.sort, SORTABLE, { lastName: 1, firstName: 1 });

  const filter = { schoolId: new mongoose.Types.ObjectId(String(ctx.schoolId)) };
  if (query.role) filter.role = query.role;
  if (query.status) filter.status = query.status;

  if (query.q) {
    const escaped = String(query.q).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'i');
    filter.$or = [{ firstName: regex }, { lastName: regex }, { email: regex }];
  }

  const [items, total] = await Promise.all([
    User.find(filter).select(SAFE_FIELDS).sort(sort).skip(skip).limit(limit).lean(),
    User.countDocuments(filter),
  ]);

  return { items, total, page, limit };
}

/*
 * One account, read whole.
 *
 * The address joins the safe fields here and nowhere else: a list of a
 * hundred parents has no business carrying a hundred home addresses, but the
 * form that edits one cannot show what it is about to overwrite without it.
 */
export async function getUser(ctx, id) {
  const user = await User.findOne({ _id: id, schoolId: ctx.schoolId })
    .select(`${SAFE_FIELDS} +address`)
    .lean();
  if (!user) throw notFound('User');
  return user;
}

/* -------------------------------------------------------------------------- */
/* Writes                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Create an account.
 *
 * Returns `{ user, temporaryPassword }`. The password is in the response body
 * once and is never stored, logged or retrievable — `redact()` covers the field
 * name, and if the administrator loses it the only route is `resetPassword`,
 * which issues a new one.
 */
/**
 * An address as the form sent it, ready to store.
 *
 * Converts the form's `{lat, lng}` into a GeoJSON point and marks it as
 * placed by a person, so nothing recomputes it later; otherwise asks the
 * geocoder, which answers null when it is unconfigured or unsure. An address
 * with no point is a perfectly good address — it is text a driver can read —
 * so nothing here is allowed to fail the save.
 */
function resolveAddress(address, previous) {
  if (address === undefined) return undefined;
  if (address === null) return null;

  const { location, ...text } = address;

  if (location) {
    return Promise.resolve({
      ...text,
      location: toPoint(location.lat, location.lng),
      locationSource: LOCATION_SOURCE.MANUAL,
    });
  }

  /*
   * An explicit null is somebody removing a pin they say is wrong. Keeping
   * the old point because the text did not change would quietly refuse them,
   * so the point is dropped and the text is looked up again from scratch.
   */
  if (location === null) return withLocation({ ...text }, null);

  return withLocation(
    { ...text, location: previous?.location, locationSource: previous?.locationSource },
    previous,
  );
}

export async function createAccount(ctx, data, { req } = {}) {
  const actor = req?.user;
  assertCanGrantRole(actor, data.role);

  const email = data.email.toLowerCase();

  /*
   * Unique per school, not globally: the same address can legitimately belong to
   * a parent at one school and a teacher at another, and `login` already handles
   * that ambiguity by asking which school.
   */
  const existing = await User.findOne({ email, schoolId: ctx.schoolId }).select('_id').lean();
  if (existing) {
    throw conflict('An account with that email already exists at this school.');
  }

  const links = await resolveLinks(ctx, data);
  const temporaryPassword = generateTemporaryPassword();
  const address = await resolveAddress(data.address);

  const [created] = await User.create([
    {
      schoolId: ctx.schoolId,
      role: data.role,
      email,
      firstName: data.firstName,
      lastName: data.lastName ?? '',
      phone: data.phone,
      ...(address ? { address } : {}),
      passwordHash: await hashPassword(temporaryPassword),
      authProviders: [AUTH_PROVIDER.LOCAL],
      // Not yet used, and gated until the person chooses their own password.
      status: USER_STATUS.PENDING_INVITE,
      mustChangePassword: true,
      ...links,
    },
  ]);

  // Both sides of the parent-child link are written together — see studentService.
  if (links.childStudentIds.length) {
    await Student.updateMany(
      { _id: { $in: links.childStudentIds }, schoolId: ctx.schoolId },
      { $addToSet: { parentUserIds: created._id } },
    );
  }

  // And both sides of the staff link. The seeder has always written the reverse
  // one; this did not, so a login created here left `Driver.userId` null while a
  // seeded one had it. `Teacher.userId` carries a unique partial index and the
  // class scope resolves through it, so the asymmetry is not cosmetic.
  await linkStaffRecord(ctx, data.role, links.staffId, created._id);

  await recordAudit({
    action: AUDIT_ACTION.USER_CREATED,
    req,
    schoolId: ctx.schoolId,
    target: { type: 'User', id: created._id, publicId: created.publicId, label: created.fullName },
    // Deliberately no password, and no `changes` block that could carry one.
    context: { role: created.role, linkedChildren: links.childStudentIds.length },
  });

  return { user: await getUser(ctx, created._id), temporaryPassword };
}

/**
 * Update an account.
 *
 * Role changes are allowed but re-checked against the escalation guard, and they
 * end every open session: the access token carries the role, and a token
 * describing a user who no longer exists in that form should not keep working.
 */
export async function updateAccount(ctx, id, data, { req } = {}) {
  const before = await User.findOne({ _id: id, schoolId: ctx.schoolId });
  if (!before) throw notFound('User');

  const patch = {};
  for (const field of ['firstName', 'lastName', 'phone']) {
    if (data[field] !== undefined) patch[field] = data[field];
  }

  if (data.address !== undefined) {
    patch.address = await resolveAddress(data.address, before.address);
  }

  if (data.role && data.role !== before.role) {
    assertCanGrantRole(req?.user, data.role);
    patch.role = data.role;
  }

  const role = patch.role ?? before.role;

  if (data.staffId !== undefined || data.childStudentIds !== undefined || data.contractorId !== undefined) {
    const links = await resolveLinks(ctx, {
      role,
      staffId: data.staffId,
      childStudentIds: data.childStudentIds,
      contractorId: data.contractorId,
    });

    if (data.staffId !== undefined) {
      patch.staffId = links.staffId;
      await linkStaffRecord(ctx, role, links.staffId, before._id);
    }
    if (data.contractorId !== undefined) patch.contractorId = links.contractorId;

    if (data.childStudentIds !== undefined) {
      patch.childStudentIds = links.childStudentIds;

      // Keep the student side in step, both directions.
      await Student.updateMany(
        { schoolId: ctx.schoolId, parentUserIds: before._id },
        { $pull: { parentUserIds: before._id } },
      );
      if (links.childStudentIds.length) {
        await Student.updateMany(
          { _id: { $in: links.childStudentIds }, schoolId: ctx.schoolId },
          { $addToSet: { parentUserIds: before._id } },
        );
      }
    }
  }

  if (patch.role) {
    patch.tokensValidFrom = new Date();
    await Session.updateMany(
      { userId: before._id, revokedAt: null },
      { $set: { revokedAt: new Date(), revokedReason: 'ROLE_CHANGED' } },
    );
  }

  await User.updateOne({ _id: before._id }, { $set: patch });

  await recordAudit({
    action: AUDIT_ACTION.USER_UPDATED,
    req,
    schoolId: ctx.schoolId,
    target: { type: 'User', id: before._id, publicId: before.publicId, label: before.fullName },
    changes: patch.role ? { role: { from: before.role, to: patch.role } } : undefined,
  });

  return getUser(ctx, before._id);
}

/**
 * Deactivate an account, and end its sessions in the same breath.
 *
 * Leaving the sessions alive would mean a removed staff member keeps working
 * until their access token expires — which, for someone who can see a student
 * manifest, is fifteen minutes too long.
 */
export async function deactivateAccount(ctx, id, { reason, req } = {}) {
  const user = await User.findOne({ _id: id, schoolId: ctx.schoolId });
  if (!user) throw notFound('User');

  if (String(user._id) === String(req?.user?.id)) {
    throw new AppError(ERROR_CODES.VALIDATION_ERROR, 'You cannot deactivate your own account.');
  }

  await User.updateOne(
    { _id: user._id },
    {
      $set: {
        status: USER_STATUS.INACTIVE,
        deactivatedAt: new Date(),
        deactivatedReason: reason,
        tokensValidFrom: new Date(),
      },
    },
  );

  await Session.updateMany(
    { userId: user._id, revokedAt: null },
    { $set: { revokedAt: new Date(), revokedReason: 'USER_DEACTIVATED' } },
  );

  await recordAudit({
    action: AUDIT_ACTION.USER_DEACTIVATED,
    req,
    schoolId: ctx.schoolId,
    target: { type: 'User', id: user._id, publicId: user.publicId, label: user.fullName },
    context: { reason },
  });

  return getUser(ctx, user._id);
}

/**
 * Issue a new temporary password.
 *
 * With email delivery deferred there is no self-service reset, so this is how a
 * parent who has forgotten their password gets back in. It re-gates the account
 * and ends every session, because the administrator now knows a password that
 * opens it and should not for longer than it takes to hand it over.
 */
export async function resetPassword(ctx, id, { req } = {}) {
  const user = await User.findOne({ _id: id, schoolId: ctx.schoolId });
  if (!user) throw notFound('User');

  const temporaryPassword = generateTemporaryPassword();

  await User.updateOne(
    { _id: user._id },
    {
      $set: {
        passwordHash: await hashPassword(temporaryPassword),
        mustChangePassword: true,
        status: USER_STATUS.PENDING_INVITE,
        tokensValidFrom: new Date(),
      },
    },
  );

  await Session.updateMany(
    { userId: user._id, revokedAt: null },
    { $set: { revokedAt: new Date(), revokedReason: 'PASSWORD_RESET' } },
  );

  await recordAudit({
    action: AUDIT_ACTION.USER_UPDATED,
    req,
    schoolId: ctx.schoolId,
    target: { type: 'User', id: user._id, publicId: user.publicId, label: user.fullName },
    context: { change: 'password reset by an administrator' },
  });

  return { user: await getUser(ctx, user._id), temporaryPassword };
}

export default {
  listUsers,
  getUser,
  createAccount,
  updateAccount,
  deactivateAccount,
  resetPassword,
  generateTemporaryPassword,
};
