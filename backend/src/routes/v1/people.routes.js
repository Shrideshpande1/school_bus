/**
 * People routes — students, parents, crew, teachers and classes.
 *
 * The student endpoints are the most access-sensitive in the product. Three
 * things are enforced here rather than left to a handler:
 *
 *   - Sensitive fields (medical notes, date of birth, authorized pickups) are
 *     returned only when explicitly requested, and that read is audited.
 *   - A parent reaching a student goes through `requireOwnChild`.
 *   - `/me/children` exists so a parent never has to name a student id at all.
 */
import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middleware/authenticate.js';
import { resolveTenant, requireTenant } from '../../middleware/resolveTenant.js';
import { authorize, authorizeAny, requireOwnChild } from '../../middleware/authorize.js';
import {
  validate,
  objectId,
  paginationQuery,
  email,
  phone,
  latitude,
  longitude,
} from '../../middleware/validate.js';
import { writeLimiter } from '../../middleware/rateLimit.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { contextFrom, createCrudController } from '../../controllers/crudController.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ok, created, page } from '../../utils/response.js';
import { recordAudit } from '../../services/auditService.js';
import { AUDIT_ACTION, BUS_OWNERSHIP, USER_STATUS } from '../../constants/domain.js';
import { asBoolean, asEnum, asNumber, parseFilters } from '../../utils/pagination.js';
import { ROLES } from '../../constants/roles.js';

import * as studentService from '../../services/studentService.js';
import * as studentImportService from '../../services/studentImportService.js';
import {
  assignClassTeacher,
  classScopeFor,
  myClasses,
  setClassAssignments,
} from '../../services/teacherService.js';
import { createCrudService } from '../../services/crudService.js';
import {
  driverRepo,
  caretakerRepo,
  teacherRepo,
  classRepo,
  studentRepo,
  userRepo,
} from '../../repositories/index.js';
import { idParam } from '../../validators/fleetValidators.js';

const router = Router();
router.use(authenticate, resolveTenant, requireTenant);

/* -------------------------------------------------------------------------- */
/* Students                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * A home: the words, and optionally the pin.
 *
 * Shared by a child's address and a parent's, because they are the same kind
 * of thing and a child's usually *is* their parent's. `location` is sent as
 * plain lat/lng from a map; when it is absent the server geocodes the text if
 * it can, and leaves the point unset if it cannot.
 */
const placeSchema = z.object({
  line1: z.string().trim().max(200).optional(),
  line2: z.string().trim().max(200).optional(),
  area: z.string().trim().max(120).optional(),
  landmark: z.string().trim().max(200).optional(),
  city: z.string().trim().max(80).optional(),
  district: z.string().trim().max(80).optional(),
  state: z.string().trim().max(80).optional(),
  postalCode: z.string().trim().max(16).optional(),
  country: z.string().trim().max(80).optional(),
  location: z.object({ lat: latitude, lng: longitude }).nullable().optional(),
});

const studentCreateSchema = z.object({
  admissionNumber: z.string().trim().min(1).max(40),
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().max(80).optional(),
  classId: objectId,
  sectionId: objectId.nullable().optional(),
  dateOfBirth: z.coerce.date().optional(),
  gender: z.enum(['MALE', 'FEMALE', 'OTHER', 'UNSPECIFIED']).optional(),
  medicalNotes: z.string().max(1000).optional(),
  transportInstructions: z.string().max(500).optional(),
  emergencyContact: z
    .object({
      name: z.string().trim().max(120).optional(),
      relationship: z.string().trim().max(60).optional(),
      phone: z.string().trim().max(20).optional(),
    })
    .optional(),
  usesTransport: z.boolean().default(true),

  /*
   * Where the child is collected from. Left out, a child created with a
   * parent takes that parent's address — see `studentService.createStudent`.
   */
  homeAddress: placeSchema.optional(),
});

const studentUpdateSchema = studentCreateSchema.partial().extend({
  isActive: z.boolean().optional(),
});

const studentListQuery = paginationQuery.extend({
  classId: objectId.optional(),
  sectionId: objectId.optional(),
  usesTransport: z.enum(['true', 'false']).optional(),
  isActive: z.enum(['true', 'false']).optional(),
});

