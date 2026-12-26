/**
 * Teachers, and the classes they are responsible for.
 *
 * `docs/RBAC.md` says a teacher is scoped to "own classes", and the data model
 * has always supported it — `Teacher.assignments[].classId`,
 * `SchoolClass.classTeacherId`, and an index on `{schoolId, 'assignments.classId'}`.
 * Nothing read any of it, so a teacher holding `student.view` could read every
 * student in the school. This is the missing third layer: permission, then
 * tenant, then relationship (docs/RBAC.md).
 *
 * The narrowing signal is a **relationship on the principal**, never the role
 * name — same as `contractorScope` keying off `req.user.contractorId`. A
 * principal whose `staffId` resolves to a Teacher record is class-scoped; one
 * whose does not is unaffected. That keeps `if (role === 'TEACHER')` out of the
 * call sites, which `CLAUDE.md` forbids and which would be wrong anyway the
 * first time somebody is both a teacher and a transport manager.
 */
import { Teacher } from '../models/Teacher.js';
import { SchoolClass } from '../models/SchoolClass.js';
import { Student } from '../models/Student.js';
import { notFound, validationError } from '../errors/AppError.js';
import { recordAudit } from './auditService.js';
import { AUDIT_ACTION } from '../constants/domain.js';
import { effectiveAssignmentsFor } from './transportAssignmentService.js';
import { inTransaction } from '../utils/transaction.js';

/**
 * The class ids a principal is restricted to, or `null` for no restriction.
 *
 * `null` and `[]` mean opposite things and the distinction matters: `null` is
 * "this person is not class-scoped, show them everything their tenant allows",
 * `[]` is "this person is a teacher with no classes assigned, show them
 * nothing". Collapsing the two would quietly hand a new teacher the whole
 * school on their first day.
 *
 * @returns {Promise<string[]|null>}
 */
export async function classScopeFor(ctx, principal) {
  if (!principal?.staffId) return null;

  const teacher = await Teacher.findOne({ _id: principal.staffId, schoolId: ctx.schoolId })
    .select('assignments')
    .lean();

  // A driver or caretaker also carries a staffId; only a Teacher record scopes.
  if (!teacher) return null;

  return (teacher.assignments ?? []).map((a) => String(a.classId));
}

/**
 * Fold a class scope into a query filter.
 *
 * Merges with any `classId` the caller already asked for, so a teacher
 * filtering to one of their own classes still works and a teacher asking for
 * somebody else's gets nothing rather than an error — the same reasoning as
 * `findByIdOrFail` saying "not found" rather than "forbidden".
 */
export function applyClassScope(filter, classIds) {
  if (classIds === null) return filter;
  if (classIds.length === 0) return { ...filter, classId: { $in: [] } };

  if (filter.classId) {
    const asked = String(filter.classId);
    return { ...filter, classId: { $in: classIds.includes(asked) ? [asked] : [] } };
  }

  return { ...filter, classId: { $in: classIds } };
}

/**
 * A teacher's own classes, with today's transport picture for each child.
 *
 * This is what the teacher home screen reads. It takes no identifier — like
 * `GET /me/children` for a parent, a teacher cannot ask for somebody else's
 * class because there is nowhere to name one.
 */
export async function myClasses(ctx, principal) {
  const classIds = await classScopeFor(ctx, principal);

  if (classIds === null) throw notFound('Teacher record');
  if (classIds.length === 0) return { classes: [] };

  const [classes, students] = await Promise.all([
    SchoolClass.find({ _id: { $in: classIds }, schoolId: ctx.schoolId })
      .select('publicId name level academicYear sections')
      .sort({ level: 1, name: 1 })
      .lean(),
    Student.find({ classId: { $in: classIds }, schoolId: ctx.schoolId, isActive: { $ne: false } })
      .select('publicId firstName lastName admissionNumber classId sectionId usesTransport')
      .sort({ lastName: 1, firstName: 1 })
      .lean(),
  ]);

  /*
   * Transport is resolved per student rather than per class because a class is
   * not a travel unit — children in one class are spread across several buses,
   * which is exactly the thing a class teacher cannot see anywhere else.
   */
  const transport = await Promise.all(
    students.map((student) =>
      student.usesTransport
        ? effectiveAssignmentsFor(ctx, student._id, { detailed: true }).catch(() => [])
        : Promise.resolve([]),
    ),
  );

  const byClass = new Map(classes.map((c) => [String(c._id), { ...c, students: [] }]));

  students.forEach((student, index) => {
    byClass.get(String(student.classId))?.students.push({
      ...student,
      assignments: transport[index],
    });
  });

  return { classes: [...byClass.values()] };
}

