/**
 * Queries and complaints (`WORKFLOWS.md §8`).
 *
 * Three people look at the same collection and must see three different
 * things, so the scoping is the whole design and everything else is a status
 * machine.
 *
 * - A **parent** sees the threads they raised, and nothing else (`PA-09`).
 * - A **teacher** sees what was addressed to them, and nothing else (`TE-07`).
 * - The **office** sees the queue (`SC-30`).
 *
 * `scopeFor` returns `null` for the office — the same shape as
 * `classScopeFor`, deliberately, so there is one idiom in this codebase for
 * "narrowed by relationship, not by role" rather than a second one invented
 * here.
 *
 * Internal notes live on the same thread as the replies, marked. A parent's
 * read strips them. Keeping staff discussion in a second place is how the
 * account of what happened ends up in two halves that disagree.
 */
import mongoose from 'mongoose';

import { Complaint } from '../models/Complaint.js';
import { Student } from '../models/Student.js';
import { Notification } from '../models/Notification.js';
import { User } from '../models/User.js';
import { School } from '../models/School.js';
import { Teacher } from '../models/Teacher.js';

import { recordAudit } from './auditService.js';
import { notify } from './notificationService.js';
import { notFound, forbidden, conflict, validationError } from '../errors/AppError.js';
import {
  AUDIT_ACTION,
  COMPLAINT_RECIPIENT,
  INCIDENT_STATUS,
  NOTIFICATION_EVENT,
  canTransitionComplaint,
  isSafetyComplaint,
} from '../constants/domain.js';
import { PERMISSIONS } from '../constants/permissions.js';

const oid = (value) => new mongoose.Types.ObjectId(String(value));
const str = (value) => (value ? String(value) : null);
const up = (id) => String(id).toUpperCase();

/**
 * The principal carries a `Set`, not an array — `effectivePermissions` builds
 * one so a denial can be removed from it. Accepting either keeps this usable
 * from a test that hands in a plain object.
 */
const can = (actor, permission) => {
  const held = actor?.permissions;
  if (!held) return false;
  return typeof held.has === 'function' ? held.has(permission) : held.includes(permission);
};

/* -------------------------------------------------------------------------- */
/* Who may see what                                                           */
/* -------------------------------------------------------------------------- */

/**
 * The filter fragment narrowing this caller to their own.
 *
 * `null` means no narrowing — the office. Anything else is merged into the
 * query rather than checked after the fact, so a caller cannot page past
 * their own rows into somebody else's.
 */
export function scopeFor(actor) {
  if (can(actor, PERMISSIONS.COMPLAINT_MANAGE)) return null;

  /*
   * A transport manager may read and reply across the queue but not assign or
   * close it. Giving them `COMPLAINT_RESPOND` without `COMPLAINT_MANAGE` is
   * what distinguishes them, so the read is unnarrowed and the writes are the
   * thing the route gates.
   */
  if (can(actor, PERMISSIONS.COMPLAINT_RESPOND) && actor?.role !== 'TEACHER') return null;

  // A teacher: what was addressed to them by name.
  if (can(actor, PERMISSIONS.COMPLAINT_RESPOND)) return { recipientUserId: oid(actor.id) };

  // A parent: what they raised.
  return { raisedBy: oid(actor.id) };
}

/** May this caller read internal staff notes on a thread? */
const seesInternal = (actor) =>
  can(actor, PERMISSIONS.COMPLAINT_RESPOND) || can(actor, PERMISSIONS.COMPLAINT_MANAGE);

/** Strip what the reader is not entitled to. */
function forReader(complaint, actor) {
  if (seesInternal(actor)) return complaint;
  return { ...complaint, messages: (complaint.messages ?? []).filter((m) => !m.isInternal) };
}

/* -------------------------------------------------------------------------- */
/* Raising one                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Work out who a parent addressed it to.
 *
 * Naming a *type* is what a parent can reasonably do — "the class teacher" —
 * and resolving that to an account is the server's job, because a parent who
 * had to pick the right user out of a list would address half of them wrongly.
 * An unresolvable recipient is not an error: it falls to the office, which is
 * where it would have been escalated anyway.
 */
