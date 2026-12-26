/**
 * What you can do from each kind of node.
 *
 * A sibling of `nodeStyles.js`, and for the same reason: one table, read by the
 * node's menu and by the drawer host, so the label on a button and the form it
 * opens cannot drift apart.
 *
 * **This is not authorization.** Hiding a control is a usability decision —
 * ADR-009 says so in as many words, and every action here dispatches to a CRUD
 * endpoint that re-checks the same permission string server-side. A tampered
 * copy of this file buys nothing but a dialog that fails on save.
 *
 * It lives in the client, unlike `href`, because the two are different kinds of
 * fact. Where a node leads is a property of the node, and only the server knows
 * that a student group under a bus means something different from one under a
 * class. What a person may do is a property of the person crossed with a
 * resource type, and the client already holds both — it is the same `can()`
 * that gates whole screens in `router/index.jsx` and the tab strip in
 * `PeoplePage`.
 */
import {
  Building2,
  Bus as BusIcon,
  GraduationCap,
  History,
  Layers,
  MapPin,
  Pencil,
  Plus,
  Route as RouteIcon,
  ShieldCheck,
  ShipWheel,
  Smartphone,
  Ticket,
  UserPlus,
  Users,
} from 'lucide-react';

import { PERMISSIONS as P } from '../../constants/permissions.js';

/**
 * Action ids are matched by the drawer host. Keeping them as strings rather
 * than importing the components here keeps this table free of JSX, so it can
 * be read — and tested — without pulling in half the product.
 */
export const ACTION = Object.freeze({
  ADD_CONTRACTOR: 'add-contractor',
  ADD_BUS: 'add-bus',
  ADD_CLASS: 'add-class',
  ADD_ROUTE: 'add-route',
  ADD_STOP: 'add-stop',
  ADD_STUDENT: 'add-student',
  ADD_ADMIN: 'add-admin',
  ADD_TEACHER: 'add-teacher',
  ADD_DRIVER: 'add-driver',
  ADD_CARETAKER: 'add-caretaker',
  ADD_SECTION: 'add-section',
  ASSIGN_CLASS_TEACHER: 'assign-class-teacher',
  EDIT: 'edit',
  ASSIGN_CREW: 'assign-crew',
  ASSIGN_TRANSPORT: 'assign-transport',
  ASSIGN_CLASSES: 'assign-classes',
  LINK_PARENT: 'link-parent',
  MANAGE_DEVICES: 'manage-devices',
  TRANSPORT_HISTORY: 'transport-history',
});

const add = (id, label, icon, permission, when) => ({ id, label, icon, permission, primary: true, when });
const act = (id, label, icon, permission, when) => ({ id, label, icon, permission, when });

/*
 * Some kinds are worn by more than one node. A `TEACHER` is a person in the
 * directory *and* the class teacher named under a section — the same shape and
 * colour, but almost opposite actions. `when` is how one entry in the table
 * tells them apart, read off the key the server built.
 */
const isSectionTeacher = (node) => Boolean(node?.key?.startsWith('SECTIONTEACHER:'));
const isDirectoryTeacher = (node) => Boolean(node?.key?.startsWith('TEACHER:'));

/**
 * Keyed by node kind. A kind absent from here simply has no menu — a parent, a
 * stop and a device are leaves you read rather than things you act on from the
 * tree, and their own screens own their editing.
 */