/* -------------------------------------------------------------------------- */
/* Who teaches what                                                           */
/* -------------------------------------------------------------------------- */

/**
 * Set the classes and sections a teacher is responsible for.
 *
 * This is what `classScopeFor` reads, which makes it the switch that decides
 * whether a teacher sees a class list or an empty screen. Until now only the
 * seeder wrote it, so a teacher created through the UI could never be given
 * one — the record existed and scoped them to nothing.
 *
 * Replaces the whole set rather than patching one entry. Responsibility for a
 * class is a short list that an administrator reads off a screen and corrects
 * as a whole; merging deltas would make "remove the last one" unexpressible.
 *
 * Every class id is re-read inside the tenant before it is stored. The ids
 * arrive from the client, so naming another school's class must read as "not
 * found" rather than silently binding a teacher across the boundary.
 *
 * @param {Array<{classId: string, sectionId?: string|null, isClassTeacher?: boolean}>} assignments
 */
export async function setClassAssignments(ctx, teacherId, assignments, { req } = {}) {
  const teacher = await Teacher.findOne({ _id: teacherId, schoolId: ctx.schoolId });
  if (!teacher) throw notFound('Teacher');

  const wanted = assignments ?? [];
  const classIds = [...new Set(wanted.map((a) => String(a.classId)))];

  const classes = await SchoolClass.find({ _id: { $in: classIds }, schoolId: ctx.schoolId })
    .select('_id name sections')
    .lean();

  if (classes.length !== classIds.length) throw notFound('Class');

  const byId = new Map(classes.map((c) => [String(c._id), c]));

  /*
   * A section is embedded in its class, so a section id is only meaningful
   * against the class it was sent with. Checking the pair stops a section of
   * 5-A being recorded against class 8.
   */
  const next = wanted.map((a) => {
    const cls = byId.get(String(a.classId));
    const sectionId = a.sectionId ?? null;

    if (sectionId && !(cls.sections ?? []).some((sec) => String(sec._id) === String(sectionId))) {
      throw validationError(
        { sectionId: `That section does not belong to class ${cls.name}.` },
        'That section does not belong to the class it was sent with.',
      );
    }

    return { classId: cls._id, sectionId, isClassTeacher: Boolean(a.isClassTeacher) };
  });

  // One row per class/section pair: the same class twice is a UI slip, not an
  // instruction to store it twice.
  const seen = new Set();
  for (const entry of next) {
    const key = `${entry.classId}:${entry.sectionId ?? ''}`;
    if (seen.has(key)) {
      throw validationError(
        { assignments: 'The same class and section is listed twice.' },
        'The same class and section is listed twice.',
      );
    }
    seen.add(key);
  }

  const before = (teacher.assignments ?? []).map((a) => ({
    classId: String(a.classId),
    sectionId: a.sectionId ? String(a.sectionId) : null,
    isClassTeacher: Boolean(a.isClassTeacher),
  }));

  teacher.assignments = next;

  /*
   * Keep the section's own copy of the link in step.
   *
   * `SchoolClass.sections[].classTeacherId` is what a section carries and what
   * the organisation chart reads. Writing only `Teacher.assignments` here is
   * what left every section in a seeded school reading "No class teacher"
   * while three teachers held the post — the same one-way link B-06 was about.
   *
   * Sections this teacher now owns are claimed; sections they used to own and
   * no longer do are released. Sections held by somebody else are not touched,
   * because this call is about one teacher.
   */
  const claimed = next.filter((a) => a.sectionId && a.isClassTeacher);
  const released = before
    .filter((a) => a.sectionId && a.isClassTeacher)
    .filter((a) => !claimed.some((c) => String(c.sectionId) === a.sectionId));

  await inTransaction(async (session) => {
    await teacher.save({ session });

    for (const entry of claimed) {
      await SchoolClass.updateOne(
        { _id: entry.classId, schoolId: ctx.schoolId, 'sections._id': entry.sectionId },
        { $set: { 'sections.$.classTeacherId': teacher._id } },
        { session },
      );
    }

    for (const entry of released) {
      await SchoolClass.updateOne(
        {
          _id: entry.classId,
          schoolId: ctx.schoolId,
          'sections._id': entry.sectionId,
          // Only if this teacher still holds it: somebody else may have been
          // given the section in between, and this must not take it from them.
          'sections.classTeacherId': teacher._id,
        },
        { $set: { 'sections.$.classTeacherId': null } },
        { session },
      );
    }
  });

  await recordAudit({
    action: AUDIT_ACTION.USER_UPDATED,
    req,
    target: {
      type: 'Teacher',
      id: teacher._id,
      label: [teacher.firstName, teacher.lastName].filter(Boolean).join(' '),
    },
    changes: {
      assignments: {
        from: before,
        to: next.map((a) => ({
          classId: String(a.classId),
          sectionId: a.sectionId ? String(a.sectionId) : null,
          isClassTeacher: a.isClassTeacher,
        })),
      },
    },
  });

  return Teacher.findById(teacher._id).lean();
}

