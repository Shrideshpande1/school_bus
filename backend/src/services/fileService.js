/**
 * Files: uploading, reading, sharing and expiry (`PL-27`, `SC-22`, `SC-28`,
 * `SA-22`, `PA-12`, `CO-04`).
 *
 * The storage seam deals in bytes. This deals in the only question that
 * matters once the bytes are stored: **may this person read this file?**
 *
 * That question is answered in one place, `canRead`, rather than at each of
 * the six call sites that need it. A medical form attached to a child, a
 * driver's licence, a contractor's fitness certificate and a circular sent to
 * every parent all have different answers, and spreading those across the
 * routes that happen to serve them is how one of them ends up wrong.
 *
 * Downloads are served by the application, never by a path into the bucket.
 * `PL-27` requires that child-related documents are not readable by whoever
 * has the URL, and a signed link that the application verifies is the only
 * version of "signed URL" that keeps that true.
 */
import crypto from 'node:crypto';
import mongoose from 'mongoose';

import { StoredFile } from '../models/StoredFile.js';
import { Student } from '../models/Student.js';
import { Bus } from '../models/Bus.js';
import { Driver } from '../models/Driver.js';
import { Caretaker } from '../models/Caretaker.js';
import { User } from '../models/User.js';

import * as storage from './storage/index.js';
import { recordAudit } from './auditService.js';
import { resolveAudience } from './announcementService.js';
import { notify } from './notificationService.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { notFound, forbidden, validationError } from '../errors/AppError.js';
import {
  AUDIT_ACTION,
  FILE_OWNER_TYPE,
  FILE_SCAN_STATUS,
  FILE_VISIBILITY,
  NOTIFICATION_EVENT,
  ANNOUNCEMENT_AUDIENCE,
  USER_STATUS,
} from '../constants/domain.js';
import { PERMISSIONS } from '../constants/permissions.js';

const log = logger.child({ module: 'files' });

const oid = (value) => new mongoose.Types.ObjectId(String(value));
const str = (value) => (value ? String(value) : null);
const up = (id) => String(id).toUpperCase();

const can = (actor, permission) => {
  const held = actor?.permissions;
  if (!held) return false;
  return typeof held.has === 'function' ? held.has(permission) : held.includes(permission);
};

const isStaff = (actor) => can(actor, PERMISSIONS.FILE_UPLOAD) || can(actor, PERMISSIONS.FILE_MANAGE);

/* -------------------------------------------------------------------------- */
/* May this person read it?                                                   */
/* -------------------------------------------------------------------------- */

/**
 * The single access rule.
 *
 * Written as one function over `(file, actor)` rather than as a query filter,
 * because the guardian case needs a lookup — "is this student one of yours" —
 * and a filter that silently omitted rows would make a forbidden read look
 * like an empty list to the office too.
 *
 * `scope` is the contractor seam (`PL-28`): a contractor carries one, and a
 * file on a bus outside it is not theirs even though they hold `file.view`.
 */
// eslint-disable-next-line require-await -- two of the four branches below await.
export async function canRead(file, ctx) {
  const actor = ctx.actor;

  if (str(file.schoolId) !== str(ctx.schoolId)) return false;

  // A contractor is narrowed to their own resources, permission or not.
  if (ctx.scope?.contractorId) {
    return isContractorsOwn(file, ctx.scope.contractorId);
  }

  if (isStaff(actor)) return true;

  switch (file.visibility) {
    case FILE_VISIBILITY.ALL_PARENTS:
      // Any parent of this school. Circulars, fee notices, forms.
      return can(actor, PERMISSIONS.CHILD_VIEW) || can(actor, PERMISSIONS.FILE_VIEW);

    case FILE_VISIBILITY.GUARDIANS:
      return guardsThisFile(file, actor);

    case FILE_VISIBILITY.CONTRACTOR:
      return Boolean(actor?.contractorId) && isContractorsOwn(file, actor.contractorId);

    case FILE_VISIBILITY.STAFF:
    default:
      // The default is deliberately the narrowest: nobody but staff.
      return false;
  }
}

