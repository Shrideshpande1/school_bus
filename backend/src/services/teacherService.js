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
import { notFound } from '../errors/AppError.js';
import { effectiveAssignmentsFor } from './transportAssignmentService.js';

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

export default { classScopeFor, applyClassScope, myClasses };
