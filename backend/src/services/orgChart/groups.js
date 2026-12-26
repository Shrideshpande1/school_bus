/**
 * The branches that load when someone opens them.
 *
 * A school's shape — its firms, vehicles, classes and routes — is a few hundred
 * rows and belongs in the root tree. Its children do not: a class of thirty and
 * a bus of forty, multiplied across a school, is the whole enrolment, and
 * nobody reads that in one picture.
 *
 * Each loader returns its subtree **already two levels deep** — a child with
 * their parents and their current bus beside them. Expanding a class is one
 * request, not one plus thirty. That is the whole point of grouping the lazy
 * boundary at the group rather than at the record.
 *
 * Every loader resolves its owner through a scoped repository first, so a group
 * named in another tenant answers "not found" rather than "forbidden" — naming
 * a record that exists elsewhere must not be a way to learn that it exists
 * (the same reasoning as `TenantRepository.findByIdOrFail`).
 */
import mongoose from 'mongoose';

import { PERMISSIONS as P } from '../../constants/permissions.js';
import {
  assignmentRepo,
  busRepo,
  classRepo,
  deviceRepo,
  routeRepo,
  stopRepo,
  studentRepo,
  userRepo,
} from '../../repositories/index.js';
import { assignmentInForceAt } from '../../models/TransportAssignment.js';
import { notFound } from '../../errors/AppError.js';
import { assignmentsInForceForStudents } from '../transportAssignmentService.js';
import { ROLES } from '../../constants/roles.js';
import { GROUP, NODE, id, node } from './nodes.js';
import { may } from './permissions.js';

const fullName = (person) => `${person.firstName ?? ''} ${person.lastName ?? ''}`.trim();

/**
 * What a child's transport node says.
 *
 * Built from the assignment in force, not from the student record, which holds
 * no bus at all (ADR-005). A child with no assignment still gets a node, saying
 * so — an absent row is a gap someone has to notice, and a missing node is not
 * noticeable.
 */
function transportNode(student, assignment, { busById, routeById, stopById }) {
  if (!assignment) {
    return node({
      kind: NODE.ASSIGNMENT,
      key: `ASG:${student.publicId}:none`,
      label: 'No bus assigned',
      caption: student.usesTransport === false ? 'Does not use transport' : 'Not yet on a route',
      status: student.usesTransport === false ? null : 'WARNING',
    });
  }

  const bus = busById.get(id(assignment.busId));
  const route = routeById.get(id(assignment.routeId));
  const pickup = stopById.get(id(assignment.pickupStopId));

  return node({
    kind: NODE.ASSIGNMENT,
    key: `ASG:${student.publicId}:${id(assignment._id)}`,
    label: bus ? bus.fleetNumber : 'Assigned bus',
    caption: [route?.name, pickup?.name].filter(Boolean).join(' · ') || null,
    // A temporary assignment is worth seeing: it means the permanent one is
    // suspended behind it, not replaced (ADR-008).
    status: assignment.kind === 'TEMPORARY' ? 'WARNING' : null,
    record: bus ?? {},
  });
}

/**
 * Resolve the labels an assignment points at — in three reads over a set no
 * bigger than the page, rather than one read per child.
 */
async function labelsFor(ctx, assignments) {
  const pick = (field) => [
    ...new Set(assignments.map((a) => id(a[field])).filter(Boolean)),
  ];

  const busIds = pick('busId');
  const routeIds = pick('routeId');
  const stopIds = [...new Set([...pick('pickupStopId'), ...pick('dropStopId')])];

  const [buses, routes, stops] = await Promise.all([
    busIds.length
      ? busRepo.findMany(ctx, { _id: { $in: busIds } }, { select: '_id publicId fleetNumber', limit: busIds.length })
      : [],
    routeIds.length
      ? routeRepo.findMany(ctx, { _id: { $in: routeIds } }, { select: '_id publicId name', limit: routeIds.length })
      : [],
    stopIds.length
      ? stopRepo.findMany(ctx, { _id: { $in: stopIds } }, { select: '_id publicId name sequence', limit: stopIds.length })
      : [],
  ]);

  const index = (rows) => new Map(rows.map((row) => [id(row._id), row]));
  return { busById: index(buses), routeById: index(routes), stopById: index(stops) };
}

/**
 * A page of children, each with their parents and their current bus.
 *
 * The shared half of both student groups. Four reads regardless of how many
 * children come back: the parents of the page, the assignments of the page, and
 * the labels those assignments point at.
 */