async function resolveRecipient(ctx, { recipientType, studentId }) {
  if (recipientType === COMPLAINT_RECIPIENT.OFFICE || !studentId) {
    return { recipientUserId: null, recipientName: null };
  }

  const student = await Student.findOne({ _id: oid(studentId), schoolId: oid(ctx.schoolId) })
    .select('classId')
    .lean();

  if (!student) return { recipientUserId: null, recipientName: null };

  if (recipientType === COMPLAINT_RECIPIENT.TEACHER) {
    const teacher = await Teacher.findOne({
      schoolId: oid(ctx.schoolId),
      assignments: { $elemMatch: { classId: student.classId, isClassTeacher: true } },
    })
      .select('userId firstName lastName')
      .lean();

    if (!teacher?.userId) return { recipientUserId: null, recipientName: null };

    return {
      recipientUserId: teacher.userId,
      recipientName: `${teacher.firstName} ${teacher.lastName ?? ''}`.trim(),
    };
  }

  /*
   * Driver and caretaker are deliberately not resolved to an account here.
   *
   * Which driver was on the bus depends on the day and the trip, and guessing
   * from the bus's default crew would address a complaint about Tuesday to
   * whoever happens to be the usual driver today. The office routes it, which
   * is the honest answer rather than a confident wrong one.
   */
  return { recipientUserId: null, recipientName: null };
}

/**
 * A parent raises one.
 *
 * Every reference the parent supplies is re-checked against their own
 * relationships rather than trusted: the child must be theirs, and the
 * notification they attached as evidence must be one that was sent to them.
 * Both are the sort of id that is trivial to change in a request.
 */
export async function raise(ctx, data, { req } = {}) {
  const actor = ctx.actor;

  if (data.studentId) {
    const mine = (actor.childStudentIds ?? []).includes(str(data.studentId));
    if (!mine) {
      const student = await Student.findOne({
        _id: oid(data.studentId),
        schoolId: oid(ctx.schoolId),
        parentUserIds: oid(actor.id),
      })
        .select('_id')
        .lean();

      if (!student) throw forbidden('That is not your child.');
    }
  }

  /*
   * The evidence (`PA-09`). A notification belonging to somebody else is not
   * attachable, so the id cannot be used to learn that a notification exists.
   */
  let notificationId = null;
  if (data.notificationPublicId) {
    const notification = await Notification.findOne({
      publicId: up(data.notificationPublicId),
      userId: oid(actor.id),
    })
      .select('_id tripId busId')
      .lean();

    if (!notification) throw notFound('Notification');
    notificationId = notification._id;
    data.tripId = data.tripId ?? notification.tripId ?? null;
    data.busId = data.busId ?? notification.busId ?? null;
  }

  const school = await School.findById(ctx.schoolId).select('settings').lean();
  const hours = school?.settings?.complaintResponseHours ?? 48;

  const { recipientUserId, recipientName } = await resolveRecipient(ctx, data);

  const complaint = await Complaint.create({
    schoolId: ctx.schoolId,
    kind: data.kind,
    category: data.category,
    subject: data.subject,
    body: data.body,
    raisedBy: actor.id,
    raisedByName: actor.fullName ?? null,
    studentId: data.studentId ?? null,
    recipientType: data.recipientType,
    recipientUserId,
    recipientName,
    notificationId,
    tripId: data.tripId ?? null,
    busId: data.busId ?? null,
    // The clock starts when the parent pressed send, not when somebody opened it.
    dueAt: new Date(Date.now() + hours * 3600 * 1000),
  });

  await recordAudit({
    action: AUDIT_ACTION.COMPLAINT_RAISED,
    req,
    schoolId: ctx.schoolId,
    target: {
      type: 'Complaint',
      id: complaint._id,
      publicId: complaint.publicId,
      label: complaint.subject,
    },
    context: { category: complaint.category, recipientType: complaint.recipientType },
  });

  /*
   * The office is always told, even when a teacher was named. `SC-30` is a
   * queue, and a queue that only learns about the ones nobody answered is a
   * queue that finds out too late.
   */
  notify({
    event: NOTIFICATION_EVENT.COMPLAINT_RAISED,
    schoolId: String(ctx.schoolId),
    notifyStaff: true,
    userIds: recipientUserId ? [String(recipientUserId)] : [],
    title: complaint.subject,
    body: `${complaint.raisedByName ?? 'A parent'} raised a ${complaint.kind.toLowerCase()}.`,
    complaintId: complaint.publicId,
  });

  return complaint.toObject();
}

/* -------------------------------------------------------------------------- */
/* Reading                                                                    */
/* -------------------------------------------------------------------------- */

