import {
  buses as busesApi,
  contractors as contractorsApi,
  caretakers as caretakersApi,
  classes as classesApi,
  drivers as driversApi,
  routes as routesApi,
  students as studentsApi,
  teachers as teachersApi,
} from '../../api/resources.js';
import { PERMISSIONS as P } from '../../constants/permissions.js';
import { ACTION } from './nodeActions.js';

/**
 * What dragging one node onto another means.
 *
 * The canvas draws the relationships between records, so moving a box from one
 * branch to another is the most direct way of saying "this belongs over there"
 * — a bus changing firm, a child changing section, a driver taking a different
 * vehicle. Each of those is a field on a record, and this table is the whole
 * list of the ones a drag is allowed to set.
 *
 * It is a closed list on purpose. Most pairs of nodes have no meaning — a stop
 * dropped on a teacher is not a thing — and the ones that look meaningful but
 * are not are the dangerous ones. Dropping a child on a bus looks like putting
 * them on it, but a transport assignment needs a route and two stops as well,
 * so that pair opens the form rather than guessing at the rest.
 *
 * **Nothing here writes without being confirmed.** A drag is easy to start by
 * accident and these change real records that other screens read, so each rule
 * supplies the sentence the confirmation asks.
 */

/** A node's publicId, from the key the server built. */
const publicIdOf = (node) => {
  const parts = node?.key?.split(':') ?? [];
  const last = parts[parts.length - 1];
  return parts.length > 1 && last !== 'none' ? last : null;
};

/** The class and section a section node stands for. */
const sectionRefOf = (node) => {
  const [, classPublicId, sectionId] = node?.key?.split(':') ?? [];
  return classPublicId && sectionId ? { classPublicId, sectionId } : null;
};

const RULES = [
  /* ------------------------------------------------------------- the fleet */
  {
    from: 'BUS',
    to: ['CONTRACTOR'],
    permission: P.BUS_UPDATE,
    describe: (bus, firm) => `Move ${bus.label} to ${firm.label}?`,
    detail: 'The vehicle keeps its crew, route and riders. Only who runs it changes.',
    async apply(bus, firm) {
      const record = await contractorsApi.get(publicIdOf(firm));
      return busesApi.update(publicIdOf(bus), {
        ownershipType: 'CONTRACTOR',
        contractorId: record._id,
      });
    },
  },
  {
    from: 'BUS',
    to: ['OWN_FLEET'],
    permission: P.BUS_UPDATE,
    describe: (bus) => `Make ${bus.label} a school-owned bus?`,
    detail: 'It stops belonging to a contractor. Its crew, route and riders are unchanged.',
    // A school-owned bus must send null, not an empty string (`Bus.js` refuses
    // a contractor on one).
    apply: (bus) =>
      busesApi.update(publicIdOf(bus), { ownershipType: 'SCHOOL', contractorId: null }),
  },
  {
    from: 'DRIVER',
    to: ['BUS'],
    permission: P.BUS_UPDATE,
    describe: (driver, bus) => `Make ${driver.label} the driver of ${bus.label}?`,
    detail: 'Whoever drives it now is released. Trips already run are unchanged.',
    async apply(driver, bus) {
      const record = await driversApi.get(publicIdOf(driver));
      return busesApi.update(publicIdOf(bus), { defaultDriverId: record._id });
    },
  },
  {
    from: 'CARETAKER',
    to: ['BUS'],
    permission: P.BUS_UPDATE,
    describe: (person, bus) => `Make ${person.label} the caretaker of ${bus.label}?`,
    detail: 'Whoever rides it now is released. Trips already run are unchanged.',
    async apply(person, bus) {
      const record = await caretakersApi.get(publicIdOf(person));
      return busesApi.update(publicIdOf(bus), { defaultCaretakerId: record._id });
    },
  },
  {
    from: 'ROUTE',
    to: ['BUS'],
    permission: P.BUS_UPDATE,
    describe: (route, bus) => `Make ${route.label} the usual route of ${bus.label}?`,
    detail: 'Only the vehicle’s default. Children keep the route their assignment names.',
    async apply(route, bus) {
      const record = await routesApi.get(publicIdOf(route));
      return busesApi.update(publicIdOf(bus), { defaultRouteId: record._id });
    },
  },

  /* ---------------------------------------------------------- the children */
  {
    from: 'STUDENT',
    to: ['SECTION'],
    permission: P.STUDENT_UPDATE,
    describe: (student, section) => `Move ${student.label} to ${section.label}?`,
    detail: 'Their class register changes. Their bus and their parents do not.',
    async apply(student, section) {
      const ref = sectionRefOf(section);
      const klass = await classesApi.get(ref.classPublicId);
      return studentsApi.update(publicIdOf(student), {
        classId: klass._id,
        sectionId: ref.sectionId,
      });
    },
  },
  {
    from: 'STUDENT',
    to: ['CLASS'],
    permission: P.STUDENT_UPDATE,
    describe: (student, klass) => `Move ${student.label} to ${klass.label}?`,
    detail: 'They will not be in any section of it until you place them in one.',
    async apply(student, klass) {
      const record = await classesApi.get(publicIdOf(klass));
      return studentsApi.update(publicIdOf(student), { classId: record._id, sectionId: null });
    },
  },
  {
    from: 'TEACHER',
    to: ['SECTION'],
    permission: P.TEACHER_UPDATE,
    // Only somebody from the directory: the node already under a section is
    // that section's class teacher, and dropping it on itself means nothing.
    when: (teacher) => teacher.key?.startsWith('TEACHER:'),
    describe: (teacher, section) => `Make ${teacher.label} the class teacher of ${section.label}?`,
    detail: 'Whoever holds it now is released.',
    async apply(teacher, section) {
      const ref = sectionRefOf(section);
      const [klass, record] = await Promise.all([
        classesApi.get(ref.classPublicId),
        teachersApi.get(publicIdOf(teacher)),
      ]);
      return classesApi.setClassTeacher(klass._id, {
        sectionId: ref.sectionId,
        teacherId: record._id,
      });
    },
  },

  /* ------------------------------------------- the one that opens a form */
  {
    from: 'STUDENT',
    to: ['BUS'],
    permission: P.ASSIGNMENT_CREATE,
    /*
     * Not a field, so not a confirmation. Putting a child on a bus needs a
     * route and a pickup and a drop-off stop as well, and the server refuses
     * an assignment without them — so the drag opens the form that asks,
     * rather than guessing two of the four answers.
     */
    opens: ACTION.ASSIGN_TRANSPORT,
  },
];

/**
 * The rule for dropping one node on another, if there is one.
 *
 * Permission is checked here as well as on the server, so a drag that could
 * only ever be refused is refused before anything is written — the server
 * re-checks it either way (ADR-009).
 */
export function ruleFor(source, target, can) {
  if (!source || !target || source.key === target.key) return null;

  return (
    RULES.find(
      (rule) =>
        rule.from === source.kind &&
        rule.to.includes(target.kind) &&
        can(rule.permission) &&
        (!rule.when || rule.when(source, target)),
    ) ?? null
  );
}

/** Every kind that can be dropped somewhere, for the hint while dragging. */
export const DRAGGABLE = Object.freeze([...new Set(RULES.map((r) => r.from))]);

export default RULES;