async function studentNodes(ctx, students, { classCaption } = {}) {
  if (!students.length) return [];

  const studentIds = students.map((student) => student._id);
  const parentIds = [
    ...new Set(students.flatMap((student) => student.parentUserIds ?? []).map(String)),
  ];

  const [parents, assignments] = await Promise.all([
    may(ctx, P.PARENT_VIEW) && parentIds.length
      ? userRepo.findMany(ctx, { _id: { $in: parentIds }, role: ROLES.PARENT }, {
          /*
           * Name, and how to reach them.
           *
           * This used to be the name alone, on the grounds that a family's
           * contact details belonged to the parents directory. They still do
           * — but "who do I ring about this child" is the question the chart
           * is asked in the moment, and sending somebody to another screen for
           * a phone number they can see the owner of is a worse answer than
           * the permission boundary justifies. It is the same `parent.view`
           * the directory is behind, and it is never drawn on the node itself
           * — only in the card that appears when somebody rests on it.
           */
          select: '_id publicId firstName lastName phone email',
          limit: parentIds.length,
        })
      : [],
    may(ctx, P.ASSIGNMENT_VIEW)
      ? assignmentsInForceForStudents(ctx, studentIds)
      : new Map(),
  ]);

  const parentById = new Map(parents.map((parent) => [id(parent._id), parent]));
  const labels = await labelsFor(ctx, [...assignments.values()]);

  return students.map((student) => {
    const children = [];

    if (may(ctx, P.PARENT_VIEW)) {
      const linked = (student.parentUserIds ?? [])
        .map((parentId) => parentById.get(id(parentId)))
        .filter(Boolean);

      if (linked.length) {
        for (const parent of linked) {
          children.push(
            node({
              kind: NODE.PARENT,
              key: `PARENT:${student.publicId}:${parent.publicId}`,
              label: fullName(parent),
              caption: 'Parent',
              record: parent,
              detail: { phone: parent.phone ?? null, email: parent.email ?? null },
            }),
          );
        }
      } else {
        children.push(
          node({
            kind: NODE.PARENT,
            key: `PARENT:${student.publicId}:none`,
            label: 'No parent linked',
            caption: 'Nobody can be notified about this child',
            status: 'WARNING',
          }),
        );
      }
    }

    if (may(ctx, P.ASSIGNMENT_VIEW)) {
      children.push(transportNode(student, assignments.get(id(student._id)), labels));
    }

    return node({
      kind: NODE.STUDENT,
      key: `STUDENT:${student.publicId}`,
      label: fullName(student),
      caption: classCaption?.(student) ?? student.admissionNumber,
      record: student,
      detail: {
        admissionNumber: student.admissionNumber,
        usesTransport: student.usesTransport !== false,
      },
      children,
    });
  });
}

/* -------------------------------------------------------------------------- */
/* The loaders                                                                */
/* -------------------------------------------------------------------------- */

/*
 * An allowlist, not a convenience. `medicalNotes`, `dateOfBirth`, `photoKey`
 * and `authorizedPickups` are `select: false` on the model as well, but naming
 * the wanted fields means a column added to the schema later does not appear in
 * the chart by accident.
 */
const STUDENT_FIELDS =
  'publicId firstName lastName admissionNumber classId sectionId parentUserIds usesTransport';

/*
 * `_id` is the tiebreak, not decoration: without it two children with the same
 * name straddle a page boundary and one of them appears twice or not at all.
 */
const STUDENT_SORT = { lastName: 1, firstName: 1, _id: 1 };

/** The roll of one class. */
async function classStudents(ctx, classId, { page, limit }) {
  const klass = await classRepo.findByIdOrFail(ctx, classId, {
    select: '_id publicId name sections',
  });

  const { items, total } = await studentRepo.list(ctx, {
    filter: { classId: klass._id, isActive: true },
    query: { page, limit },
    select: STUDENT_FIELDS,
    defaultSort: STUDENT_SORT,
  });

  const sectionName = new Map(
    (klass.sections ?? []).map((section) => [id(section._id), section.name]),
  );

  const children = await studentNodes(ctx, items, {
    classCaption: (student) => {
      const section = sectionName.get(id(student.sectionId));
      return section ? `Section ${section} · ${student.admissionNumber}` : student.admissionNumber;
    },
  });

  return { children, total };
}

/**
 * The roll of one section.
 *
 * A section id is the `_id` of a subdocument embedded in its class, so there
 * is no collection to look it up in — the class that owns it is found by the
 * section, which is also what makes a section from another school answer "not
 * found" rather than quietly returning nobody.
 */
async function sectionStudents(ctx, sectionId, { page, limit }) {
  const klass = await classRepo.findOne(ctx, { 'sections._id': sectionId }, {
    select: '_id publicId name sections',
  });
  if (!klass) throw notFound('Section');

  const section = (klass.sections ?? []).find((s) => id(s._id) === String(sectionId));
  if (!section) throw notFound('Section');

  const { items, total } = await studentRepo.list(ctx, {
    filter: { classId: klass._id, sectionId: section._id, isActive: true },
    query: { page, limit },
    select: STUDENT_FIELDS,
    defaultSort: STUDENT_SORT,
  });

  const children = await studentNodes(ctx, items, {
    classCaption: (student) => `Class ${klass.name} · ${student.admissionNumber}`,
  });

  return { children, total };
}