router.get(
  '/students',
  authorize(P.STUDENT_VIEW),
  validate({ query: studentListQuery }),
  asyncHandler(async (req, res) => {
    const { items, total, page: pageNo, limit } = await studentService.listStudents(
      contextFrom(req),
      req.query,
    );
    return page(res, items, { total, page: pageNo, limit });
  }),
);

/**
 * A parent's own children, with today's transport.
 *
 * Declared before `/students/:id` so the literal path wins, and it takes no
 * identifier at all — a parent cannot ask for the wrong child because there is
 * nowhere to name one.
 */
router.get(
  '/me/children',
  authorizeAny(P.CHILD_VIEW, P.STUDENT_VIEW),
  asyncHandler(async (req, res) => ok(res, await studentService.childrenOf(contextFrom(req), req.user.id))),
);

router.get(
  '/students/:id',
  authorizeAny(P.STUDENT_VIEW, P.CHILD_VIEW),
  validate({
    params: idParam,
    query: z.object({ includeSensitive: z.enum(['true', 'false']).optional() }),
  }),
  // Staff pass through on student.view; a parent must own the record.
  requireOwnChild((req) => req.params.id),
  asyncHandler(async (req, res) => {
    const includeSensitive = req.query.includeSensitive === 'true';

    const student = await studentService.getStudent(contextFrom(req), req.params.id, {
      includeSensitive,
    });

    /*
     * docs/SECURITY.md: audit access to sensitive child data. Reading a medical
     * note is something a school should be able to account for afterwards.
     */
    if (includeSensitive) {
      await recordAudit({
        action: AUDIT_ACTION.USER_UPDATED,
        req,
        target: { type: 'Student', id: student._id, publicId: student.publicId },
        context: { change: 'sensitive fields read' },
      });
    }

    return ok(res, student);
  }),
);

router.post(
  '/students',
  writeLimiter,
  authorize(P.STUDENT_CREATE),
  validate({ body: studentCreateSchema }),
  asyncHandler(async (req, res) =>
    created(res, await studentService.createStudent(contextFrom(req), req.body, { req })),
  ),
);

/* Bulk import ------------------------------------------------------------- */

/**
 * `SC-20`. Two endpoints, and the first one writes nothing.
 *
 * The file arrives as text in a JSON body rather than as multipart: a
 * spreadsheet of a thousand children is a tenth of `MAX_REQUEST_BODY`, the
 * browser can read it with `FileReader` without uploading anything, and
 * nothing is ever written to disk — so there is no stored file to leak, no
 * temporary directory to clean up, and no second route that serves a list of
 * children back to whoever holds a link.
 *
 * Both take `student.create`. The preview is the weaker-looking of the two
 * and is not: it answers *which of these admission numbers are already in
 * this school*, which is a read of the roll, and it must cost the same
 * permission as adding to it.
 */
const importSchema = z.object({
  csv: z.string().min(1).max(studentImportService.MAX_CSV_CHARS),
});

router.post(
  '/students/import/preview',
  writeLimiter,
  authorize(P.STUDENT_CREATE),
  validate({ body: importSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await studentImportService.preview(contextFrom(req), req.body.csv)),
  ),
);

router.post(
  '/students/import',
  writeLimiter,
  authorize(P.STUDENT_CREATE),
  validate({ body: importSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await studentImportService.commit(contextFrom(req), req.body.csv, { req })),
  ),
);

router.patch(
  '/students/:id',
  writeLimiter,
  authorize(P.STUDENT_UPDATE),
  validate({ params: idParam, body: studentUpdateSchema }),
  asyncHandler(async (req, res) =>
    ok(res, await studentService.updateStudent(contextFrom(req), req.params.id, req.body, { req })),
  ),
);

/* Parent links -------------------------------------------------------------- */

const linkSchema = z.object({ parentUserId: objectId });

