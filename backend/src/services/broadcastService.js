/**
 * Platform broadcasts (`SA-13`, `SA-23`).
 *
 * One wording, written once, delivered into every selected school as an
 * ordinary announcement of that school's own.
 *
 * ## The shape, and why
 *
 * The obvious implementation was to let `Announcement.schoolId` be null and
 * treat the absence as "all schools". `models/PlatformBroadcast.js` explains
 * at length why that is wrong; the short version is that it puts an exception
 * into the one field every tenant rule in the product is built on.
 *
 * So this fans out. For each target school the broadcast creates a real
 * `Announcement` in that tenant and publishes it through
 * `announcementService.publishAnnouncement`, with a context scoped to that
 * school. Everything downstream — audience resolution, receipts,
 * acknowledgement, the notification fan-out, the school's own archive —
 * happens exactly as it does for an announcement the office wrote itself,
 * because it *is* one.
 *
 * ## One school's failure is not the broadcast's
 *
 * A school with nobody in the addressed group is a real and ordinary case —
 * a school with no drivers enrolled yet, told something addressed to crew.
 * Publishing refuses an empty audience, correctly, and that refusal must not
 * take the other forty schools down with it. Each delivery is therefore
 * attempted on its own and its outcome recorded, and the broadcast ends
 * `SENT`, `PARTIAL` or `FAILED` according to what actually happened.
 *
 * ## Sending is not repeatable
 *
 * `send` refuses a broadcast that is not a draft. Without that, a double
 * click writes a second announcement into every school, and because each is
 * a distinct document with its own receipts there is nothing downstream that
 * would collapse them — every parent in every school simply gets it twice.
 */
import mongoose from 'mongoose';

import { PlatformBroadcast } from '../models/PlatformBroadcast.js';
import { School } from '../models/School.js';
import { Announcement } from '../models/Announcement.js';

import * as announcementService from './announcementService.js';
import { recordAudit } from './auditService.js';
import { notFound, conflict, validationError } from '../errors/AppError.js';
import { logger } from '../config/logger.js';
import {
  AUDIT_ACTION,
  ANNOUNCEMENT_STATUS,
  BROADCAST_STATUS,
  SCHOOL_STATUS,
} from '../constants/domain.js';

const log = logger.child({ module: 'broadcast' });

const oid = (value) => new mongoose.Types.ObjectId(String(value));

/** Nobody means to write into four hundred schools in one request by accident. */
export const MAX_SCHOOLS = 500;

/* -------------------------------------------------------------------------- */
/* Reading                                                                    */
/* -------------------------------------------------------------------------- */

export async function listBroadcasts({ page = 1, limit = 20, status } = {}) {
  const filter = status ? { status } : {};
  const skip = (Math.max(1, page) - 1) * limit;

  const [items, total] = await Promise.all([
    PlatformBroadcast.find(filter)
      // The per-school outcomes are a detail view, not a list column.
      .select('-deliveries')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    PlatformBroadcast.countDocuments(filter),
  ]);

  return { items, total, page: Math.max(1, page), limit };
}

export async function getBroadcast(id) {
  const broadcast = await PlatformBroadcast.findOne({
    publicId: String(id).toUpperCase(),
  }).lean();

  if (!broadcast) throw notFound('Broadcast');
  return broadcast;
}

/* -------------------------------------------------------------------------- */
/* Writing                                                                    */
/* -------------------------------------------------------------------------- */

/** A draft is not yet an event; `send` is the thing that gets audited. */
export async function createBroadcast(ctx, data) {
  const broadcast = await PlatformBroadcast.create({
    ...data,
    status: BROADCAST_STATUS.DRAFT,
    createdBy: ctx.actor?.id ?? null,
    authorName: ctx.actor?.fullName ?? null,
  });

  return broadcast.toObject();
}

/** Drafts only, like an announcement — and for the same reason. */
export async function updateBroadcast(id, data) {
  const broadcast = await PlatformBroadcast.findOne({ publicId: String(id).toUpperCase() });
  if (!broadcast) throw notFound('Broadcast');

  if (broadcast.status !== BROADCAST_STATUS.DRAFT) {
    throw conflict('A broadcast that has been sent cannot be edited. Send a correction instead.');
  }

  Object.assign(broadcast, data);
  await broadcast.save();

  return broadcast.toObject();
}

export async function deleteBroadcast(id) {
  const broadcast = await PlatformBroadcast.findOne({ publicId: String(id).toUpperCase() });
  if (!broadcast) throw notFound('Broadcast');

  if (broadcast.status !== BROADCAST_STATUS.DRAFT) {
    // What was said to forty schools is not ours to unsay. Their copies are
    // theirs to archive; the record that we sent it stays.
    throw conflict('A broadcast that has been sent is a record and cannot be deleted.');
  }

  await PlatformBroadcast.deleteOne({ _id: broadcast._id });
  return { deleted: true };
}

/**
 * Which schools a draft would reach, right now.
 *
 * Deliberately a separate call rather than a field on the draft: the answer
 * changes as schools are created and suspended, and an operator about to
 * write into every tenant at once should see the current list rather than one
 * resolved whenever the draft happened to be saved.
 */
export async function resolveTargets({ targetAll, schoolIds = [] }) {
  /*
   * "Every school" means every school that is operating, which includes one
   * on a trial — a trial tenant is a school with children on buses, not a
   * prospect. Suspended and cancelled are left out: nobody there can sign in
   * to read it, and writing announcements into a dead tenant is noise in
   * somebody's cleanup later.
   */
  const filter = targetAll
    ? { status: { $in: [SCHOOL_STATUS.ACTIVE, SCHOOL_STATUS.TRIAL] } }
    : { _id: { $in: schoolIds.map(oid) } };

  const schools = await School.find(filter).select('name status').sort({ name: 1 }).lean();

  if (schools.length > MAX_SCHOOLS) {
    throw conflict(`That would write into ${schools.length} schools, and the limit is ${MAX_SCHOOLS}.`);
  }

  return schools;
}

