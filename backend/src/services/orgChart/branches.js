/**
 * Everything that hangs below a school.
 *
 * One builder per branch, each returning `null` when the caller may not see it,
 * so the root is assembled by dropping the nulls. Gating here rather than
 * filtering afterwards is what keeps a pruned branch free: it is never queried.
 *
 * The unbounded reads are capped. A school with four thousand students does not
 * get four thousand rows in the root tree — the children of a class, of a bus
 * and of a route all load on demand (see `groups.js`), so what is read here
 * grows with the number of classes and vehicles, not with enrolment.
 */
import mongoose from 'mongoose';

import { PERMISSIONS as P } from '../../constants/permissions.js';
import { BUS_OWNERSHIP, CREW_MODE } from '../../constants/domain.js';
import { ROLES } from '../../constants/roles.js';
import {
  assignmentRepo,
  busRepo,
  caretakerRepo,
  classRepo,
  contractorRepo,
  deviceRepo,
  driverRepo,
  routeRepo,
  stopRepo,
  studentRepo,
  teacherRepo,
  userRepo,
} from '../../repositories/index.js';
import { assignmentInForceAt } from '../../models/TransportAssignment.js';
import { GROUP, NODE, id, node, plural } from './nodes.js';
import { isContractor, may } from './permissions.js';

/**
 * How many rows a single branch may contribute to the root tree.
 *
 * "Bounded by the caller" is an assumption, and these return documents. A
 * school past this many classes or vehicles gets a branch that says it was
 * truncated, rather than a tree that quietly stops being the whole picture.
 */
const BRANCH_LIMIT = 500;

const truncated = (rows) => (rows.length >= BRANCH_LIMIT ? 'TRUNCATED' : null);

const fullName = (person) => `${person.firstName ?? ''} ${person.lastName ?? ''}`.trim();

/** Turn `[{_id, count}]` from a `$group` into a lookup. */
const countsById = (rows) => new Map(rows.map((row) => [id(row._id), row.count]));

/* -------------------------------------------------------------------------- */
/* Administrators                                                             */
/* -------------------------------------------------------------------------- */

/**
 * The people who run the school in the product — as opposed to the staff
 * records in the directories, who run it in the world.
 *
 * Only the two roles that administer a whole school. A driver also has a login,
 * but it belongs under the bus they drive, not here.
 */
export async function administratorsBranch(ctx) {
  if (!may(ctx, P.USER_VIEW) || isContractor(ctx)) return null;

  const admins = await userRepo.findMany(
    ctx,
    { role: { $in: [ROLES.SCHOOL_ADMIN, ROLES.TRANSPORT_MANAGER] } },
    {
      select: 'publicId firstName lastName email role status',
      sort: { lastName: 1, firstName: 1 },
      limit: BRANCH_LIMIT,
    },
  );

  return node({
    kind: NODE.ADMINISTRATORS,
    key: 'ADMINISTRATORS',
    label: 'Administrators',
    caption: plural(admins.length, 'account', 'accounts'),
    count: admins.length,
    status: truncated(admins),
    children: admins.map((admin) =>
      node({
        kind: NODE.ADMIN_USER,
        key: `ADMIN:${admin.publicId}`,
        label: fullName(admin) || admin.email,
        caption: admin.role === ROLES.SCHOOL_ADMIN ? 'School administrator' : 'Transport manager',
        status: admin.status === 'ACTIVE' ? null : admin.status,
        record: admin,
      }),
    ),
  });
}

/* -------------------------------------------------------------------------- */
/* Fleet                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * The contractors, the school's own fleet, and every bus under them.
 *
 * Built together rather than as separate builders because they share the same
 * handful of reads: a bus has to be fetched once and then sorted into the firm
 * that runs it or into the school's own fleet.
 */