/** Is the file attached to a child of this parent? */
async function guardsThisFile(file, actor) {
  if (file.ownerType !== FILE_OWNER_TYPE.STUDENT || !file.ownerId) return false;

  const mine = (actor?.childStudentIds ?? []).includes(str(file.ownerId));
  if (mine) return true;

  /*
   * The token's list can be stale — a child linked after the parent signed in
   * would otherwise be invisible until they signed in again. Confirm against
   * the record before refusing.
   */
  const student = await Student.findOne({
    _id: file.ownerId,
    schoolId: file.schoolId,
    parentUserIds: oid(actor.id),
  })
    .select('_id')
    .lean();

  return Boolean(student);
}

/** Does this file hang off something the contractor operates? */
async function isContractorsOwn(file, contractorId) {
  const want = str(contractorId);

  if (file.ownerType === FILE_OWNER_TYPE.CONTRACTOR) return str(file.ownerId) === want;

  if (file.ownerType === FILE_OWNER_TYPE.BUS) {
    const bus = await Bus.findById(file.ownerId).select('contractorId').lean();
    return str(bus?.contractorId) === want;
  }

  if (file.ownerType === FILE_OWNER_TYPE.DRIVER) {
    const driver = await Driver.findById(file.ownerId).select('contractorId').lean();
    return str(driver?.contractorId) === want;
  }

  if (file.ownerType === FILE_OWNER_TYPE.CARETAKER) {
    const caretaker = await Caretaker.findById(file.ownerId).select('contractorId').lean();
    return str(caretaker?.contractorId) === want;
  }

  // A school-wide or student file is never a contractor's.
  return false;
}

/* -------------------------------------------------------------------------- */
/* Uploading                                                                  */
/* -------------------------------------------------------------------------- */

/** The attachment must exist, in this school, before a file can hang off it. */
async function assertOwnerExists(ctx, ownerType, ownerId) {
  if (ownerType === FILE_OWNER_TYPE.SCHOOL) return;

  if (!ownerId) {
    throw validationError({ ownerId: 'Required.' }, `A ${ownerType.toLowerCase()} file needs one.`);
  }

  const models = {
    [FILE_OWNER_TYPE.BUS]: Bus,
    [FILE_OWNER_TYPE.DRIVER]: Driver,
    [FILE_OWNER_TYPE.CARETAKER]: Caretaker,
    [FILE_OWNER_TYPE.STUDENT]: Student,
  };

  const Model = models[ownerType];
  // CONTRACTOR and COMPLAINT are checked by their own services before calling.
  if (!Model) return;

  const exists = await Model.exists({ _id: oid(ownerId), schoolId: oid(ctx.schoolId) });
  if (!exists) throw notFound(ownerType[0] + ownerType.slice(1).toLowerCase());
}

/**
 * Store an uploaded file.
 *
 * The type is checked twice over — declared MIME against the allowlist, and
 * the extension against that type — because `docs/SECURITY.md` asks for both
 * and either alone is trivially fooled by renaming.
 */
export async function upload(ctx, { buffer, originalName, mimeType }, meta, { req } = {}) {
  if (!storage.isAllowedType(mimeType)) {
    throw validationError(
      { file: 'Unsupported type.' },
      'That kind of file cannot be uploaded. PDFs, images and Office documents are accepted.',
    );
  }

  if (!storage.extensionMatches(mimeType, originalName)) {
    throw validationError(
      { file: 'The name and the type disagree.' },
      'That file’s name does not match what it claims to be.',
    );
  }

  await assertOwnerExists(ctx, meta.ownerType, meta.ownerId);

  const key = storage.newKey(ctx.schoolId);
  const { size, checksum } = await storage.put(key, buffer, { contentType: mimeType });

  /*
   * No scanner is wired in yet, so a file is SKIPPED rather than CLEAN:
   * "nobody looked" and "somebody looked and it was fine" are different
   * facts, and recording the second when the first is true is how a
   * scanning requirement quietly becomes a no-op.
   */
  const scanStatus = FILE_SCAN_STATUS.SKIPPED;

  const file = await StoredFile.create({
    schoolId: ctx.schoolId,
    key,
    originalName,
    mimeType,
    size,
    checksum,
    uploadedBy: ctx.actor.id,
    uploadedByName: ctx.actor.fullName ?? null,
    ownerType: meta.ownerType,
    ownerId: meta.ownerId ?? null,
    visibility: meta.visibility,
    label: meta.label,
    note: meta.note,
    documentKind: meta.documentKind,
    issuedOn: meta.issuedOn,
    expiresOn: meta.expiresOn,
    scanStatus,
    scannedAt: new Date(),
  });

  await recordAudit({
    action: AUDIT_ACTION.FILE_UPLOADED,
    req,
    schoolId: ctx.schoolId,
    target: { type: 'StoredFile', id: file._id, publicId: file.publicId, label: file.originalName },
    context: { ownerType: file.ownerType, visibility: file.visibility, size },
  });

  // Telling the people it was shared with is the point of sharing it.
  if (file.visibility !== FILE_VISIBILITY.STAFF) {
    await notifyShared(ctx, file);
  }

  // Through `present`, like every other read. Returning the document straight
  // from `create` handed the storage key back to the uploader, which would
  // make the bucket the access boundary instead of this service.
  return present(file.toObject());
}