export const ACTIONS = Object.freeze({
  SCHOOL: [
    add(ACTION.ADD_CONTRACTOR, 'Add a contractor', Building2, P.CONTRACTOR_CREATE),
    add(ACTION.ADD_BUS, 'Add a bus', BusIcon, P.BUS_CREATE),
    add(ACTION.ADD_CLASS, 'Add a class', Layers, P.CLASS_CREATE),
    add(ACTION.ADD_ROUTE, 'Add a route', RouteIcon, P.ROUTE_CREATE),
    act(ACTION.ADD_ADMIN, 'Add an administrator', ShieldCheck, P.USER_CREATE),
  ],

  ADMINISTRATORS: [act(ACTION.ADD_ADMIN, 'Add an administrator', ShieldCheck, P.USER_CREATE)],

  CONTRACTOR: [
    add(ACTION.ADD_BUS, 'Add a bus to this firm', BusIcon, P.BUS_CREATE),
    act(ACTION.ADD_DRIVER, 'Add a driver', ShipWheel, P.DRIVER_CREATE),
    act(ACTION.ADD_CARETAKER, 'Add a caretaker', Users, P.CARETAKER_CREATE),
    act(ACTION.EDIT, 'Edit this contractor', Pencil, P.CONTRACTOR_UPDATE),
  ],

  OWN_FLEET: [add(ACTION.ADD_BUS, 'Add a school-owned bus', BusIcon, P.BUS_CREATE)],

  BUS: [
    act(ACTION.ASSIGN_CREW, 'Set the crew', ShipWheel, P.BUS_UPDATE),
    act(ACTION.MANAGE_DEVICES, 'Devices', Smartphone, P.DEVICE_VIEW),
    act(ACTION.EDIT, 'Edit this bus', Pencil, P.BUS_UPDATE),
  ],

  /*
   * The two unassigned-crew nodes carry the fix for the warning they display.
   * A chart that says "No driver assigned" and offers no way to assign one is
   * the state this screen was in before.
   */
  DRIVER: [act(ACTION.ASSIGN_CREW, 'Change the crew', ShipWheel, P.BUS_UPDATE)],
  CARETAKER: [act(ACTION.ASSIGN_CREW, 'Change the crew', ShipWheel, P.BUS_UPDATE)],

  DEVICE_GROUP: [act(ACTION.MANAGE_DEVICES, 'Manage devices', Smartphone, P.DEVICE_VIEW)],

  CLASSES: [add(ACTION.ADD_CLASS, 'Add a class', Layers, P.CLASS_CREATE)],

  CLASS: [
    add(ACTION.ADD_STUDENT, 'Add a student', UserPlus, P.STUDENT_CREATE),
    act(ACTION.ADD_SECTION, 'Add a section', Layers, P.CLASS_UPDATE),
    act(ACTION.EDIT, 'Edit this class', Pencil, P.CLASS_UPDATE),
  ],

  /*
   * A section is a subdocument of its class, so there is no section record to
   * edit — "edit" here opens the class, which is where sections are named.
   * What a section does own is who takes it and who is in it.
   */
  SECTION: [
    act(ACTION.ASSIGN_CLASS_TEACHER, 'Set the class teacher', GraduationCap, P.TEACHER_UPDATE),
    add(ACTION.ADD_STUDENT, 'Add a student to this section', UserPlus, P.STUDENT_CREATE),
    act(ACTION.EDIT, 'Edit the class', Pencil, P.CLASS_UPDATE),
  ],

  STUDENT_GROUP: [add(ACTION.ADD_STUDENT, 'Add a student', UserPlus, P.STUDENT_CREATE)],

  STUDENT: [
    act(ACTION.ASSIGN_TRANSPORT, 'Put on a bus', Ticket, P.ASSIGNMENT_CREATE),
    act(ACTION.LINK_PARENT, 'Link a parent', UserPlus, P.STUDENT_UPDATE),
    act(ACTION.TRANSPORT_HISTORY, 'Transport history', History, P.ASSIGNMENT_VIEW),
    act(ACTION.EDIT, 'Edit this student', Pencil, P.STUDENT_UPDATE),
  ],

  ASSIGNMENT: [
    act(ACTION.ASSIGN_TRANSPORT, 'Move to another bus', Ticket, P.ASSIGNMENT_CREATE),
    act(ACTION.TRANSPORT_HISTORY, 'Transport history', History, P.ASSIGNMENT_VIEW),
  ],

  TEACHERS: [act(ACTION.ADD_TEACHER, 'Add a teacher', Plus, P.TEACHER_CREATE)],

  /*
   * Two different nodes share this kind: a teacher in the teachers' directory,
   * and the class teacher named under a section — including the "No class
   * teacher" node, which is exactly where somebody wants to appoint one. The
   * drawer resolves which, from the branch the node sits on.
   */
  TEACHER: [
    act(ACTION.ASSIGN_CLASS_TEACHER, 'Set the class teacher', GraduationCap, P.TEACHER_UPDATE, isSectionTeacher),
    act(ACTION.ASSIGN_CLASSES, 'Which classes they take', Layers, P.TEACHER_UPDATE, isDirectoryTeacher),
    act(ACTION.EDIT, 'Edit this teacher', Pencil, P.TEACHER_UPDATE, isDirectoryTeacher),
  ],

  ROUTES: [add(ACTION.ADD_ROUTE, 'Add a route', RouteIcon, P.ROUTE_CREATE)],

  ROUTE: [
    add(ACTION.ADD_STOP, 'Add a stop', MapPin, P.STOP_CREATE),
    act(ACTION.EDIT, 'Edit this route', Pencil, P.ROUTE_UPDATE),
  ],

  STOP: [act(ACTION.EDIT, 'Edit this stop', Pencil, P.STOP_UPDATE)],

  // The parents of the child above it: linking and unlinking are one screen.
  PARENT: [act(ACTION.LINK_PARENT, 'Manage parents', UserPlus, P.STUDENT_UPDATE)],
});

/**
 * What can be added to the school without starting from a node.
 *
 * The chart grows from what exists, which leaves a hole: you cannot give a
 * section a class teacher when the school has no teachers yet, and the node
 * that would offer to create one is the node that does not exist. So the
 * toolbar carries the same list, keyed off the same permissions — make the
 * record here, then attach it from its node.
 */
export const CREATABLE = Object.freeze([
  { id: ACTION.ADD_CONTRACTOR, label: 'Contractor', icon: Building2, permission: P.CONTRACTOR_CREATE },
  { id: ACTION.ADD_BUS, label: 'Bus', icon: BusIcon, permission: P.BUS_CREATE },
  { id: ACTION.ADD_ROUTE, label: 'Route', icon: RouteIcon, permission: P.ROUTE_CREATE },
  { id: ACTION.ADD_CLASS, label: 'Class', icon: Layers, permission: P.CLASS_CREATE },
  { id: ACTION.ADD_STUDENT, label: 'Student', icon: UserPlus, permission: P.STUDENT_CREATE },
  { id: ACTION.ADD_TEACHER, label: 'Teacher', icon: GraduationCap, permission: P.TEACHER_CREATE },
  { id: ACTION.ADD_DRIVER, label: 'Driver', icon: ShipWheel, permission: P.DRIVER_CREATE },
  { id: ACTION.ADD_CARETAKER, label: 'Caretaker', icon: Users, permission: P.CARETAKER_CREATE },
  { id: ACTION.ADD_ADMIN, label: 'Administrator', icon: ShieldCheck, permission: P.USER_CREATE },
]);

/** The ones this person may actually create. */
export const creatableBy = (can) => CREATABLE.filter((entry) => can(entry.permission));

/**
 * The actions this person may take on this node.
 *
 * Synthetic nodes — "No driver assigned", "No parent linked" — carry a warning
 * and no record of their own, and their action still makes sense: it is how the
 * gap gets filled. So they are not filtered out here.
 */
export const actionsFor = (node, can) =>
  (ACTIONS[node?.kind] ?? []).filter((a) => can(a.permission) && (!a.when || a.when(node)));

export default ACTIONS;