router.post(
  '/students/:id/parents',
  writeLimiter,
  authorize(P.STUDENT_UPDATE, P.PARENT_UPDATE),
  validate({ params: idParam, body: linkSchema }),
  asyncHandler(async (req, res) =>
    ok(
      res,
      await studentService.linkParent(
        contextFrom(req),
        { studentId: req.params.id, parentUserId: req.body.parentUserId },
        { req },
      ),
    ),
  ),
);

router.delete(
  '/students/:id/parents/:parentUserId',
  writeLimiter,
  authorize(P.STUDENT_UPDATE, P.PARENT_UPDATE),
  validate({ params: idParam.extend({ parentUserId: objectId }) }),
  asyncHandler(async (req, res) =>
    ok(
      res,
      await studentService.unlinkParent(
        contextFrom(req),
        { studentId: req.params.id, parentUserId: req.params.parentUserId },
        { req },
      ),
    ),
  ),
);

/* -------------------------------------------------------------------------- */
/* Parents                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * The parent directory.
 *
 * Read-only, and deliberately narrow. Parent accounts are created through the
 * auth surface like any other user; what a transport office needs here is the
 * other thing — who is linked to which child, so an unlinked parent (who would
 * silently receive no boarding notification at all) is visible rather than
 * discovered by a complaint.
 *
 * The select list is an allowlist. `passwordHash` and `googleSub` are already
 * `select: false` on the model, but naming the fields means a future column
 * added to the schema does not appear here by accident.
 */
router.get(
  '/parents',
  authorize(P.PARENT_VIEW),
  validate({
    query: paginationQuery.extend({
      status: z.enum(Object.values(USER_STATUS)).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { items, total, page: pageNo, limit } = await userRepo.list(contextFrom(req), {
      // `role` is fixed, never taken from the query — this endpoint lists
      // parents, and a caller must not be able to turn it into a user dump.
      filter: {
        role: ROLES.PARENT,
        ...parseFilters(req.query, { status: asEnum(Object.values(USER_STATUS)) }),
      },
      query: req.query,
      select: 'publicId firstName lastName email phone status childStudentIds lastLoginAt createdAt',
      defaultSort: { lastName: 1, firstName: 1 },
    });

    // Names only — the child list here is for recognition, not a student record.
    const childIds = items.flatMap((parent) => parent.childStudentIds ?? []);
    const children = childIds.length
      ? await studentRepo.findMany(
          contextFrom(req),
          { _id: { $in: childIds } },
          { select: 'publicId firstName lastName', limit: childIds.length },
        )
      : [];

    const byId = new Map(children.map((child) => [String(child._id), child]));

    const withChildren = items.map(({ childStudentIds, ...parent }) => ({
      ...parent,
      children: (childStudentIds ?? []).map((id) => byId.get(String(id))).filter(Boolean),
    }));

    return page(res, withChildren, { total, page: pageNo, limit });
  }),
);

/* -------------------------------------------------------------------------- */
/* A teacher's own classes                                                    */
/* -------------------------------------------------------------------------- */

/**
 * The classes this teacher is responsible for, with each child's transport.
 *
 * Takes no identifier, exactly like `/me/children` — a teacher cannot ask for
 * another teacher's class because there is nowhere to name one. A class is not
 * a travel unit, so the children in one are spread across several buses, and
 * this is the only place a class teacher can see that.
 */
router.get(
  '/me/classes',
  authorize(P.CLASS_VIEW),
  asyncHandler(async (req, res) => ok(res, await myClasses(contextFrom(req), req.user))),
);

/* -------------------------------------------------------------------------- */
/* Crew, teachers and classes                                                 */
/* -------------------------------------------------------------------------- */

const staffSchema = z.object({
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().max(80).optional(),
  phone: phone.optional(),
  alternatePhone: phone.optional(),
  contractorId: objectId.nullable().optional(),
  employmentType: z.enum(['SCHOOL', 'CONTRACTOR']).optional(),
  employeeCode: z.string().trim().max(40).optional(),
  joinedOn: z.coerce.date().optional(),
  emergencyContact: z
    .object({
      name: z.string().trim().max(120).optional(),
      relationship: z.string().trim().max(60).optional(),
      phone: z.string().trim().max(20).optional(),
    })
    .optional(),
  notes: z.string().max(2000).optional(),
});

const driverSchema = staffSchema.extend({
  licenceNumber: z.string().trim().max(40).optional(),
  licenceExpiresOn: z.coerce.date().optional(),
  licenceClasses: z.array(z.string().max(20)).max(10).optional(),
  experienceYears: z.coerce.number().int().min(0).max(60).optional(),
  policeVerifiedOn: z.coerce.date().optional(),
  medicalExpiresOn: z.coerce.date().optional(),
});

const caretakerSchema = staffSchema.extend({
  policeVerifiedOn: z.coerce.date().optional(),
  policeVerificationExpiresOn: z.coerce.date().optional(),
  trainingCompletedOn: z.coerce.date().optional(),
  firstAidExpiresOn: z.coerce.date().optional(),
});

const teacherSchema = z.object({
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().max(80).optional(),
  title: z.string().trim().max(20).optional(),
  email: email.optional(),
  phone: phone.optional(),
  employeeCode: z.string().trim().max(40).optional(),
});

const classSchema = z.object({
  name: z.string().trim().min(1).max(40),
  level: z.coerce.number().int().min(-5).max(15),
  academicYear: z.string().trim().max(20).optional(),
  sections: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(20),
        room: z.string().trim().max(40).optional(),
      }),
    )
    .max(26)
    .optional(),
});

