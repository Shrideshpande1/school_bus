/**
 * The shape of an organisation-chart node, and the table of what kinds exist.
 *
 * Its own module because three things need it and none of them should own it:
 * the root tree builds nodes, the lazy group loaders build nodes, and the UI
 * colours and routes by `kind`.
 */

/**
 * Node kinds. The UI colours and routes by these, so they are part of the
 * contract rather than a label — a renamed kind is a breaking change. Adding
 * one is not.
 */
export const NODE = Object.freeze({
  PLATFORM: 'PLATFORM',
  SCHOOL: 'SCHOOL',
  ADMINISTRATORS: 'ADMINISTRATORS',
  ADMIN_USER: 'ADMIN_USER',
  CONTRACTOR: 'CONTRACTOR',
  /** Buses the school owns outright: a contractor-shaped node with no firm. */
  OWN_FLEET: 'OWN_FLEET',
  BUS: 'BUS',
  DRIVER: 'DRIVER',
  CARETAKER: 'CARETAKER',
  STUDENT_GROUP: 'STUDENT_GROUP',
  STUDENT: 'STUDENT',
  PARENT: 'PARENT',
  ASSIGNMENT: 'ASSIGNMENT',
  TEACHERS: 'TEACHERS',
  TEACHER: 'TEACHER',
  CLASSES: 'CLASSES',
  CLASS: 'CLASS',
  SECTION: 'SECTION',
  ROUTES: 'ROUTES',
  ROUTE: 'ROUTE',
  STOP_GROUP: 'STOP_GROUP',
  STOP: 'STOP',
  DEVICE_GROUP: 'DEVICE_GROUP',
  DEVICE: 'DEVICE',
});

/**
 * The branches that load on demand rather than with the root tree.
 *
 * A group is addressed by `{group, id}` — two fields, not one composite string.
 * The node `key` cannot do this job: it already has four different shapes
 * (`BUS:<publicId>`, the bare `OWN_FLEET`, the three-segment
 * `CLASS:<teacher>:<class>` that lets one class hang under two teachers, and
 * `DRIVER:none:<random>` for crew that do not exist), and it means React
 * identity, not a server address. Two jobs in one string is how they drift.
 *
 * It is also attacker input on the way back in: dispatching on the first token
 * of a client-supplied string is a dispatch on attacker input, where an enum
 * validated before the handler runs is not.
 */
export const GROUP = Object.freeze({
  CLASS_STUDENTS: 'CLASS_STUDENTS',
  /** The roll of one section, once a class has been divided into them. */
  SECTION_STUDENTS: 'SECTION_STUDENTS',
  /**
   * The children of a sectioned class who are in none of its sections.
   *
   * Its own group rather than a flag on `CLASS_STUDENTS`, because a ref is a
   * group and an id and nothing else — and because a bucket nobody can see is
   * how a child goes missing from the chart entirely.
   */
  CLASS_UNSECTIONED_STUDENTS: 'CLASS_UNSECTIONED_STUDENTS',
  BUS_STUDENTS: 'BUS_STUDENTS',
  ROUTE_STOPS: 'ROUTE_STOPS',
  BUS_DEVICES: 'BUS_DEVICES',
});

export const id = (value) => (value ? String(value) : null);

/** "1 bus", "4 buses". Written once because this file says it eleven times. */
export const plural = (count, one, many = `${one}es`) => `${count} ${count === 1 ? one : many}`;

/**
 * Where clicking a node should go.
 *
 * Held here rather than in the UI so that the chart and the router cannot
 * disagree about what a node means. A node with no sensible destination gets
 * null, and the UI renders it as a leaf rather than a link.
 */
const linkFor = (kind, record) => {
  switch (kind) {
    case NODE.SCHOOL:
      return `/platform?school=${record.publicId}`;
    case NODE.CONTRACTOR:
      return `/contractors?focus=${record.publicId}`;
    case NODE.OWN_FLEET:
      return '/buses?ownershipType=SCHOOL';
    case NODE.BUS:
      return `/buses?focus=${record.publicId}`;
    case NODE.DRIVER:
      return `/people?tab=drivers&focus=${record.publicId}`;
    case NODE.CARETAKER:
      return `/people?tab=caretakers&focus=${record.publicId}`;
    case NODE.TEACHER:
      return `/people?tab=teachers&focus=${record.publicId}`;
    case NODE.CLASS:
    case NODE.SECTION:
      return `/people?tab=classes&focus=${record.publicId}`;
    case NODE.STUDENT:
      return `/students?focus=${record.publicId}`;
    case NODE.ROUTE:
      return `/routes?focus=${record.publicId}`;
    case NODE.STUDENT_GROUP:
      return record.busPublicId ? `/students?bus=${record.busPublicId}` : '/students';
    /*
     * An administrator has nowhere to go: there is no users directory screen,
     * accounts are created from a modal inside the people page. A link to a
     * screen that does not exist is worse than no link.
     */
    default:
      return null;
  }
};

/**
 * Build a node. Every node carries every key — `null` where a field does not
 * apply — so a client never has to guess which half of the shape it got.
 *
 * `count` and `total` are different numbers and must not be conflated:
 *
 *   count  the headline badge, whatever this kind decides that is. A
 *          contractor's count is its buses; a bus's count is its *riders*,
 *          which is not its number of children at all.
 *   total  how many children exist behind `ref`. Null on every node that is
 *          not a lazy group.
 */
export const node = ({
  kind,
  key,
  label,
  caption,
  count,
  record = {},
  children = [],
  status,
  actOn,
  ref,
  total,
  hasChildren,
  detail,
}) => ({
  kind,
  key,
  label,
  caption: caption ?? null,
  count: count ?? null,
  status: status ?? null,
  href: linkFor(kind, record),
  /**
   * An action the client performs in place rather than a destination it
   * navigates to. Only the platform tree uses it: a school there is opened by
   * acting inside that tenant, which is a state change the switcher owns, not
   * a URL.
   */
  actOn: actOn ?? null,
  /**
   * A few more fields than the label and caption carry, for the card that
   * appears when somebody rests on a node.
   *
   * Deliberately separate from `label` and `caption`: those are drawn always
   * and have to stay short, and this is drawn only on request. Nothing here is
   * a `select: false` field — the chart has the footprint of the directory it
   * mirrors, and a hover card is not somewhere to put a medical note.
   */
  detail: detail ?? null,
  /** `{group, id}` when this node's children load on demand, else null. */
  ref: ref ?? null,
  total: total ?? null,
  hasChildren: hasChildren ?? children.length > 0,
  /** True when `children` is everything this node has. */
  loaded: ref ? false : true,
  children,
});

export default { NODE, GROUP, node };
