/**
 * Finding anything in a school, and the way back to it.
 *
 * The canvas only draws what has been opened, which makes it very good at
 * following a branch and useless at answering "where is Aarav Deshpande?".
 * A client-side filter cannot answer it either: a child lives behind a lazy
 * group, so they are not in the browser until somebody has already found them.
 *
 * So a match comes back with its **path** — every node between the root and
 * the record, in order, with the lazy ones carrying the `ref` needed to fetch
 * them. The client walks that path opening as it goes, which is the same thing
 * a person would do by hand and ends with the record on screen in its context
 * rather than on its own.
 *
 * Keys are built here exactly as `branches.js` and `groups.js` build them. They
 * are a contract between three files now, which is the price of being able to
 * address a node that has not been drawn yet.
 *
 * Searching is permissioned the same way the chart is: a kind the caller cannot
 * read is never queried, so a contractor searching for a child finds nothing
 * rather than finding out that the child exists.
 */
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { ROLES } from '../../constants/roles.js';
import { BUS_OWNERSHIP } from '../../constants/domain.js';
import {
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
import { School } from '../../models/School.js';
import { TenantRepository } from '../../repositories/tenantRepository.js';
import { notFound } from '../../errors/AppError.js';
import { GROUP, NODE } from './nodes.js';
import { isContractor, may } from './permissions.js';

/**
 * How many of each kind are considered before the overall cap.
 *
 * Small, because a search across eleven collections that returned twenty of
 * each would be a list nobody reads. But when a single kind has been chosen the
 * answer *is* the list — "every child in 7-B" is a register, and eight of a
 * class of twenty-seven is a wrong answer rather than a short one. So one kind
 * gets the caller's whole limit.
 */
const PER_KIND = 8;

/** Alphabetical, because these are read as a list and picked from a dropdown. */
const SORTS = Object.freeze({
  Student: { lastName: 1, firstName: 1, _id: 1 },
  Driver: { lastName: 1, firstName: 1, _id: 1 },
  Caretaker: { lastName: 1, firstName: 1, _id: 1 },
  Teacher: { lastName: 1, firstName: 1, _id: 1 },
  User: { lastName: 1, firstName: 1, _id: 1 },
  Bus: { fleetNumber: 1 },
  Contractor: { name: 1 },
  Class: { level: 1, name: 1 },
  Route: { name: 1 },
  Stop: { sequence: 1 },
  Device: { label: 1 },
});

const id = (value) => (value ? String(value) : null);
const fullName = (r) => `${r.firstName ?? ''} ${r.lastName ?? ''}`.trim();

/** A step on the way to a record. `ref` means this one has to be fetched. */
const step = (key, kind, label, ref = null) => ({ key, kind, label, ref });

/**
 * Search one school and return matches with the path to each.
 *
 * @param {object} ctx tenant context, carrying the actor and their permissions
 * @param {{q: string, limit?: number}} params
 */
export async function searchChart(
  ctx,
  { q, limit = 20, kinds = [], classId, sectionId, contractorId, routeId, busId } = {},
) {
  const school = await School.findById(ctx.schoolId).select('_id publicId name').lean();
  if (!school) return { matches: [] };

  const root = step(`SCHOOL:${school.publicId}`, NODE.SCHOOL, school.name);
  const perKind = kinds.length === 1 ? Math.min(limit, 100) : PER_KIND;
  const query = { q, limit: perKind, page: 1 };

  /**
   * Which kinds to look in.
   *
   * An empty list means all of them, so the default costs nothing to express.
   * A chosen one narrows the *query*, not the results — a kind nobody asked
   * for is never read, which is what makes a filtered search cheaper rather
   * than merely shorter.
   */
  const wanted = new Set(kinds);
  const wants = (kind) => wanted.size === 0 || wanted.has(kind);

  /*
   * Narrowing to a class, and optionally one of its sections.
   *
   * Resolved once, here, so a class from another school is "not found" before
   * anything is searched rather than quietly matching nothing.
   */
  let scopedClass = null;
  if (classId) {
    scopedClass = await classRepo.findOne(ctx, TenantRepository.identify(classId), {
      select: '_id publicId name sections',
    });
    if (!scopedClass) throw notFound('Class');

    if (sectionId && !(scopedClass.sections ?? []).some((sec) => id(sec._id) === String(sectionId))) {
      throw notFound('Section');
    }
  }

  /*
   * The other relationships, resolved the same way and for the same reason: a
   * record from another school is "not found" before anything is searched,
   * rather than quietly matching nothing.
   */
  const [scopedFirm, scopedRoute, scopedBus] = await Promise.all([
    contractorId ? mustFind(contractorRepo, ctx, contractorId, 'Contractor') : null,
    routeId ? mustFind(routeRepo, ctx, routeId, 'Route') : null,
    busId ? mustFind(busRepo, ctx, busId, 'Bus') : null,
  ]);

  /*
   * A filter is a question about one kind of thing, so it answers with that
   * kind only. A bus whose name happened to match the term coming back
   * alongside a class's children would read as the filter having been ignored.
   */
  const studentFilter = scopedClass
    ? { classId: scopedClass._id, ...(sectionId ? { sectionId } : {}), isActive: true }
    : {};

  const narrowed = [
    // A class narrows two different questions: who is in it, and who takes it.
    scopedClass && NODE.STUDENT,
    scopedClass && NODE.TEACHER,
    scopedClass && NODE.PARENT,
    scopedFirm && NODE.BUS,
    scopedRoute && NODE.STOP,
    scopedBus && NODE.DEVICE,
  ].filter(Boolean);

  /*
   * Narrowing by a firm is a question about its fleet *and* its people, so it
   * does not collapse to one kind the way the others do.
   */
  const firmKinds = new Set([NODE.BUS, NODE.DRIVER, NODE.CARETAKER]);
  const confined = narrowed.length
    ? new Set(scopedFirm ? [...narrowed, ...firmKinds] : narrowed)
    : null;

  /*
   * Everything at once. Each is gated on the same permission its branch is, so
   * a kind the caller cannot read costs nothing rather than being queried and
   * filtered afterwards.
   */
  const open = (permission, kind) =>
    may(ctx, permission) && wants(kind) && (!confined || confined.has(kind));
  const schoolSide = (permission, kind) => open(permission, kind) && !isContractor(ctx);

  const [contractors, buses, drivers, caretakers, teachers, classes, students, routes, stops, devices, admins, parents] =
    await Promise.all([
      open(P.CONTRACTOR_VIEW, NODE.CONTRACTOR) ? list(contractorRepo, ctx, query, 'publicId name') : [],
      open(P.BUS_VIEW, NODE.BUS)
        ? list(busRepo, ctx, query, 'publicId fleetNumber registrationNumber contractorId ownershipType', byFirm(scopedFirm))
        : [],
      open(P.DRIVER_VIEW, NODE.DRIVER)
        ? list(driverRepo, ctx, query, 'publicId firstName lastName', byFirm(scopedFirm))
        : [],
      open(P.CARETAKER_VIEW, NODE.CARETAKER)
        ? list(caretakerRepo, ctx, query, 'publicId firstName lastName', byFirm(scopedFirm))
        : [],
      schoolSide(P.TEACHER_VIEW, NODE.TEACHER)
        ? list(
            teacherRepo,
            ctx,
            query,
            'publicId title firstName lastName',
            // Teachers of a class are the ones whose assignments name it.
            scopedClass ? { 'assignments.classId': scopedClass._id } : {},
          )
        : [],
      schoolSide(P.CLASS_VIEW, NODE.CLASS) ? list(classRepo, ctx, query, 'publicId name sections') : [],
      schoolSide(P.STUDENT_VIEW, NODE.STUDENT)
        ? list(studentRepo, ctx, query, 'publicId firstName lastName admissionNumber classId sectionId', studentFilter)
        : [],
      open(P.ROUTE_VIEW, NODE.ROUTE) ? list(routeRepo, ctx, query, 'publicId name area') : [],
      open(P.STOP_VIEW, NODE.STOP)
        ? list(stopRepo, ctx, query, 'publicId name sequence routeId', scopedRoute ? { routeId: scopedRoute._id } : {})
        : [],
      open(P.DEVICE_VIEW, NODE.DEVICE)
        ? list(deviceRepo, ctx, query, 'publicId label deviceId busId', scopedBus ? { busId: scopedBus._id } : {})
        : [],
      schoolSide(P.USER_VIEW, NODE.ADMIN_USER) ? adminList(ctx, query) : [],
      schoolSide(P.PARENT_VIEW, NODE.PARENT) ? parentList(ctx, query, scopedClass) : [],
    ]);

  /*
   * The records the paths hang off. Resolved in one read each rather than per
   * match, because a page of eight students is at most two classes and eight
   * separate lookups would be eight round trips for the same two rows.
   */
  const context = await resolveContext(ctx, {
    buses,
    students,
    stops,
    devices,
    drivers,
    caretakers,
    parents,
  });

  const matches = [
    ...contractors.map((c) => contractorMatch(root, c)),
    ...buses.map((b) => busMatch(root, b, context)),
    ...drivers.map((d) => crewMatch(root, d, context, NODE.DRIVER, 'Driver')),
    ...caretakers.map((c) => crewMatch(root, c, context, NODE.CARETAKER, 'Caretaker')),
    ...teachers.map((t) => teacherMatch(root, t)),
    ...classes.map((c) => classMatch(root, c)),
    ...students.map((s) => studentMatch(root, s, context)),
    ...routes.map((r) => routeMatch(root, r)),
    ...stops.map((s) => stopMatch(root, s, context)),
    ...devices.map((d) => deviceMatch(root, d, context)),
    ...admins.map((a) => adminMatch(root, a)),
    ...parents.map((p) => parentMatch(root, p, context)),
  ].filter(Boolean);

  /*
   * Records that are on the chart first. A driver nobody has put on a bus has
   * no node to reveal, and offering those above the ones that can actually be
   * shown would make the search feel broken.
   */
  matches.sort((a, b) => Number(b.reachable) - Number(a.reachable));

  return { matches: matches.slice(0, limit) };
}

const list = (repo, ctx, query, select, filter = {}) =>
  repo
    .list(ctx, { query, select, filter, defaultSort: SORTS[repo.resourceName] })
    .then((r) => r.items);

/** Resolve a filter's record, or say it is not here. */
async function mustFind(repo, ctx, identifier, name) {
  const found = await repo.findById(ctx, identifier, { select: '_id publicId' });
  if (!found) throw notFound(name);
  return found;
}

/** Buses and crew belong to a firm by the same field. */
const byFirm = (firm) => (firm ? { contractorId: firm._id } : {});

/**
 * Parents, who are accounts rather than records of their own.
 *
 * Narrowed by class the long way round — a parent is tied to a class only
 * through their children — which is a second read, and worth it: "the families
 * of 7-B" is a question people ask, and the alternative is reading a register
 * and looking each one up.
 */
const parentList = async (ctx, query, scopedClass) => {
  const filter = { role: ROLES.PARENT };

  if (scopedClass) {
    const inClass = await studentRepo.findMany(
      ctx,
      { classId: scopedClass._id, isActive: true },
      { select: '_id', limit: 500 },
    );
    filter.childStudentIds = { $in: inClass.map((child) => child._id) };
  }

  const { items } = await userRepo.list(ctx, {
    filter,
    query,
    select: 'publicId firstName lastName email phone childStudentIds',
  });

  return items;
};

const adminList = async (ctx, query) => {
  const { items } = await userRepo.list(ctx, {
    filter: { role: { $in: [ROLES.SCHOOL_ADMIN, ROLES.TRANSPORT_MANAGER] } },
    query,
    select: 'publicId firstName lastName email role',
  });
  return items;
};

/* -------------------------------------------------------------------------- */
/* The records a path hangs off                                               */
/* -------------------------------------------------------------------------- */

async function resolveContext(ctx, { buses, students, stops, devices, drivers, caretakers, parents = [] }) {
  const ids = (rows, field) => [...new Set(rows.map((r) => id(r[field])).filter(Boolean))];

  /*
   * A parent hangs under a child, so the path to one runs through the other.
   * Only the first child is needed: somebody looking for a family wants to
   * land in it, and the other children are a hop away once they are there.
   */
  const firstBorn = [
    ...new Set(parents.map((p) => id((p.childStudentIds ?? [])[0])).filter(Boolean)),
  ];

  const theirChildren = firstBorn.length
    ? await studentRepo.findMany(
        ctx,
        { _id: { $in: firstBorn } },
        { select: 'publicId firstName lastName admissionNumber classId sectionId', limit: firstBorn.length },
      )
    : [];

  // Buses named by a device, plus the buses a matched crew member drives.
  const busIds = [...new Set([...ids(buses, '_id'), ...ids(devices, 'busId')])];
  const crewIds = [...ids(drivers, '_id'), ...ids(caretakers, '_id')];
  // The classes of the matched children *and* of the matched parents' children.
  const classIds = [...new Set([...ids(students, 'classId'), ...ids(theirChildren, 'classId')])];
  const routeIds = ids(stops, 'routeId');

  const [classRows, routeRows, crewBuses, deviceBuses] = await Promise.all([
    classIds.length
      ? classRepo.findMany(ctx, { _id: { $in: classIds } }, { select: 'publicId name sections', limit: classIds.length })
      : [],
    routeIds.length
      ? routeRepo.findMany(ctx, { _id: { $in: routeIds } }, { select: 'publicId name', limit: routeIds.length })
      : [],
    crewIds.length
      ? busRepo.findMany(
          ctx,
          { $or: [{ defaultDriverId: { $in: crewIds } }, { defaultCaretakerId: { $in: crewIds } }] },
          { select: 'publicId fleetNumber contractorId ownershipType defaultDriverId defaultCaretakerId', limit: 200 },
        )
      : [],
    busIds.length
      ? busRepo.findMany(ctx, { _id: { $in: busIds } }, { select: 'publicId fleetNumber contractorId ownershipType', limit: busIds.length })
      : [],
  ]);

  const allBuses = [...deviceBuses, ...crewBuses];
  const contractorIds = [...new Set(allBuses.map((b) => id(b.contractorId)).filter(Boolean))];

  const contractors = contractorIds.length
    ? await contractorRepo.findMany(ctx, { _id: { $in: contractorIds } }, { select: 'publicId name', limit: contractorIds.length })
    : [];

  const index = (rows) => new Map(rows.map((r) => [id(r._id), r]));

  return {
    childById: index(theirChildren),
    classById: index(classRows),
    routeById: index(routeRows),
    busById: index(allBuses),
    contractorById: index(contractors),
    /** Which bus a crew member is the default crew of, if any. */
    busForCrew: new Map(
      crewBuses.flatMap((bus) =>
        [id(bus.defaultDriverId), id(bus.defaultCaretakerId)]
          .filter(Boolean)
          .map((person) => [person, bus]),
      ),
    ),
  };
}

/* -------------------------------------------------------------------------- */
/* One path per kind                                                          */
/* -------------------------------------------------------------------------- */

const match = ({ kind, label, caption, path, reachable = true, hint = null }) => ({
  key: path[path.length - 1].key,
  kind,
  label,
  caption,
  /** Every ancestor's label, for the one line under the name in the list. */
  trail: path.slice(0, -1).map((s) => s.label),
  path,
  reachable,
  hint,
});

/** Where a bus hangs: under the firm that runs it, or the school's own fleet. */
function fleetStep(bus, { contractorById }) {
  if (bus.ownershipType === BUS_OWNERSHIP.SCHOOL || !bus.contractorId) {
    return step('OWN_FLEET', NODE.OWN_FLEET, 'School-owned fleet');
  }

  const firm = contractorById.get(id(bus.contractorId));
  return firm
    ? step(`CONTRACTOR:${firm.publicId}`, NODE.CONTRACTOR, firm.name)
    : step('OWN_FLEET', NODE.OWN_FLEET, 'School-owned fleet');
}

const contractorMatch = (root, c) =>
  match({
    kind: NODE.CONTRACTOR,
    label: c.name,
    caption: 'Contractor',
    path: [root, step(`CONTRACTOR:${c.publicId}`, NODE.CONTRACTOR, c.name)],
  });

const busMatch = (root, bus, context) =>
  match({
    kind: NODE.BUS,
    label: bus.fleetNumber,
    caption: bus.registrationNumber,
    path: [root, fleetStep(bus, context), step(`BUS:${bus.publicId}`, NODE.BUS, bus.fleetNumber)],
  });

/**
 * A driver or caretaker, under the bus they usually run.
 *
 * Crew appear on the chart only as a vehicle's default crew, so somebody on the
 * roster who has not been given a bus has no node at all. They are still worth
 * finding — not being on a bus is often exactly what you are looking for — so
 * the match comes back pointing at the school, saying why.
 */
function crewMatch(root, person, context, kind, label) {
  const bus = context.busForCrew.get(id(person._id));

  if (!bus) {
    return match({
      kind,
      label: fullName(person),
      caption: label,
      path: [root],
      reachable: false,
      hint: `Not on the chart: ${fullName(person)} has not been given a bus.`,
    });
  }

  return match({
    kind,
    label: fullName(person),
    caption: `${label} · ${bus.fleetNumber}`,
    path: [
      root,
      fleetStep(bus, context),
      step(`BUS:${bus.publicId}`, NODE.BUS, bus.fleetNumber),
      step(`${kind}:${person.publicId}`, kind, fullName(person)),
    ],
  });
}

const teacherMatch = (root, t) => {
  const name = [t.title, t.firstName, t.lastName].filter(Boolean).join(' ');
  return match({
    kind: NODE.TEACHER,
    label: name,
    caption: 'Class teacher',
    path: [
      root,
      step('TEACHERS', NODE.TEACHERS, 'Class teachers'),
      step(`TEACHER:${t.publicId}`, NODE.TEACHER, name),
    ],
  });
};

const classMatch = (root, c) =>
  match({
    kind: NODE.CLASS,
    label: `Class ${c.name}`,
    caption: `${(c.sections ?? []).length || 'No'} section${(c.sections ?? []).length === 1 ? '' : 's'}`,
    path: [
      root,
      step('CLASSES', NODE.CLASSES, 'Classes'),
      step(`CLASSES:${c.publicId}`, NODE.CLASS, `Class ${c.name}`),
    ],
  });

/**
 * A child, through the section that holds them.
 *
 * Three shapes, because the roll hangs off whichever of a class or its sections
 * actually holds the children: a sectioned class reaches them through the
 * section, a class with no sections through its own roll, and a child a
 * sectioned class has not placed through the bucket kept for exactly that.
 */
function studentMatch(root, student, { classById }) {
  const klass = classById.get(id(student.classId));
  const name = fullName(student);

  if (!klass) {
    return match({
      kind: NODE.STUDENT,
      label: name,
      caption: student.admissionNumber,
      path: [root],
      reachable: false,
      hint: `${name} is not in a class.`,
    });
  }

  const into = [
    root,
    step('CLASSES', NODE.CLASSES, 'Classes'),
    step(`CLASSES:${klass.publicId}`, NODE.CLASS, `Class ${klass.name}`),
  ];

  const sections = klass.sections ?? [];
  const section = sections.find((s) => id(s._id) === id(student.sectionId));

  if (section) {
    into.push(
      step(`SECTION:${klass.publicId}:${section._id}`, NODE.SECTION, `Section ${section.name}`),
      step(
        `SECTIONSTUDENTS:${klass.publicId}:${section._id}`,
        NODE.STUDENT_GROUP,
        'The roll',
        { group: GROUP.SECTION_STUDENTS, id: String(section._id) },
      ),
    );
  } else if (sections.length) {
    into.push(
      step(`CLASSLOOSE:${klass.publicId}`, NODE.STUDENT_GROUP, 'Not in any section', {
        group: GROUP.CLASS_UNSECTIONED_STUDENTS,
        id: klass.publicId,
      }),
    );
  } else {
    into.push(
      step(`CLASSSTUDENTS:${klass.publicId}`, NODE.STUDENT_GROUP, 'The roll', {
        group: GROUP.CLASS_STUDENTS,
        id: klass.publicId,
      }),
    );
  }

  into.push(step(`STUDENT:${student.publicId}`, NODE.STUDENT, name));

  return match({
    kind: NODE.STUDENT,
    label: name,
    caption: student.admissionNumber,
    path: into,
  });
}

const routeMatch = (root, r) =>
  match({
    kind: NODE.ROUTE,
    label: r.name,
    caption: r.area ?? 'Route',
    path: [
      root,
      step('ROUTES', NODE.ROUTES, 'Routes'),
      step(`ROUTE:${r.publicId}`, NODE.ROUTE, r.name),
    ],
  });

/** A stop, through the route that runs it — which is where its branch is. */
function stopMatch(root, stop, { routeById }) {
  const route = routeById.get(id(stop.routeId));
  if (!route) return null;

  return match({
    kind: NODE.STOP,
    label: stop.name,
    caption: `Stop ${stop.sequence} · ${route.name}`,
    path: [
      root,
      step('ROUTES', NODE.ROUTES, 'Routes'),
      // The route node carries the stops' own ref, so opening it fetches them.
      step(`ROUTE:${route.publicId}`, NODE.ROUTE, route.name, {
        group: GROUP.ROUTE_STOPS,
        id: route.publicId,
      }),
      step(`STOP:${stop.publicId}`, NODE.STOP, stop.name),
    ],
  });
}

function deviceMatch(root, device, context) {
  const bus = context.busById.get(id(device.busId));
  if (!bus) return null;

  const label = device.label || device.deviceId;

  return match({
    kind: NODE.DEVICE,
    label,
    caption: `Device · ${bus.fleetNumber}`,
    path: [
      root,
      fleetStep(bus, context),
      step(`BUS:${bus.publicId}`, NODE.BUS, bus.fleetNumber),
      step(`DEVICES:${bus.publicId}`, NODE.DEVICE_GROUP, 'Devices', {
        group: GROUP.BUS_DEVICES,
        id: bus.publicId,
      }),
      step(`DEVICE:${device.publicId}`, NODE.DEVICE, label),
    ],
  });
}

/**
 * A parent, through one of their children.
 *
 * Parents hang under children on the chart, so there is no path to a family
 * that does not run through one — which means a parent whose children have all
 * left, or who was created and never linked, has nowhere to be revealed. That
 * is worth finding too: an account nobody is attached to is usually a mistake,
 * and the row says so rather than doing nothing.
 */
function parentMatch(root, parent, context) {
  const name = fullName(parent) || parent.email;
  const count = (parent.childStudentIds ?? []).length;
  const child = context.childById.get(id((parent.childStudentIds ?? [])[0]));

  if (!child) {
    return match({
      kind: NODE.PARENT,
      label: name,
      caption: parent.email ?? 'Parent',
      path: [root],
      reachable: false,
      hint: `${name} is not linked to any child.`,
    });
  }

  const through = studentMatch(root, child, context);

  // The child could not be placed either — no class, so no branch to hang on.
  if (!through.reachable) {
    return match({
      kind: NODE.PARENT,
      label: name,
      caption: parent.email ?? 'Parent',
      path: [root],
      reachable: false,
      hint: `${fullName(child)} is not in a class, so ${name} has nowhere to appear.`,
    });
  }

  return match({
    kind: NODE.PARENT,
    label: name,
    caption: [parent.phone, count > 1 ? `${count} children` : fullName(child)]
      .filter(Boolean)
      .join(' · '),
    path: [
      ...through.path,
      step(
        `PARENT:${child.publicId}:${parent.publicId}`,
        NODE.PARENT,
        name,
      ),
    ],
  });
}

const adminMatch = (root, a) => {
  const name = fullName(a) || a.email;
  return match({
    kind: NODE.ADMIN_USER,
    label: name,
    caption: a.role === ROLES.SCHOOL_ADMIN ? 'School administrator' : 'Transport manager',
    path: [
      root,
      step('ADMINISTRATORS', NODE.ADMINISTRATORS, 'Administrators'),
      step(`ADMIN:${a.publicId}`, NODE.ADMIN_USER, name),
    ],
  });
};

export default { searchChart };