export async function fleetBranches(ctx) {
  if (!may(ctx, P.BUS_VIEW)) return [];

  const [contractors, buses, drivers, caretakers, riders, devices, routes] = await Promise.all([
    may(ctx, P.CONTRACTOR_VIEW)
      ? contractorRepo.findMany(ctx, {}, {
          select: '_id publicId name isActive',
          sort: { name: 1 },
          limit: BRANCH_LIMIT,
        })
      : [],

    busRepo.findMany(ctx, {}, {
      select:
        '_id publicId fleetNumber registrationNumber capacity status contractorId ownershipType crewMode defaultDriverId defaultCaretakerId defaultRouteId',
      sort: { fleetNumber: 1 },
      limit: BRANCH_LIMIT,
    }),

    may(ctx, P.DRIVER_VIEW)
      ? driverRepo.findMany(ctx, { isActive: true }, {
          select: '_id publicId firstName lastName phone',
          limit: BRANCH_LIMIT,
        })
      : [],

    may(ctx, P.CARETAKER_VIEW)
      ? caretakerRepo.findMany(ctx, { isActive: true }, {
          select: '_id publicId firstName lastName phone',
          limit: BRANCH_LIMIT,
        })
      : [],

    ridersPerBus(ctx),

    may(ctx, P.DEVICE_VIEW)
      ? deviceRepo.aggregate(ctx, [{ $group: { _id: '$busId', count: { $sum: 1 } } }])
      : [],

    may(ctx, P.ROUTE_VIEW)
      ? routeRepo.findMany(ctx, {}, { select: '_id publicId name', limit: BRANCH_LIMIT })
      : [],
  ]);

  const ridersByBus = countsById(riders);
  const devicesByBus = countsById(devices);
  const byId = (rows) => new Map(rows.map((row) => [id(row._id), row]));
  const driverById = byId(drivers);
  const caretakerById = byId(caretakers);
  const routeById = byId(routes);

  /** Crew whose record names the bus's own default. The usual case. */
  const crewNode = (kind, record) =>
    record
      ? node({
          kind,
          key: `${kind}:${record.publicId}`,
          label: fullName(record),
          caption: kind === NODE.DRIVER ? 'Driver' : 'Caretaker',
          record,
          detail: { phone: record.phone ?? null },
        })
      : node({
          kind,
          key: `${kind}:none:${Math.random().toString(36).slice(2, 8)}`,
          label: kind === NODE.DRIVER ? 'No driver assigned' : 'No caretaker assigned',
          caption: 'Unassigned',
          status: 'WARNING',
        });

  const busNode = (bus) => {
    const count = ridersByBus.get(id(bus._id)) ?? 0;
    const children = [];

    if (may(ctx, P.DRIVER_VIEW)) {
      children.push(crewNode(NODE.DRIVER, driverById.get(id(bus.defaultDriverId))));
    }
    /*
     * A one-person vehicle has no caretaker slot to be empty.
     *
     * The chart's whole purpose is showing the gaps, and before the crew mode
     * existed every minivan carried a permanent amber "No caretaker assigned"
     * that nobody could ever clear. A gap a school cannot close is not a gap;
     * it is noise that teaches people to ignore the colour.
     */
    if (may(ctx, P.CARETAKER_VIEW) && bus.crewMode !== CREW_MODE.DRIVER_ONLY) {
      children.push(crewNode(NODE.CARETAKER, caretakerById.get(id(bus.defaultCaretakerId))));
    }

    if (may(ctx, P.ROUTE_VIEW)) {
      const route = routeById.get(id(bus.defaultRouteId));
      children.push(
        route
          ? node({
              kind: NODE.ROUTE,
              key: `BUSROUTE:${bus.publicId}:${route.publicId}`,
              label: route.name,
              caption: 'Usual route',
              record: route,
            })
          : node({
              kind: NODE.ROUTE,
              key: `BUSROUTE:${bus.publicId}:none`,
              label: 'No route assigned',
              caption: 'Unassigned',
              status: 'WARNING',
            }),
      );
    }

    if (may(ctx, P.DEVICE_VIEW)) {
      const deviceCount = devicesByBus.get(id(bus._id)) ?? 0;
      children.push(
        node({
          kind: NODE.DEVICE_GROUP,
          key: `DEVICES:${bus.publicId}`,
          label: plural(deviceCount, 'device', 'devices'),
          caption: deviceCount ? 'Tracking this bus' : 'Nothing is reporting this bus',
          count: deviceCount,
          status: deviceCount ? null : 'WARNING',
          total: deviceCount,
          hasChildren: deviceCount > 0,
          ref: deviceCount ? { group: GROUP.BUS_DEVICES, id: bus.publicId } : null,
        }),
      );
    }

    /*
     * The children riding this bus. A contractor never reaches this node — they
     * hold neither `student.view` nor `assignment.view` — but the seat count
     * stays on the bus's own caption, because how full a vehicle is is a fact
     * about the vehicle rather than about any child on it.
     */
    if (may(ctx, P.STUDENT_VIEW, P.ASSIGNMENT_VIEW)) {
      children.push(
        node({
          kind: NODE.STUDENT_GROUP,
          key: `STUDENTS:${bus.publicId}`,
          label: plural(count, 'student', 'students'),
          caption: `of ${bus.capacity} seats`,
          count,
          record: { busPublicId: bus.publicId },
          status: count > bus.capacity ? 'OVER_CAPACITY' : null,
          total: count,
          hasChildren: count > 0,
          ref: count ? { group: GROUP.BUS_STUDENTS, id: bus.publicId } : null,
        }),
      );
    }

    return node({
      kind: NODE.BUS,
      key: `BUS:${bus.publicId}`,
      label: bus.fleetNumber,
      caption: `${bus.registrationNumber} · ${count} of ${bus.capacity} seats`,
      count,
      status: bus.status,
      record: bus,
      detail: {
        registration: bus.registrationNumber,
        seats: `${count} of ${bus.capacity}`,
        status: bus.status,
        crew:
          bus.crewMode === CREW_MODE.DRIVER_ONLY ? 'Driver only' : 'Driver and caretaker',
      },
      children,
    });
  };

  const busesFor = (contractorId) =>
    buses.filter((bus) => id(bus.contractorId) === id(contractorId)).map(busNode);

  const branches = contractors.map((contractor) => {
    const children = busesFor(contractor._id);

    return node({
      kind: NODE.CONTRACTOR,
      key: `CONTRACTOR:${contractor.publicId}`,
      label: contractor.name,
      caption: plural(children.length, 'bus'),
      count: children.length,
      status: contractor.isActive ? null : 'INACTIVE',
      record: contractor,
      children,
    });
  });

  // Buses the school runs itself sit beside the contractors, not inside one.
  const schoolOwned = isContractor(ctx)
    ? []
    : buses.filter((bus) => bus.ownershipType === BUS_OWNERSHIP.SCHOOL).map(busNode);

  if (schoolOwned.length) {
    branches.push(
      node({
        kind: NODE.OWN_FLEET,
        key: 'OWN_FLEET',
        label: 'School-owned fleet',
        caption: plural(schoolOwned.length, 'bus'),
        count: schoolOwned.length,
        children: schoolOwned,
      }),
    );
  }

  return branches;
}