/**
 * Mount a standard CRUD surface for a directory collection.
 *
 * Generated rather than copied four times, so the permission check, the
 * pagination and the audit trail cannot be forgotten on one of them.
 */
function mountDirectory(
  path,
  {
    repo,
    resourceType,
    createSchema,
    updateSchema,
    permissions,
    label,
    listHandler,
    // What the directory's table may narrow itself by. The zod schema refuses
    // anything else outright; `filterSpec` is the second gate, in the shape
    // `parseFilters` wants.
    listQuery = paginationQuery,
    filterSpec,
  },
) {
  const service = createCrudService({
    repo,
    resourceType,
    createdAction: AUDIT_ACTION.USER_CREATED,
    updatedAction: AUDIT_ACTION.USER_UPDATED,
    label,
  });
  const controller = createCrudController(service, { filterSpec });

  // `listHandler` lets a collection narrow its list by relationship — classes
  // do, for a teacher. Everything else takes the generated one.
  router.get(
    path,
    authorize(permissions.view),
    validate({ query: listQuery }),
    listHandler ?? controller.list,
  );
  router.get(`${path}/:id`, authorize(permissions.view), validate({ params: idParam }), controller.get);
  router.post(
    path,
    writeLimiter,
    authorize(permissions.create),
    validate({ body: createSchema }),
    controller.create,
  );
  router.patch(
    `${path}/:id`,
    writeLimiter,
    authorize(permissions.update),
    validate({ params: idParam, body: updateSchema }),
    controller.update,
  );
}

const staffListQuery = paginationQuery.extend({
  isActive: z.enum(['true', 'false']).optional(),
  employmentType: z.enum(Object.values(BUS_OWNERSHIP)).optional(),
});
const staffFilters = { isActive: asBoolean, employmentType: asEnum(Object.values(BUS_OWNERSHIP)) };

const named = (doc) => `${doc?.firstName ?? ''} ${doc?.lastName ?? ''}`.trim();

mountDirectory('/drivers', {
  listQuery: staffListQuery,
  filterSpec: staffFilters,
  repo: driverRepo,
  resourceType: 'Driver',
  createSchema: driverSchema,
  updateSchema: driverSchema.partial().extend({ isActive: z.boolean().optional() }),
  permissions: { view: P.DRIVER_VIEW, create: P.DRIVER_CREATE, update: P.DRIVER_UPDATE },
  label: named,
});

mountDirectory('/caretakers', {
  listQuery: staffListQuery,
  filterSpec: staffFilters,
  repo: caretakerRepo,
  resourceType: 'Caretaker',
  createSchema: caretakerSchema,
  updateSchema: caretakerSchema.partial().extend({ isActive: z.boolean().optional() }),
  permissions: { view: P.CARETAKER_VIEW, create: P.CARETAKER_CREATE, update: P.CARETAKER_UPDATE },
  label: named,
});

