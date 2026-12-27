/**
 * Students and their families.
 *
 * Two things here are load-bearing.
 *
 * The parent-child link is stored twice — `User.childStudentIds` and
 * `Student.parentUserIds` — because both directions are read on hot paths: a
 * parent opening the app needs their children, and a boarding event needs the
 * child's parents to notify. Denormalisation is the right call, but it is only
 * safe if the two sides are written together, which is what `linkParent` and
 * `unlinkParent` are for. They are the only places either field is touched.
 *
 * And `User.childStudentIds` is what authorization reads (`requireOwnChild`),
 * so a stale link is not a display bug — it decides who may watch a child's bus.
 */
import { Student } from '../models/Student.js';
import { LOCATION_SOURCE } from '../models/shared/addressSchema.js';
import { withLocation } from './geocodeService.js';
import { toPoint } from '../utils/geo.js';
import { assertSeatAvailable } from './entitlementService.js';
import { ENTITLEMENT } from '../constants/domain.js';
import { User } from '../models/User.js';
import { SchoolClass } from '../models/SchoolClass.js';
import { studentRepo } from '../repositories/index.js';
import { createCrudService } from './crudService.js';
import { classScopeFor, applyClassScope } from './teacherService.js';
import { recordAudit } from './auditService.js';
import { effectiveAssignmentsFor, assignmentHistoryFor } from './transportAssignmentService.js';
import { AppError, notFound, conflict } from '../errors/AppError.js';
import { ERROR_CODES } from '../constants/errorCodes.js';
import { AUDIT_ACTION } from '../constants/domain.js';
import { ROLES } from '../constants/roles.js';
import { asBoolean, asString, parseFilters } from '../utils/pagination.js';
import { inTransaction } from '../utils/transaction.js';

const crud = createCrudService({
  repo: studentRepo,
  resourceType: 'Student',
  createdAction: AUDIT_ACTION.USER_CREATED,
  updatedAction: AUDIT_ACTION.USER_UPDATED,
  label: (doc) => `${doc?.firstName ?? ''} ${doc?.lastName ?? ''}`.trim(),
  auditFields: ['firstName', 'lastName', 'classId', 'sectionId', 'usesTransport', 'isActive'],
});

/* -------------------------------------------------------------------------- */
/* Reads                                                                      */
/* -------------------------------------------------------------------------- */

export async function listStudents(ctx, query) {
  const filters = parseFilters(query, {
    classId: asString,
    sectionId: asString,
    usesTransport: asBoolean,
    isActive: asBoolean,
  });

  /*
   * A teacher sees their own classes and nothing else. The tenant has already
   * been established; this is the relationship layer on top of it, and it is a
   * no-op for every principal that is not class-scoped.
   */
  const classIds = await classScopeFor(ctx, ctx.actor);

  return studentRepo.list(ctx, {
    filter: applyClassScope(filters, classIds),
    query,
    populate: [{ path: 'classId', select: 'name level publicId sections' }],
    defaultSort: { lastName: 1, firstName: 1 },
  });
}

/**
 * One student, with transport.
 *
 * `includeSensitive` controls the fields the model marks `select: false` —
 * medical notes, date of birth, authorized pickups, the home address. Off by
 * default so a careless read cannot sweep them up; the caller asking for them
 * is a caller who has had their permission checked and whose access will be
 * audited.
 *
 * The home address is in that set and not beside the name, because it is the
 * one field here that tells a stranger where to find the child.
 */
export async function getStudent(ctx, id, { includeSensitive = false } = {}) {
  const select = includeSensitive
    ? '+medicalNotes +dateOfBirth +authorizedPickups +photoKey +homeAddress'
    : undefined;

  const student = await studentRepo.findByIdOrFail(ctx, id, {
    select,
    populate: [{ path: 'classId', select: 'name level publicId sections' }],
  });

  /*
   * "Not found" rather than "forbidden" for a child outside a teacher's
   * classes — saying forbidden would confirm the record exists, which is the
   * same reasoning `findByIdOrFail` already applies across tenants.
   */
  const classIds = await classScopeFor(ctx, ctx.actor);
  if (classIds !== null) {
    const studentClassId = String(student.classId?._id ?? student.classId ?? '');
    if (!classIds.includes(studentClassId)) throw notFound('Student');
  }

  const [assignments, parents] = await Promise.all([
    effectiveAssignmentsFor(ctx, student._id, { detailed: true }),
    User.find({ _id: { $in: student.parentUserIds ?? [] } })
      .select('firstName lastName email phone publicId')
      .lean(),
  ]);

  return { ...student, assignments, parents };
}

export const studentTransportHistory = (ctx, id) => assignmentHistoryFor(ctx, id);

/** The children linked to a parent. The basis of the parent dashboard. */
export async function childrenOf(ctx, parentUserId) {
  const parent = await User.findOne({ _id: parentUserId, schoolId: ctx.schoolId })
    .select('childStudentIds')
    .lean();

  if (!parent) throw notFound('Parent');

  const students = await Student.find({
    _id: { $in: parent.childStudentIds ?? [] },
    schoolId: ctx.schoolId,
    isActive: true,
  })
    .populate('classId', 'name level publicId sections')
    .lean();

  return Promise.all(
    students.map(async (student) => ({
      ...student,
      assignments: await effectiveAssignmentsFor(ctx, student._id, { detailed: true }),
    })),
  );
}

/* -------------------------------------------------------------------------- */
/* Writes                                                                     */
/* -------------------------------------------------------------------------- */