/**
 * Children riding each bus, counted from the assignment in force today.
 *
 * Not from `Student`, which does not know which bus a child is on (ADR-005),
 * and not from a trip, which only exists on days the bus ran.
 *
 * This is the one deliberate exception to reading through a scoped repository.
 * A contractor has no declared path to `TransportAssignment` in
 * `CONTRACTOR_REACH`, so a scoped aggregate would answer zero for every bus —
 * and how full their own vehicle is is a legitimate thing for the firm running
 * it to know. So the tenant and the firm's own buses are named here explicitly
 * instead. It yields a count and never a name, which is what makes saying it
 * out loud safe; the `STUDENT_GROUP` node that would name the children is
 * pruned for them a few lines above.
 */
async function ridersPerBus(ctx) {
  const seesAssignments = may(ctx, P.ASSIGNMENT_VIEW);
  if (!seesAssignments && !isContractor(ctx)) return [];

  /*
   * Cast, because an aggregation does not. `ctx.schoolId` is the string the
   * principal carries, and `$match` compares it to an ObjectId field — which
   * silently matches nothing rather than failing. `TenantRepository.scope`
   * casts for the same reason; this read deliberately steps around it, so it
   * has to do the casting itself.
   */
  const match = {
    schoolId: new mongoose.Types.ObjectId(String(ctx.schoolId)),
    ...assignmentInForceAt(),
  };

  if (isContractor(ctx)) {
    const own = await busRepo.findMany(ctx, {}, { select: '_id', limit: BRANCH_LIMIT });
    match.busId = { $in: own.map((bus) => bus._id) };
  }

  return assignmentRepo.unscoped.aggregate([
    { $match: match },
    { $group: { _id: '$busId', count: { $sum: 1 } } },
  ]);
}