/**
 * Tell the people it was shared with.
 *
 * `GUARDIANS` goes through `studentId`, which the notification service
 * already resolves to that child's guardians. `ALL_PARENTS` goes through
 * `resolveAudience`, the announcement fan-out — reused rather than
 * reimplemented, because a second copy of "who counts as a parent of this
 * school" is a second copy that will eventually disagree with the first.
 */
async function notifyShared(ctx, file) {
  const common = {
    event: NOTIFICATION_EVENT.FILE_SHARED,
    schoolId: String(file.schoolId),
    title: file.label || file.originalName,
    body: 'A file has been shared with you.',
    fileId: file.publicId,
  };

  if (file.visibility === FILE_VISIBILITY.GUARDIANS && file.ownerId) {
    notify({ ...common, studentId: String(file.ownerId) });
    return;
  }

  if (file.visibility === FILE_VISIBILITY.ALL_PARENTS) {
    const recipients = await resolveAudience(ctx, {
      groups: [ANNOUNCEMENT_AUDIENCE.PARENTS],
    });
    if (recipients.size) notify({ ...common, userIds: [...recipients.keys()] });
    return;
  }

  /*
   * A contractor share reaches that contractor's own administrators. Resolved
   * here rather than through the announcement groups, which have no notion of
   * one contractor as against another.
   */
  if (file.visibility === FILE_VISIBILITY.CONTRACTOR && file.ownerId) {
    const admins = await User.find({
      schoolId: file.schoolId,
      contractorId: file.ownerId,
      status: USER_STATUS.ACTIVE,
    })
      .select('_id')
      .lean();

    if (admins.length) notify({ ...common, userIds: admins.map((u) => String(u._id)) });
  }
}

/* -------------------------------------------------------------------------- */
/* Reading                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * What is attached to one record.
 *
 * Filtered through `canRead` rather than by a query, so one rule governs both
 * the list and the download. A parent listing a student's files sees the ones
 * shared with guardians and not the school's internal notes on the same child.
 */
export async function listFor(ctx, { ownerType, ownerId, visibility, expiringWithinDays } = {}) {
  const filter = { schoolId: oid(ctx.schoolId), deletedAt: null };

  if (ownerType) filter.ownerType = ownerType;
  if (ownerId) filter.ownerId = oid(ownerId);
  if (visibility) filter.visibility = visibility;

  if (expiringWithinDays) {
    const until = new Date(Date.now() + Number(expiringWithinDays) * 86_400_000);
    filter.expiresOn = { $ne: null, $lte: until };
  }

  const rows = await StoredFile.find(filter).sort({ createdAt: -1 }).limit(500).lean();

  const visible = [];
  for (const row of rows) {
    // Sequential on purpose: the guardian check hits the database, and a
    // school with five hundred files would otherwise open five hundred
    // connections at once to answer one list.
    if (await canRead(row, ctx)) visible.push(present(row));
  }

  return visible;
}