export async function list(ctx, { status, category, mine, overdue, limit = 50 } = {}) {
  const filter = { schoolId: oid(ctx.schoolId), ...(scopeFor(ctx.actor) ?? {}) };

  if (status) filter.status = status;
  if (category) filter.category = category;
  if (mine) filter.assignedTo = oid(ctx.actor.id);
  if (overdue) {
    filter.dueAt = { $lt: new Date() };
    filter.status = { $nin: [INCIDENT_STATUS.RESOLVED, INCIDENT_STATUS.CLOSED] };
  }

  const items = await Complaint.find(filter)
    .populate('studentId', 'firstName lastName publicId')
    .populate('assignedTo', 'fullName')
    // Oldest open first: the queue is worked from the one that has waited longest.
    .sort({ status: 1, raisedAt: 1 })
    .limit(Math.min(limit, 200))
    .lean();

  return items.map((item) => forReader(item, ctx.actor));
}

export async function getOne(ctx, id) {
  const complaint = await Complaint.findOne({
    schoolId: oid(ctx.schoolId),
    publicId: up(id),
    ...(scopeFor(ctx.actor) ?? {}),
  })
    .populate('studentId', 'firstName lastName publicId')
    .populate('assignedTo', 'fullName')
    .lean();

  // Not found rather than forbidden: a parent probing ids learns nothing.
  if (!complaint) throw notFound('Complaint');

  return forReader(complaint, ctx.actor);
}

/** The counts the inbox header shows. */
export async function summary(ctx) {
  const base = { schoolId: oid(ctx.schoolId), ...(scopeFor(ctx.actor) ?? {}) };
  const open = { $nin: [INCIDENT_STATUS.RESOLVED, INCIDENT_STATUS.CLOSED] };

  const [open_, overdue, unassigned, safety] = await Promise.all([
    Complaint.countDocuments({ ...base, status: open }),
    Complaint.countDocuments({ ...base, status: open, dueAt: { $lt: new Date() } }),
    Complaint.countDocuments({ ...base, status: open, assignedTo: null }),
    Complaint.countDocuments({ ...base, status: open, isSafety: true }),
  ]);

  return { open: open_, overdue, unassigned, safety };
}

/* -------------------------------------------------------------------------- */
/* Working one                                                                */
/* -------------------------------------------------------------------------- */

/** Load one this caller is entitled to act on, or refuse. */
async function loadForAction(ctx, id) {
  const complaint = await Complaint.findOne({
    schoolId: oid(ctx.schoolId),
    publicId: up(id),
    ...(scopeFor(ctx.actor) ?? {}),
  });

  if (!complaint) throw notFound('Complaint');
  return complaint;
}

/**
 * Add a message to the thread.
 *
 * A staff reply moves an untouched complaint to ACKNOWLEDGED, because that is
 * what answering one means and asking somebody to press a second button to
 * say so is how a status field stops matching reality. An internal note does
 * not: it is not an answer to the parent.
 */
export async function reply(ctx, id, { body, isInternal = false }, { req } = {}) {
  const actor = ctx.actor;
  const complaint = await loadForAction(ctx, id);

  if (isInternal && !seesInternal(actor)) {
    throw forbidden('Only staff can add an internal note.');
  }

  if (complaint.status === INCIDENT_STATUS.CLOSED) {
    throw conflict('This thread is closed. Reopen it before replying.');
  }

  complaint.messages.push({
    byUserId: actor.id,
    byName: actor.fullName ?? null,
    byRole: actor.role,
    body,
    isInternal,
  });

  const isStaff = seesInternal(actor);

  if (isStaff && !isInternal && complaint.status === INCIDENT_STATUS.OPEN) {
    complaint.status = INCIDENT_STATUS.ACKNOWLEDGED;
    complaint.acknowledgedAt = new Date();
    complaint.acknowledgedBy = actor.id;
  }

  await complaint.save();

  await recordAudit({
    action: AUDIT_ACTION.COMPLAINT_REPLIED,
    req,
    schoolId: ctx.schoolId,
    target: {
      type: 'Complaint',
      id: complaint._id,
      publicId: complaint.publicId,
      label: complaint.subject,
    },
    context: { isInternal },
  });

  // An internal note reaches nobody outside the office, which is the point of it.
  if (!isInternal) {
    notify({
      event: NOTIFICATION_EVENT.COMPLAINT_REPLIED,
      schoolId: String(ctx.schoolId),
      userIds: isStaff ? [String(complaint.raisedBy)] : [],
      notifyStaff: !isStaff,
      title: complaint.subject,
      body: isStaff ? 'The school replied to your query.' : 'A parent replied.',
      complaintId: complaint.publicId,
    });
  }

  return forReader(complaint.toObject(), actor);
}