/* -------------------------------------------------------------------------- */
/* Academic                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Classes, each with its sections and a lazily-loaded roll.
 *
 * This is the one path to a child. The class teachers' branch below stops at
 * the class deliberately, so a student appears in exactly one place and two
 * copies of the same roll cannot disagree.
 */
export async function classesBranch(ctx) {
  if (!may(ctx, P.CLASS_VIEW) || isContractor(ctx)) return null;

  const seesStudents = may(ctx, P.STUDENT_VIEW);
  const seesTeachers = may(ctx, P.TEACHER_VIEW);

  const [classes, teachers, headcount] = await Promise.all([
    classRepo.findMany(ctx, { isActive: true }, {
      select: '_id publicId name level sections',
      sort: { level: 1, name: 1 },
      limit: BRANCH_LIMIT,
    }),
    seesTeachers
      ? teacherRepo.findMany(ctx, { isActive: true }, {
          select: '_id publicId title firstName lastName assignments',
          limit: BRANCH_LIMIT,
        })
      : [],
    /*
     * Counted per class *and* section, because that is the shape the branch
     * needs: a section node says how many children are in it, and a class with
     * sections keeps a bucket for the ones in none of them.
     */
    seesStudents
      ? studentRepo.aggregate(ctx, [
          { $match: { isActive: true } },
          { $group: { _id: { classId: '$classId', sectionId: '$sectionId' }, count: { $sum: 1 } } },
        ])
      : [],
  ]);

  const perClass = new Map();
  const perSection = new Map();

  for (const row of headcount) {
    const classKey = id(row._id.classId);
    perClass.set(classKey, (perClass.get(classKey) ?? 0) + row.count);

    // `null` is the bucket for a child in no section at all.
    const sectionKey = row._id.sectionId ? id(row._id.sectionId) : `${classKey}:none`;
    perSection.set(sectionKey, (perSection.get(sectionKey) ?? 0) + row.count);
  }

  const teacherName = (teacher) =>
    [teacher.title, teacher.firstName, teacher.lastName].filter(Boolean).join(' ');

  /**
   * Who the class teacher of a section is.
   *
   * Read from the section first, and from the teachers' own assignments when
   * the section has nobody — the link is stored at both ends and, before
   * `assignClassTeacher`, only the teacher's end was ever written. A teacher
   * assigned to the class with no section named is the class teacher of all of
   * it, which is how a school that has not divided the job records it.
   */
  const classTeacherFor = (klass, section) => {
    const named = teachers.find((t) => id(t._id) === id(section.classTeacherId));
    if (named) return named;

    const covers = (a, sectionId) =>
      a.isClassTeacher && id(a.classId) === id(klass._id) && id(a.sectionId) === sectionId;

    return (
      teachers.find((t) => (t.assignments ?? []).some((a) => covers(a, id(section._id)))) ??
      teachers.find((t) => (t.assignments ?? []).some((a) => covers(a, null))) ??
      null
    );
  };

  const rollNode = ({ key, label, caption, count, ref }) =>
    node({
      kind: NODE.STUDENT_GROUP,
      key,
      label,
      caption,
      count,
      total: count,
      hasChildren: count > 0,
      ref: count ? ref : null,
    });

  const children = classes.map((klass) => {
    const size = perClass.get(id(klass._id)) ?? 0;
    const sections = klass.sections ?? [];
    const branch = [];

    for (const section of sections) {
      const teacher = seesTeachers ? classTeacherFor(klass, section) : null;
      const inSection = perSection.get(id(section._id)) ?? 0;
      const sectionChildren = [];

      /*
       * The class teacher, named, or the gap where one should be. A section
       * with nobody is a thing to fix, so it is a node carrying a warning
       * rather than an absence — the chart cannot prompt for what it does not
       * draw.
       */
      if (seesTeachers) {
        sectionChildren.push(
          teacher
            ? node({
                kind: NODE.TEACHER,
                key: `SECTIONTEACHER:${klass.publicId}:${section._id}`,
                label: teacherName(teacher),
                caption: 'Class teacher',
                record: teacher,
                detail: { email: teacher.email ?? null, phone: teacher.phone ?? null },
              })
            : node({
                kind: NODE.TEACHER,
                key: `SECTIONTEACHER:${klass.publicId}:${section._id}:none`,
                label: 'No class teacher',
                caption: 'Nobody is responsible for this section',
                status: 'WARNING',
              }),
        );
      }

      if (seesStudents) {
        sectionChildren.push(
          rollNode({
            key: `SECTIONSTUDENTS:${klass.publicId}:${section._id}`,
            label: plural(inSection, 'student', 'students'),
            caption: 'In this section',
            count: inSection,
            ref: { group: GROUP.SECTION_STUDENTS, id: String(section._id) },
          }),
        );
      }

      branch.push(
        node({
          kind: NODE.SECTION,
          key: `SECTION:${klass.publicId}:${section._id}`,
          label: `Section ${section.name}`,
          caption: teacher ? teacherName(teacher) : plural(inSection, 'student', 'students'),
          count: inSection,
          status: !seesTeachers || teacher ? null : 'WARNING',
          record: klass,
          children: sectionChildren,
        }),
      );
    }

    /*
     * The roll hangs off the sections when there are any, and off the class
     * when there are not — never both. A child drawn in two places is a child
     * with two node ids, which the canvas cannot lay out, and two counts that
     * can disagree.
     */
    if (seesStudents) {
      if (!sections.length) {
        branch.push(
          rollNode({
            key: `CLASSSTUDENTS:${klass.publicId}`,
            label: plural(size, 'student', 'students'),
            caption: 'On the roll',
            count: size,
            ref: { group: GROUP.CLASS_STUDENTS, id: klass.publicId },
          }),
        );
      } else {
        const loose = perSection.get(`${id(klass._id)}:none`) ?? 0;

        // Only when there are any. A bucket that is always drawn and usually
        // empty is noise; one that appears when somebody needs a section is a
        // prompt.
        if (loose) {
          branch.push(
            rollNode({
              key: `CLASSLOOSE:${klass.publicId}`,
              label: plural(loose, 'student', 'students'),
              caption: 'Not in any section',
              count: loose,
              ref: { group: GROUP.CLASS_UNSECTIONED_STUDENTS, id: klass.publicId },
            }),
          );
        }
      }
    }

    return node({
      kind: NODE.CLASS,
      key: `CLASSES:${klass.publicId}`,
      label: `Class ${klass.name}`,
      caption: plural(size, 'student', 'students'),
      count: size,
      record: klass,
      children: branch,
    });
  });

  return node({
    kind: NODE.CLASSES,
    key: 'CLASSES',
    label: 'Classes',
    caption: plural(children.length, 'class', 'classes'),
    count: children.length,
    status: truncated(classes),
    children,
  });
}