/**
 * Which classes a teacher is responsible for.
 *
 * Kept off the teacher record's own PATCH, the way a student's bus is kept off
 * the student's: this is a relationship between two directories, it is edited
 * from its own screen, and it carries its own audit entry. It is also the
 * switch that decides whether a teacher sees anything at all, which is not a
 * thing to change by accident while correcting a phone number.
 */
const teacherAssignmentsSchema = z.object({
  assignments: z
    .array(
      z.object({
        classId: objectId,
        sectionId: objectId.nullable().optional(),
        isClassTeacher: z.boolean().optional(),
      }),
    )
    .max(40),
});

/**
 * The class teacher of one section.
 *
 * Its own route rather than part of the class PATCH, for the reason the
 * teacher's own assignments are separate too: this is a relationship between
 * two directories, it is written at both ends in one transaction, and it
 * carries its own audit entry. Editing it from the organisation chart should
 * not mean sending back the whole class — including the other sections — and
 * risking a stale copy of them overwriting somebody else's edit.
 *
 * A null `teacherId` clears the post.
 */
const classTeacherSchema = z.object({
  sectionId: objectId,
  teacherId: objectId.nullable(),
});

router.put(
  '/classes/:id/class-teacher',
  writeLimiter,
  authorize(P.CLASS_UPDATE, P.TEACHER_UPDATE),
  validate({ params: idParam, body: classTeacherSchema }),
  asyncHandler(async (req, res) =>
    ok(
      res,
      await assignClassTeacher(
        contextFrom(req),
        { classId: req.params.id, sectionId: req.body.sectionId, teacherId: req.body.teacherId },
        { req },
      ),
    ),
  ),
);

router.put(
  '/teachers/:id/assignments',
  writeLimiter,
  authorize(P.TEACHER_UPDATE),
  validate({ params: idParam, body: teacherAssignmentsSchema }),
  asyncHandler(async (req, res) =>
    ok(
      res,
      await setClassAssignments(contextFrom(req), req.params.id, req.body.assignments, { req }),
    ),
  ),
);

mountDirectory('/teachers', {
  // No `employmentType`: a teacher is never a contractor's employee.
  listQuery: paginationQuery.extend({ isActive: z.enum(['true', 'false']).optional() }),
  filterSpec: { isActive: asBoolean },
  repo: teacherRepo,
  resourceType: 'Teacher',
  createSchema: teacherSchema,
  updateSchema: teacherSchema.partial().extend({ isActive: z.boolean().optional() }),
  permissions: { view: P.TEACHER_VIEW, create: P.TEACHER_CREATE, update: P.TEACHER_UPDATE },
  label: named,
});

/**
 * Classes, narrowed to a teacher's own.
 *
 * The scope is on `_id` here rather than `classId`, so this one cannot use the
 * generated list. `classScopeFor` returns null for everyone who is not a
 * teacher, which makes this identical to the generated handler for them.
 */
const listClasses = asyncHandler(async (req, res) => {
  const ctx = contextFrom(req);
  const classIds = await classScopeFor(ctx, ctx.actor);

  const { items, total, page: pageNo, limit } = await classRepo.list(ctx, {
    filter: {
      ...(classIds === null ? {} : { _id: { $in: classIds } }),
      ...parseFilters(req.query, { isActive: asBoolean, level: asNumber }),
    },
    query: req.query,
    defaultSort: { level: 1, name: 1 },
  });

  return page(res, items, { total, page: pageNo, limit });
});

mountDirectory('/classes', {
  listQuery: paginationQuery.extend({
    isActive: z.enum(['true', 'false']).optional(),
    level: z.coerce.number().int().min(-5).max(15).optional(),
  }),
  listHandler: listClasses,
  repo: classRepo,
  resourceType: 'Class',
  createSchema: classSchema,
  updateSchema: classSchema.partial().extend({ isActive: z.boolean().optional() }),
  permissions: { view: P.CLASS_VIEW, create: P.CLASS_CREATE, update: P.CLASS_UPDATE },
  label: (doc) => doc?.name,
});

export default router;