/** Hand it to somebody. `COMPLAINT_MANAGE` only — the route enforces that. */
export async function assign(ctx, id, userId, { req } = {}) {
  const complaint = await loadForAction(ctx, id);

  const assignee = await User.findOne({ _id: oid(userId), schoolId: oid(ctx.schoolId) })
    .select('fullName')
    .lean();

  if (!assignee) throw notFound('User');

  complaint.assignedTo = assignee._id;
  complaint.assignedToName = assignee.fullName ?? null;
  complaint.assignedAt = new Date();
  await complaint.save();

  await recordAudit({
    action: AUDIT_ACTION.COMPLAINT_ASSIGNED,
    req,
    schoolId: ctx.schoolId,
    target: {
      type: 'Complaint',
      id: complaint._id,
      publicId: complaint.publicId,
      label: complaint.subject,
    },
    context: { assignedTo: assignee.fullName },
  });

  notify({
    event: NOTIFICATION_EVENT.COMPLAINT_RAISED,
    schoolId: String(ctx.schoolId),
    userIds: [String(assignee._id)],
    title: complaint.subject,
    body: 'A query has been assigned to you.',
    complaintId: complaint.publicId,
  });

  return complaint.toObject();
}

/**
 * Move it along.
 *
 * The transition table refuses the moves that are not moves — CLOSED going
 * anywhere, a jump straight from OPEN to CLOSED that skips the answer. A
 * safety complaint cannot be resolved without a note, because the retention
 * rule exists so somebody can read later what was decided, and a retained
 * record that says only "RESOLVED" satisfies the letter of it and none of the
 * point.
 */
export async function setStatus(ctx, id, status, { resolutionNote } = {}, { req } = {}) {
  const complaint = await loadForAction(ctx, id);

  if (complaint.status === status) return complaint.toObject();

  if (!canTransitionComplaint(complaint.status, status)) {
    throw conflict(
      `A complaint cannot go from ${complaint.status} to ${status}.`,
      undefined,
      { from: complaint.status, to: status },
    );
  }

  if (status === INCIDENT_STATUS.RESOLVED) {
    if (complaint.isSafety && !resolutionNote?.trim()) {
      throw validationError(
        { resolutionNote: 'Required when resolving a safety complaint.' },
        'A safety complaint needs a note saying what was decided.',
      );
    }

    complaint.resolvedAt = new Date();
    complaint.resolvedBy = ctx.actor.id;
    if (resolutionNote) complaint.resolutionNote = resolutionNote;
  }

  if (status === INCIDENT_STATUS.ACKNOWLEDGED && !complaint.acknowledgedAt) {
    complaint.acknowledgedAt = new Date();
    complaint.acknowledgedBy = ctx.actor.id;
  }

  if (status === INCIDENT_STATUS.CLOSED) {
    complaint.closedAt = new Date();
    complaint.closedBy = ctx.actor.id;
  }

  // Reopening: the resolution no longer stands, and leaving it would make the
  // record say it was both settled and not.
  if (status === INCIDENT_STATUS.INVESTIGATING) {
    complaint.resolvedAt = undefined;
    complaint.resolvedBy = null;
  }

  const from = complaint.status;
  complaint.status = status;
  await complaint.save();

  await recordAudit({
    action: AUDIT_ACTION.COMPLAINT_STATUS_CHANGED,
    req,
    schoolId: ctx.schoolId,
    target: {
      type: 'Complaint',
      id: complaint._id,
      publicId: complaint.publicId,
      label: complaint.subject,
    },
    context: { from, to: status, safety: complaint.isSafety },
  });

  if (status === INCIDENT_STATUS.RESOLVED) {
    notify({
      event: NOTIFICATION_EVENT.COMPLAINT_RESOLVED,
      schoolId: String(ctx.schoolId),
      userIds: [String(complaint.raisedBy)],
      title: complaint.subject,
      body: 'The school has answered your query.',
      complaintId: complaint.publicId,
    });
  }

  return complaint.toObject();
}

/**
 * Correct the category.
 *
 * `isSafety` is frozen at creation on purpose, so re-filing a complaint as
 * something else cannot lift the retention rule off a record that was raised
 * about a child's safety. It can be *added*, never removed.
 */
export async function recategorise(ctx, id, category, { req } = {}) {
  const complaint = await loadForAction(ctx, id);

  complaint.category = category;
  if (isSafetyComplaint(category)) complaint.isSafety = true;
  await complaint.save();

  await recordAudit({
    action: AUDIT_ACTION.COMPLAINT_STATUS_CHANGED,
    req,
    schoolId: ctx.schoolId,
    target: {
      type: 'Complaint',
      id: complaint._id,
      publicId: complaint.publicId,
      label: complaint.subject,
    },
    context: { category },
  });

  return complaint.toObject();
}

export default {
  raise,
  list,
  getOne,
  summary,
  reply,
  assign,
  setStatus,
  recategorise,
  scopeFor,
};