/** The class and section must exist in this school and agree with each other. */
async function validateClass(ctx, { classId, sectionId }) {
  if (!classId) return;

  const schoolClass = await SchoolClass.findOne({ _id: classId, schoolId: ctx.schoolId })
    .select('sections name')
    .lean();

  if (!schoolClass) throw notFound('Class');

  if (sectionId) {
    const exists = (schoolClass.sections ?? []).some((s) => String(s._id) === String(sectionId));
    if (!exists) {
      throw new AppError(ERROR_CODES.VALIDATION_ERROR, `That section is not part of class ${schoolClass.name}.`);
    }
  }
}

export async function createStudent(ctx, data, { req } = {}) {
  // `SA-10`. Here rather than on the route, so every path to a new student
  // meets the same limit — including the bulk import `SC-20` will add.
  await assertSeatAvailable(ctx.schoolId, ENTITLEMENT.STUDENTS);
  await validateClass(ctx, data);
  // Parents are linked afterwards, so both sides of the relationship are written together.
  const { parentUserIds, ...safe } = data;

  if (safe.homeAddress !== undefined) {
    safe.homeAddress = await resolveAddress(safe.homeAddress);
  } else {
    /*
     * No address given: take the parent's.
     *
     * A child lives with their parent in all but the exceptional case, and
     * asking a school to type the same address twice for every child is how
     * the field ends up empty for the whole roll. The copy is a copy, not a
     * reference — a child who moves in with a grandparent gets their own
     * address, and nothing then rewrites it when the parent's changes.
     */
    safe.homeAddress = await inheritedParentAddress(ctx, parentUserIds);
  }

  return crud.create(ctx, safe, { req });
}

/** The first linked parent's address, if any of them has one. */
async function inheritedParentAddress(ctx, parentUserIds) {
  if (!parentUserIds?.length) return undefined;

  const parent = await User.findOne({
    _id: { $in: parentUserIds },
    schoolId: ctx.schoolId,
    role: ROLES.PARENT,
    address: { $ne: null },
  })
    .select('+address')
    .lean();

  return parent?.address ?? undefined;
}

/**
 * An address as the form sent it, ready to store.
 *
 * A pin dropped by a person is kept and never recomputed; otherwise the text
 * is geocoded when a key is configured. Either way the address itself is
 * stored — a home with no coordinates is still where the child lives.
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

export async function updateStudent(ctx, id, data, { req } = {}) {
  if (data.classId || data.sectionId) {
    const existing = await studentRepo.findByIdOrFail(ctx, id);
    await validateClass(ctx, {
      classId: data.classId ?? existing.classId,
      sectionId: data.sectionId ?? existing.sectionId,
    });
  }

  const { parentUserIds: _ignored, ...safe } = data;

  if (safe.homeAddress !== undefined) {
    const existing = await Student.findOne({ _id: id, schoolId: ctx.schoolId })
      .select('+homeAddress')
      .lean();

    safe.homeAddress = await resolveAddress(safe.homeAddress, existing?.homeAddress);
  }

  return crud.update(ctx, id, safe, { req });
}

/* -------------------------------------------------------------------------- */
/* Parent links                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Link a parent to a child, writing both sides.
 *
 * `$addToSet` rather than `$push`: linking the same parent twice must be a
 * no-op, not a duplicate that quietly doubles every notification.
 */
export async function linkParent(ctx, { studentId, parentUserId }, { req } = {}) {
  const [student, parent] = await Promise.all([
    Student.findOne({ _id: studentId, schoolId: ctx.schoolId }).select('publicId firstName lastName').lean(),
    User.findOne({ _id: parentUserId, schoolId: ctx.schoolId }).select('role publicId firstName lastName').lean(),
  ]);

  if (!student) throw notFound('Student');
  if (!parent) throw notFound('Parent');

  if (parent.role !== ROLES.PARENT) {
    throw conflict('That account is not a parent account.');
  }

  await inTransaction(async (session) => {
    await User.updateOne(
      { _id: parentUserId },
      { $addToSet: { childStudentIds: student._id } },
      { session },
    );
    await Student.updateOne(
      { _id: student._id },
      { $addToSet: { parentUserIds: parent._id } },
      { session },
    );
  });

  await recordAudit({
    action: AUDIT_ACTION.USER_UPDATED,
    req,
    schoolId: ctx.schoolId,
    target: { type: 'Student', id: student._id, publicId: student.publicId },
    context: { change: 'parent linked', parent: parent.publicId },
  });

  return { studentId: student.publicId, parentId: parent.publicId, linked: true };
}

/**
 * Unlink a parent from a child.
 *
 * This removes someone's ability to see that child's live location, so it is
 * audited as deliberately as the link.
 */
export async function unlinkParent(ctx, { studentId, parentUserId }, { req } = {}) {
  const student = await Student.findOne({ _id: studentId, schoolId: ctx.schoolId })
    .select('publicId')
    .lean();

  if (!student) throw notFound('Student');

  await inTransaction(async (session) => {
    await User.updateOne(
      { _id: parentUserId, schoolId: ctx.schoolId },
      { $pull: { childStudentIds: student._id } },
      { session },
    );
    await Student.updateOne(
      { _id: student._id },
      { $pull: { parentUserIds: parentUserId } },
      { session },
    );
  });

  await recordAudit({
    action: AUDIT_ACTION.USER_UPDATED,
    req,
    schoolId: ctx.schoolId,
    target: { type: 'Student', id: student._id, publicId: student.publicId },
    context: { change: 'parent unlinked', parent: String(parentUserId) },
  });

  return { studentId: student.publicId, linked: false };
}

/* -------------------------------------------------------------------------- */


export default {
  listStudents,
  getStudent,
  studentTransportHistory,
  childrenOf,
  createStudent,
  updateStudent,
  linkParent,
  unlinkParent,
};