/**
 * Who the class teacher of a section is, and making it so.
 *
 * The link lives in two places, and until now only one of them was ever
 * written. `Teacher.assignments[]` carries `{classId, sectionId, isClassTeacher}`
 * and `setClassAssignments` maintains it; `SchoolClass.sections[].classTeacherId`
 * is what the section itself carries, and nothing wrote it at all — the seed
 * aimed at a `classTeacherId` on the class root, which is not a field on the
 * schema, so Mongoose dropped it silently. The result was a chart that said
 * "No class teacher" under every section of a school whose teachers were all
 * assigned.
 *
 * Which is `studentService.linkParent`'s lesson again, and B-06's: a
 * relationship stored at both ends is written at both ends, in one
 * transaction, or it is not written at all.
 *
 * Assigning also releases the previous holder, because a section has one class
 * teacher. Leaving the old one's `isClassTeacher` set would quietly give two
 * people the same job and leave the chart to pick whichever it read first.
 */
export async function assignClassTeacher(ctx, { classId, sectionId, teacherId }, { req } = {}) {
  const klass = await SchoolClass.findOne({ _id: classId, schoolId: ctx.schoolId })
    .select('_id name sections')
    .lean();
  if (!klass) throw notFound('Class');

  const section = (klass.sections ?? []).find((s) => String(s._id) === String(sectionId));
  if (!section) {
    throw validationError(
      { sectionId: `That section does not belong to class ${klass.name}.` },
      'That section does not belong to the class it was sent with.',
    );
  }

  /*
   * A null teacher clears the post rather than being a missing argument. The
   * chart offers "nobody" as a choice, because taking a class teacher off a
   * section is a thing that happens and the alternative is editing the class.
   */
  const teacher = teacherId
    ? await Teacher.findOne({ _id: teacherId, schoolId: ctx.schoolId }).select('_id firstName lastName publicId').lean()
    : null;

  if (teacherId && !teacher) throw notFound('Teacher');

  const previousId = section.classTeacherId ? String(section.classTeacherId) : null;

  await inTransaction(async (session) => {
    await SchoolClass.updateOne(
      { _id: klass._id, 'sections._id': section._id },
      { $set: { 'sections.$.classTeacherId': teacher?._id ?? null } },
      { session },
    );

    // The previous holder stops being this section's class teacher. Their other
    // assignments are untouched: they may still teach the class.
    if (previousId && previousId !== String(teacher?._id)) {
      await Teacher.updateOne(
        { _id: previousId, schoolId: ctx.schoolId },
        { $pull: { assignments: { classId: klass._id, sectionId: section._id } } },
        { session },
      );
    }

    if (teacher) {
      // Replace rather than add: the same teacher assigned twice to one
      // section is a slip, and `$pull` then `$push` is the only way to say
      // "exactly one of these" in a single array update.
      await Teacher.updateOne(
        { _id: teacher._id },
        { $pull: { assignments: { classId: klass._id, sectionId: section._id } } },
        { session },
      );
      await Teacher.updateOne(
        { _id: teacher._id },
        {
          $push: {
            assignments: { classId: klass._id, sectionId: section._id, isClassTeacher: true },
          },
        },
        { session },
      );
    }
  });

  await recordAudit({
    action: AUDIT_ACTION.USER_UPDATED,
    req,
    schoolId: ctx.schoolId,
    target: { type: 'Class', id: klass._id, label: `Class ${klass.name} · ${section.name}` },
    changes: {
      classTeacherId: { from: previousId, to: teacher?._id ? String(teacher._id) : null },
    },
    context: { change: teacher ? 'class teacher assigned' : 'class teacher cleared' },
  });

  return {
    classId: klass._id,
    sectionId: section._id,
    teacher: teacher ? { publicId: teacher.publicId, firstName: teacher.firstName, lastName: teacher.lastName } : null,
  };
}

export default {
  classScopeFor,
  applyClassScope,
  myClasses,
  setClassAssignments,
  assignClassTeacher,
};