/** Everything shared with this parent, across their children (`PA-12`). */
export async function listForFamily(ctx, userId) {
  const children = await Student.find({
    schoolId: oid(ctx.schoolId),
    parentUserIds: oid(userId),
    isActive: true,
  })
    .select('_id publicId firstName lastName')
    .lean();

  const byId = new Map(children.map((c) => [str(c._id), c]));

  const rows = await StoredFile.find({
    schoolId: oid(ctx.schoolId),
    deletedAt: null,
    $or: [
      { visibility: FILE_VISIBILITY.ALL_PARENTS },
      {
        visibility: FILE_VISIBILITY.GUARDIANS,
        ownerType: FILE_OWNER_TYPE.STUDENT,
        ownerId: { $in: children.map((c) => c._id) },
      },
    ],
  })
    .sort({ createdAt: -1 })
    .limit(300)
    .lean();

  return rows.map((row) => {
    const child = byId.get(str(row.ownerId));
    return {
      ...present(row),
      // Whose it is, said the way a parent would say it.
      forChild: child ? `${child.firstName} ${child.lastName ?? ''}`.trim() : null,
    };
  });
}

/** Strip what a client has no business seeing. */
function present(file) {
  // The storage key is internal: it is the one value that, leaked, turns the
  // bucket into the access-control boundary instead of this service.
  const { key: _key, ...rest } = file;
  return rest;
}

export async function getOne(ctx, id) {
  const file = await StoredFile.findOne({
    schoolId: oid(ctx.schoolId),
    publicId: up(id),
    deletedAt: null,
  }).lean();

  if (!file) throw notFound('File');
  // Not found rather than forbidden: a probe learns nothing from the answer.
  if (!(await canRead(file, ctx))) throw notFound('File');

  return present(file);
}

/**
 * Open a file for sending.
 *
 * Returns the record *and* the stream, because the caller needs the content
 * type and the name for the response headers and has no other way to get them
 * once the key has been stripped.
 */
export async function openForDownload(ctx, id, { req } = {}) {
  const file = await StoredFile.findOne({
    schoolId: oid(ctx.schoolId),
    publicId: up(id),
    deletedAt: null,
  }).lean();

  if (!file) throw notFound('File');
  if (!(await canRead(file, ctx))) throw notFound('File');

  if (env.storage.requireScan && file.scanStatus !== FILE_SCAN_STATUS.CLEAN) {
    throw forbidden('That file has not been scanned yet. Try again shortly.');
  }

  if (file.scanStatus === FILE_SCAN_STATUS.INFECTED) {
    throw forbidden('That file was rejected by the virus scanner.');
  }

  await recordAudit({
    action: AUDIT_ACTION.FILE_DOWNLOADED,
    req,
    schoolId: ctx.schoolId,
    target: { type: 'StoredFile', id: file._id, publicId: file.publicId, label: file.originalName },
  });

  return { file: present(file), body: await storage.stream(file.key) };
}

/* -------------------------------------------------------------------------- */
/* Signed links                                                               */
/* -------------------------------------------------------------------------- */

/**
 * A short-lived link that proves *this* person was allowed to read *this*
 * file at the moment it was issued.
 *
 * Needed because an `<img>` or a new tab cannot carry an Authorization
 * header. The signature binds the file, the user and the expiry together, so
 * a link forwarded to somebody else is useless and a link kept is useless
 * tomorrow — which is what `PL-27` means by a file not being world-readable
 * by URL.
 */
const signingKey = () =>
  crypto.createHash('sha256').update(`file-link:${env.JWT_ACCESS_SECRET}`).digest();

const sign = (fileId, userId, expiresAt) =>
  crypto
    .createHmac('sha256', signingKey())
    .update(`${up(fileId)}.${String(userId)}.${expiresAt}`)
    .digest('base64url');

export async function signDownload(ctx, id) {
  // Issuing a link is a read: the same check, so a link can never be minted
  // for a file the asker could not have downloaded directly.
  const file = await getOne(ctx, id);

  const expiresAt = Date.now() + env.storage.downloadTtlMs;

  /*
   * The user is named *in* the token and covered by the signature. That is
   * what makes a forwarded link useless to the person it was forwarded to:
   * the link does not say "whoever holds this may read the file", it says
   * "this account may, until this moment".
   */
  return {
    publicId: file.publicId,
    originalName: file.originalName,
    expiresAt: new Date(expiresAt).toISOString(),
    token: `${expiresAt}.${ctx.actor.id}.${sign(file.publicId, ctx.actor.id, expiresAt)}`,
  };
}