/**
 * Send it.
 *
 * The loop is sequential on purpose. Each iteration publishes an
 * announcement, which resolves an audience and writes a receipt per
 * recipient; forty of those at once would put a burst of writes on the
 * database for the sake of an operation nobody is waiting on by the second.
 */
export async function send(ctx, id, { req } = {}) {
  const broadcast = await PlatformBroadcast.findOne({ publicId: String(id).toUpperCase() });
  if (!broadcast) throw notFound('Broadcast');

  if (broadcast.status !== BROADCAST_STATUS.DRAFT) {
    throw conflict('That broadcast has already been sent.');
  }

  if (broadcast.audience.length === 0) {
    throw validationError({ audience: 'Required.' }, 'Choose who inside each school should hear it.');
  }

  const schools = await resolveTargets(broadcast);

  if (schools.length === 0) {
    throw conflict('That broadcast is not addressed to any school.');
  }

  const deliveries = [];

  for (const school of schools) {
    /*
     * A context *for that school*, built here rather than taken from the
     * caller. The operator holds `platform.cross_tenant`, so `ctx.schoolId`
     * is whatever tenant they happen to be acting in — using it would write
     * forty copies into one school.
     */
    const schoolCtx = { ...ctx, schoolId: String(school._id) };

    /* Held outside the `try` so the failure path can reach it. */
    let announcement = null;

    try {
      announcement = await Announcement.create({
        schoolId: school._id,
        title: broadcast.title,
        body: broadcast.body,
        kind: broadcast.kind,
        priority: broadcast.priority,
        audience: { groups: broadcast.audience, classIds: [], busIds: [] },
        requiresAcknowledgement: broadcast.requiresAcknowledgement,
        acknowledgeBy: broadcast.acknowledgeBy,
        status: ANNOUNCEMENT_STATUS.DRAFT,
        createdBy: ctx.actor?.id ?? null,
        // Named as what it is in the school's own centre. A school
        // administrator reading "Maintenance on Sunday" should not have to
        // work out which of their colleagues sent it.
        authorName: broadcast.authorName ?? 'School Bus platform',
      });

      const published = await announcementService.publishAnnouncement(
        schoolCtx,
        announcement.publicId,
        { req },
      );

      deliveries.push({
        schoolId: school._id,
        schoolName: school.name,
        announcementId: announcement._id,
        announcementPublicId: announcement.publicId,
        recipientCount: published.recipientCount ?? 0,
        deliveredAt: new Date(),
      });
    } catch (err) {
      /*
       * Recorded, not thrown. The commonest cause by far is an empty
       * audience — a school with no crew enrolled, addressed to crew — and
       * that is information for the operator, not a reason to stop telling
       * everybody else.
       *
       * The draft written a moment ago is removed, though. Leaving it would
       * put an unsent, platform-authored draft into that school's own
       * announcement list, where its office holds `announcement.publish` and
       * could send it themselves — so the platform's record would say the
       * delivery failed while the school had in fact published it. Nothing is
       * lost by removing it: the evidence lives on the broadcast, which keeps
       * the school, the reason and the attempt. A draft nobody was ever shown
       * is not a record.
       */
      if (announcement?._id) {
        await Announcement.deleteOne({
          _id: announcement._id,
          status: ANNOUNCEMENT_STATUS.DRAFT,
        }).catch(() => {});
      }

      deliveries.push({
        schoolId: school._id,
        schoolName: school.name,
        failureReason: String(err.message ?? 'Delivery failed.').slice(0, 400),
      });

      log.warn(
        { schoolId: String(school._id), broadcast: broadcast.publicId, reason: err.message },
        'Broadcast delivery failed for one school',
      );
    }
  }

  const reached = deliveries.filter((d) => d.announcementId);
  const failed = deliveries.filter((d) => !d.announcementId);

  broadcast.deliveries = deliveries;
  broadcast.schoolIds = schools.map((s) => s._id);
  broadcast.schoolsReached = reached.length;
  broadcast.schoolsFailed = failed.length;
  broadcast.recipientCount = reached.reduce((sum, d) => sum + (d.recipientCount ?? 0), 0);
  broadcast.sentAt = new Date();
  broadcast.sentBy = ctx.actor?.id ?? null;

  // `PARTIAL` is an outcome, not an error. See the note on the status enum.
  broadcast.status =
    reached.length === 0
      ? BROADCAST_STATUS.FAILED
      : failed.length > 0
        ? BROADCAST_STATUS.PARTIAL
        : BROADCAST_STATUS.SENT;

  await broadcast.save();

  await recordAudit({
    action: AUDIT_ACTION.BROADCAST_SENT,
    req,
    // No tenant: this happened on the platform plane, to many schools at once.
    schoolId: null,
    target: {
      type: 'PlatformBroadcast',
      id: broadcast._id,
      publicId: broadcast.publicId,
      label: broadcast.title,
    },
    context: {
      schools: schools.length,
      reached: reached.length,
      failed: failed.length,
      recipients: broadcast.recipientCount,
    },
  });

  log.info(
    {
      broadcast: broadcast.publicId,
      schools: schools.length,
      reached: reached.length,
      recipients: broadcast.recipientCount,
    },
    'Broadcast sent',
  );

  return broadcast.toObject();
}

export default {
  listBroadcasts,
  getBroadcast,
  createBroadcast,
  updateBroadcast,
  deleteBroadcast,
  resolveTargets,
  send,
  MAX_SCHOOLS,
};