/**
 * Class teachers, each with the classes they are responsible for.
 *
 * The class nodes here are leaves. A class's roll hangs under `Classes` above,
 * and giving it a second home would mean two paths to the same child.
 */
export async function teacherBranch(ctx) {
  if (!may(ctx, P.TEACHER_VIEW) || isContractor(ctx)) return null;

  const [teachers, classes, headcount] = await Promise.all([
    teacherRepo.findMany(ctx, { isActive: true }, {
      select: '_id publicId title firstName lastName email phone assignments',
      sort: { lastName: 1, firstName: 1 },
      limit: BRANCH_LIMIT,
    }),
    classRepo.findMany(ctx, {}, { select: '_id publicId name level', limit: BRANCH_LIMIT }),
    may(ctx, P.STUDENT_VIEW)
      ? studentRepo.aggregate(ctx, [
          { $match: { isActive: true } },
          { $group: { _id: '$classId', count: { $sum: 1 } } },
        ])
      : [],
  ]);

  const classById = new Map(classes.map((c) => [id(c._id), c]));
  const sizeByClass = countsById(headcount);

  const children = teachers.map((teacher) => {
    const taught = (teacher.assignments ?? [])
      .map((a) => classById.get(id(a.classId)))
      .filter(Boolean)
      .map((klass) =>
        node({
          kind: NODE.CLASS,
          key: `CLASS:${teacher.publicId}:${klass.publicId}`,
          label: `Class ${klass.name}`,
          count: sizeByClass.get(id(klass._id)) ?? 0,
          caption: plural(sizeByClass.get(id(klass._id)) ?? 0, 'student', 'students'),
          record: klass,
        }),
      );

    return node({
      kind: NODE.TEACHER,
      key: `TEACHER:${teacher.publicId}`,
      label: [teacher.title, teacher.firstName, teacher.lastName].filter(Boolean).join(' '),
      caption: plural(taught.length, 'class'),
      count: taught.length,
      record: teacher,
      detail: { email: teacher.email ?? null, phone: teacher.phone ?? null },
      children: taught,
    });
  });

  return node({
    kind: NODE.TEACHERS,
    key: 'TEACHERS',
    label: 'Class teachers',
    caption: plural(children.length, 'teacher', 'teachers'),
    count: children.length,
    children,
  });
}