/**
 * Read a presented link.
 *
 * Returns the user it was issued to, or null. `timingSafeEqual` rather than
 * `===`, because a short-circuiting comparison leaks how much of a guess was
 * right one byte at a time.
 */
export function readDownloadToken(publicId, token) {
  const [expiresRaw, userId, signature] = String(token ?? '').split('.');
  const expiresAt = Number(expiresRaw);

  if (!signature || !userId || !Number.isFinite(expiresAt)) return null;
  if (expiresAt < Date.now()) return null;

  const a = Buffer.from(signature);
  const b = Buffer.from(sign(publicId, userId, expiresAt));

  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  return userId;
}

/* -------------------------------------------------------------------------- */
/* Changing and removing                                                      */
/* -------------------------------------------------------------------------- */

/** Re-label, re-date, or change who can see it (`SC-28`). */
export async function update(ctx, id, patch, { req } = {}) {
  const file = await StoredFile.findOne({
    schoolId: oid(ctx.schoolId),
    publicId: up(id),
    deletedAt: null,
  });

  if (!file) throw notFound('File');

  const wasShared = file.visibility !== FILE_VISIBILITY.STAFF;
  Object.assign(file, patch);
  await file.save();

  await recordAudit({
    action: patch.visibility ? AUDIT_ACTION.FILE_SHARED : AUDIT_ACTION.FILE_UPLOADED,
    req,
    schoolId: ctx.schoolId,
    target: { type: 'StoredFile', id: file._id, publicId: file.publicId, label: file.originalName },
    context: { visibility: file.visibility },
  });

  // Newly shared, rather than shared again: re-saving a label should not
  // notify three hundred families a second time.
  if (!wasShared && file.visibility !== FILE_VISIBILITY.STAFF) await notifyShared(ctx, file);

  return present(file.toObject());
}

/**
 * Remove a file.
 *
 * The bytes go and the row stays, marked. "Who removed the insurance
 * certificate, and when" is a question a school will eventually need
 * answered, and a hard delete answers it with silence.
 */
export async function remove(ctx, id, { req } = {}) {
  const file = await StoredFile.findOne({
    schoolId: oid(ctx.schoolId),
    publicId: up(id),
    deletedAt: null,
  });

  if (!file) throw notFound('File');

  try {
    await storage.remove(file.key);
  } catch (err) {
    // A missing object should not block the record from being marked gone.
    log.warn({ err, key: file.key }, 'Could not remove stored object');
  }

  file.deletedAt = new Date();
  file.deletedBy = ctx.actor.id;
  await file.save();

  await recordAudit({
    action: AUDIT_ACTION.FILE_DELETED,
    req,
    schoolId: ctx.schoolId,
    target: { type: 'StoredFile', id: file._id, publicId: file.publicId, label: file.originalName },
  });

  return { publicId: file.publicId, deletedAt: file.deletedAt };
}

/* -------------------------------------------------------------------------- */
/* Expiry (`SC-22`, `CO-04`)                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Documents due to expire, soonest first.
 *
 * Includes the ones that already have, because a lapsed fitness certificate
 * is more urgent than one lapsing next week and hiding it would be the wrong
 * way round.
 */
export function expiring(ctx, { withinDays = 30 } = {}) {
  const until = new Date(Date.now() + withinDays * 86_400_000);

  return StoredFile.find({
    schoolId: oid(ctx.schoolId),
    deletedAt: null,
    expiresOn: { $ne: null, $lte: until },
  })
    .sort({ expiresOn: 1 })
    .limit(200)
    .lean()
    .then((rows) => rows.map(present));
}

export default {
  upload,
  listFor,
  listForFamily,
  getOne,
  openForDownload,
  signDownload,
  readDownloadToken,
  update,
  remove,
  expiring,
  canRead,
};