/** The children of a sectioned class who are in none of its sections. */
async function unsectionedStudents(ctx, classId, { page, limit }) {
  const klass = await classRepo.findByIdOrFail(ctx, classId, { select: '_id publicId name' });

  const { items, total } = await studentRepo.list(ctx, {
    // `null` and "absent" are the same thing here: a child who has never been
    // given a section has no field, and one taken out of a section has null.
    filter: { classId: klass._id, sectionId: null, isActive: true },
    query: { page, limit },
    select: STUDENT_FIELDS,
    defaultSort: STUDENT_SORT,
  });

  const children = await studentNodes(ctx, items, {
    classCaption: (student) => `Class ${klass.name} · ${student.admissionNumber}`,
  });

  return { children, total };
}

/**
 * The children riding one bus.
 *
 * Paged on the children rather than on the assignments: ordering by name needs
 * the student records, and a bus's rider set is bounded by its capacity, so
 * reading the assignments for the vehicle and then the page of children is
 * cheaper than joining in the database.
 */
async function busStudents(ctx, busId, { page, limit }) {
  const bus = await busRepo.findByIdOrFail(ctx, busId, { select: '_id publicId fleetNumber capacity' });

  // Who holds a seat on this vehicle. Bounded by its capacity, not the school.
  const ids = await studentIdsOnBus(ctx, bus._id);
  if (!ids.length) return { children: [], total: 0 };

  const { items, total } = await studentRepo.list(ctx, {
    filter: { _id: { $in: ids }, isActive: true },
    query: { page, limit },
    select: STUDENT_FIELDS,
    defaultSort: STUDENT_SORT,
  });

  const children = await studentNodes(ctx, items);
  return { children, total };
}

/**
 * Which children hold an assignment to this bus right now.
 *
 * Named tenant and bus rather than a scoped aggregate, for the reason given on
 * `ridersPerBus` in `branches.js`: a contractor has no declared path to
 * assignments. They never reach this loader — `BUS_STUDENTS` demands
 * `student.view` — so this stays a count-shaped read behind a permission they
 * do not hold.
 */
async function studentIdsOnBus(ctx, busId) {
  const rows = await assignmentRepo.unscoped.aggregate([
    // Cast: an aggregation does not, and a string never matches an ObjectId.
    {
      $match: {
        schoolId: new mongoose.Types.ObjectId(String(ctx.schoolId)),
        busId,
        ...assignmentInForceAt(),
      },
    },
    { $group: { _id: '$studentId' } },
  ]);

  return rows.map((row) => row._id);
}

/** The stops of one route, in running order. */
async function routeStops(ctx, routeId, { page, limit }) {
  const route = await routeRepo.findByIdOrFail(ctx, routeId, { select: '_id publicId name' });

  const { items, total } = await stopRepo.list(ctx, {
    filter: { routeId: route._id },
    query: { page, limit },
    select: 'publicId name landmark sequence isSchool isActive',
    defaultSort: { sequence: 1 },
  });

  const children = items.map((stop) =>
    node({
      kind: NODE.STOP,
      key: `STOP:${stop.publicId}`,
      label: `${stop.sequence}. ${stop.name}`,
      caption: stop.isSchool ? 'The school' : stop.landmark || null,
      status: stop.isActive === false ? 'INACTIVE' : null,
      record: stop,
    }),
  );

  return { children, total };
}

/** The devices registered against one bus. */
async function busDevices(ctx, busId, { page, limit }) {
  const bus = await busRepo.findByIdOrFail(ctx, busId, { select: '_id publicId fleetNumber' });

  const { items, total } = await deviceRepo.list(ctx, {
    filter: { busId: bus._id },
    query: { page, limit },
    select: 'publicId deviceId label deviceType status lastSeenAt',
    defaultSort: { createdAt: -1 },
  });

  const children = items.map((device) =>
    node({
      kind: NODE.DEVICE,
      key: `DEVICE:${device.publicId}`,
      label: device.label || device.deviceId,
      caption: device.deviceType,
      status: device.status,
      record: device,
    }),
  );

  return { children, total };
}

/**
 * The dispatch table, and the permissions each group needs.
 *
 * The authority on what a group is — the route validator checks the same names
 * against a Zod enum, but this is the list it is checking against.
 */
export const GROUPS = Object.freeze({
  [GROUP.CLASS_STUDENTS]: { requires: [P.CLASS_VIEW, P.STUDENT_VIEW], load: classStudents },
  [GROUP.SECTION_STUDENTS]: { requires: [P.CLASS_VIEW, P.STUDENT_VIEW], load: sectionStudents },
  [GROUP.CLASS_UNSECTIONED_STUDENTS]: {
    requires: [P.CLASS_VIEW, P.STUDENT_VIEW],
    load: unsectionedStudents,
  },
  [GROUP.BUS_STUDENTS]: {
    requires: [P.BUS_VIEW, P.STUDENT_VIEW, P.ASSIGNMENT_VIEW],
    load: busStudents,
  },
  [GROUP.ROUTE_STOPS]: { requires: [P.ROUTE_VIEW, P.STOP_VIEW], load: routeStops },
  [GROUP.BUS_DEVICES]: { requires: [P.BUS_VIEW, P.DEVICE_VIEW], load: busDevices },
});