/* -------------------------------------------------------------------------- */
/* Routes                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Routes, each with its stops behind a lazy group.
 *
 * A contractor sees this branch too, narrowed to the routes their own buses
 * run — `CONTRACTOR_REACH` declares `Route` and `Stop`, so the repository does
 * that narrowing without anything here asking for it.
 */
export async function routesBranch(ctx) {
  if (!may(ctx, P.ROUTE_VIEW)) return null;

  const seesStops = may(ctx, P.STOP_VIEW);

  const [routes, stopCounts] = await Promise.all([
    routeRepo.findMany(ctx, { isActive: true }, {
      select: '_id publicId name code area',
      sort: { name: 1 },
      limit: BRANCH_LIMIT,
    }),
    seesStops ? stopRepo.aggregate(ctx, [{ $group: { _id: '$routeId', count: { $sum: 1 } } }]) : [],
  ]);

  // A school with no routes yet gets no empty heading.
  if (!routes.length) return null;

  const stopsByRoute = countsById(stopCounts);

  const children = routes.map((route) => {
    const stops = stopsByRoute.get(id(route._id)) ?? 0;

    return node({
      kind: NODE.ROUTE,
      key: `ROUTE:${route.publicId}`,
      label: route.name,
      caption: [route.area, plural(stops, 'stop', 'stops')].filter(Boolean).join(' · '),
      count: stops,
      record: route,
      total: stops,
      hasChildren: stops > 0,
      ref: stops && seesStops ? { group: GROUP.ROUTE_STOPS, id: route.publicId } : null,
    });
  });

  return node({
    kind: NODE.ROUTES,
    key: 'ROUTES',
    label: 'Routes',
    caption: plural(children.length, 'route', 'routes'),
    count: children.length,
    status: truncated(routes),
    children,
  });
}
