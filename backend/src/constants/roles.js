/**
 * Roles.
 *
 * A role is a named bundle of permissions — nothing more. No code anywhere
 * branches on a role name to decide what a user may do; it asks for a permission.
 * That is what makes the matrix in docs/RBAC.md the single source of truth.
 */
import { PERMISSIONS as P } from './permissions.js';

export const ROLES = Object.freeze({
  SYSTEM_ADMIN: 'SYSTEM_ADMIN',
  SCHOOL_ADMIN: 'SCHOOL_ADMIN',
  TRANSPORT_MANAGER: 'TRANSPORT_MANAGER',
  CONTRACTOR_ADMIN: 'CONTRACTOR_ADMIN',
  DRIVER: 'DRIVER',
  CARETAKER: 'CARETAKER',
  TEACHER: 'TEACHER',
  PARENT: 'PARENT',
});

export const ROLE_VALUES = Object.freeze(Object.values(ROLES));

/**
 * Roles that belong to a school tenant. SYSTEM_ADMIN deliberately does not:
 * it operates across tenants and must name a school explicitly.
 */
export const SCHOOL_SCOPED_ROLES = Object.freeze([
  ROLES.SCHOOL_ADMIN,
  ROLES.TRANSPORT_MANAGER,
  ROLES.CONTRACTOR_ADMIN,
  ROLES.DRIVER,
  ROLES.CARETAKER,
  ROLES.TEACHER,
  ROLES.PARENT,
]);

/** Roles whose access is further narrowed by a relationship, not just a tenant. */
export const RELATIONSHIP_SCOPED_ROLES = Object.freeze([
  ROLES.CONTRACTOR_ADMIN, // only their own contractor's resources
  ROLES.DRIVER, // only their active assignment / trip
  ROLES.CARETAKER, // only their active assignment / trip
  ROLES.TEACHER, // only their own classes
  ROLES.PARENT, // only their own children
]);

/** Roles that use the crew interface, which is designed for one-handed use. */
export const CREW_ROLES = Object.freeze([ROLES.DRIVER, ROLES.CARETAKER]);

const transportOperations = [
  P.BUS_VIEW,
  P.ROUTE_VIEW,
  P.STOP_VIEW,
  P.TRIP_VIEW,
  P.TRIP_CREATE,
  P.TRIP_START,
  P.TRIP_END,
  P.LIVE_LOCATION_VIEW,
  P.TRACKING_INGEST_VIEW,
  P.DEVICE_VIEW,
];

const schoolAdminPermissions = [
  P.SCHOOL_VIEW,
  P.SCHOOL_UPDATE,
  P.USER_VIEW,
  P.USER_CREATE,
  P.USER_UPDATE,
  P.USER_DEACTIVATE,
  P.CONTRACTOR_VIEW,
  P.CONTRACTOR_CREATE,
  P.CONTRACTOR_UPDATE,
  P.BUS_VIEW,
  P.BUS_CREATE,
  P.BUS_UPDATE,
  P.BUS_ASSIGN,
  P.DEVICE_VIEW,
  P.DEVICE_REGISTER,
  P.DEVICE_REVOKE,
  P.DRIVER_VIEW,
  P.DRIVER_CREATE,
  P.DRIVER_UPDATE,
  P.CARETAKER_VIEW,
  P.CARETAKER_CREATE,
  P.CARETAKER_UPDATE,
  P.TEACHER_VIEW,
  P.TEACHER_CREATE,
  P.TEACHER_UPDATE,
  P.CLASS_VIEW,
  P.CLASS_CREATE,
  P.CLASS_UPDATE,
  P.STUDENT_VIEW,
  P.STUDENT_CREATE,
  P.STUDENT_UPDATE,
  P.PARENT_VIEW,
  P.PARENT_CREATE,
  P.PARENT_UPDATE,
  P.ASSIGNMENT_VIEW,
  P.ASSIGNMENT_CREATE,
  P.ASSIGNMENT_UPDATE,
  P.ROUTE_VIEW,
  P.ROUTE_CREATE,
  P.ROUTE_UPDATE,
  P.STOP_VIEW,
  P.STOP_CREATE,
  P.STOP_UPDATE,
  P.TRIP_VIEW,
  P.TRIP_CREATE,
  P.TRIP_START,
  P.TRIP_END,
  P.TRIP_OVERRIDE_RECONCILIATION,
  P.STUDENT_BOARD,
  P.STUDENT_OFFBOARD,
  P.LIVE_LOCATION_VIEW,
  P.TRACKING_INGEST_VIEW,
  P.ROUTE_DEVIATION_VIEW,
  P.ROUTE_DEVIATION_RESOLVE,
  P.INCIDENT_VIEW,
  P.INCIDENT_CREATE,
  P.INCIDENT_UPDATE,
  P.INCIDENT_RESOLVE,
  P.EMERGENCY_VIEW,
  P.EMERGENCY_CREATE,
  P.EMERGENCY_RESOLVE,
  P.NOTIFICATION_VIEW,
  P.ANNOUNCEMENT_VIEW,
  P.ANNOUNCEMENT_CREATE,
  P.ANNOUNCEMENT_UPDATE,
  P.ANNOUNCEMENT_PUBLISH,
  P.TIMETABLE_VIEW,
  P.TIMETABLE_PUBLISH,
  P.EVENT_VIEW,
  P.EVENT_MANAGE,
  P.HOLIDAY_MANAGE,
  P.COMPLAINT_VIEW,
  P.COMPLAINT_RESPOND,
  P.COMPLAINT_MANAGE,
  P.FILE_VIEW,
  P.FILE_UPLOAD,
  P.FILE_MANAGE,
  P.CREW_MESSAGE_VIEW,
  /*
   * `SC-19`. View, never manage: a school sees what it is on, what it is
   * using and what it owes. Selling is the platform's act, and a tenant that
   * could edit its own limits would not have limits.
   */
  P.SUBSCRIPTION_VIEW,
  /*
   * `SA-24`, `SA-25`. The two billing verbs a tenant does hold, and neither
   * of them changes what the school may use: asking to be put on a package
   * raises a question, and declaring a transfer records a claim. The platform
   * answers both. `payment.confirm` is deliberately absent — see
   * `ESCALATING_PERMISSIONS`.
   */
  P.SUBSCRIPTION_REQUEST,
  P.PAYMENT_VIEW,
  P.PAYMENT_DECLARE,
  P.REPORTS_VIEW,
  P.ORG_CHART_VIEW,
  /*
   * `M23`. The office is the audience the assistant was built for, and the
   * one for which it discloses nothing new: every tool behind it wraps a
   * service this role can already call from a screen.
   */
  P.ASSISTANT_USE,
  P.AUDIT_VIEW,
];

/**
 * Role -> permissions. A permission absent from this map cannot be reached by
 * that role, whatever the UI shows.
 */
export const ROLE_PERMISSIONS = Object.freeze({
  // System admin. Cross-tenant, and every action is audited.
  [ROLES.SYSTEM_ADMIN]: Object.freeze([
    ...new Set([
      ...schoolAdminPermissions,
      P.SCHOOL_CREATE,
      P.SCHOOL_SUSPEND,
      P.PLATFORM_ANALYTICS_VIEW,
      P.PLATFORM_BROADCAST,
      P.ERROR_LOGS_VIEW,
      P.SECURITY_LOGS_VIEW,
      P.SYSTEM_SETTINGS_MANAGE,
      P.SUBSCRIPTION_VIEW,
      P.SUBSCRIPTION_MANAGE,
      P.PAYMENT_CONFIRM,
      P.CROSS_TENANT_ACCESS,
    ]),
  ]),

  [ROLES.SCHOOL_ADMIN]: Object.freeze([...new Set(schoolAdminPermissions)]),

  // Operations without school-wide user administration.
  [ROLES.TRANSPORT_MANAGER]: Object.freeze([
    ...new Set([
      P.SCHOOL_VIEW,
      P.CONTRACTOR_VIEW,
      P.BUS_VIEW,
      P.BUS_UPDATE,
      P.BUS_ASSIGN,
      P.DEVICE_VIEW,
      P.DEVICE_REGISTER,
      P.DEVICE_REVOKE,
      P.DRIVER_VIEW,
      P.DRIVER_UPDATE,
      P.CARETAKER_VIEW,
      P.CARETAKER_UPDATE,
      P.CLASS_VIEW,
      P.STUDENT_VIEW,
      P.PARENT_VIEW,
      P.ASSIGNMENT_VIEW,
      P.ASSIGNMENT_CREATE,
      P.ASSIGNMENT_UPDATE,
      P.ROUTE_VIEW,
      P.ROUTE_CREATE,
      P.ROUTE_UPDATE,
      P.STOP_VIEW,
      P.STOP_CREATE,
      P.STOP_UPDATE,
      ...transportOperations,
      P.TRIP_OVERRIDE_RECONCILIATION,
      P.ROUTE_DEVIATION_VIEW,
      P.ROUTE_DEVIATION_RESOLVE,
      P.INCIDENT_VIEW,
      P.INCIDENT_CREATE,
      P.INCIDENT_UPDATE,
      P.INCIDENT_RESOLVE,
      P.EMERGENCY_VIEW,
      P.EMERGENCY_RESOLVE,
      P.NOTIFICATION_VIEW,
      P.ANNOUNCEMENT_VIEW,
      P.ANNOUNCEMENT_CREATE,
      P.ANNOUNCEMENT_UPDATE,
      P.ANNOUNCEMENT_PUBLISH,
      P.TIMETABLE_VIEW,
      P.EVENT_VIEW,
      P.HOLIDAY_MANAGE,
      /*
       * A complaint about rash driving or a missed stop is transport's to
       * answer, so the desk that runs the buses can read and reply. Assigning
       * and closing stay with `COMPLAINT_MANAGE`, which is the school
       * administrator's — the same split as announcements, where this role
       * publishes but does not own the audience rules.
       */
      P.COMPLAINT_VIEW,
      P.COMPLAINT_RESPOND,
      P.FILE_VIEW,
      P.FILE_UPLOAD,
      P.CREW_MESSAGE_VIEW,
      P.REPORTS_VIEW,
      P.ORG_CHART_VIEW,
      P.ASSISTANT_USE,
    ]),
  ]),

  // Scoped to their own contractor by relationship checks, not by role alone.
  [ROLES.CONTRACTOR_ADMIN]: Object.freeze([
    /*
     * `CO-04`. A contractor keeps their own vehicles' papers current. The
     * scope seam narrows which rows they can reach; the permission only says
     * they may reach any.
     */
    P.FILE_VIEW,
    P.FILE_UPLOAD,
    P.CONTRACTOR_VIEW,
    P.BUS_VIEW,
    P.BUS_UPDATE,
    P.DEVICE_VIEW,
    P.DEVICE_REGISTER,
    P.DEVICE_REVOKE,
    P.DRIVER_VIEW,
    P.DRIVER_CREATE,
    P.DRIVER_UPDATE,
    P.CARETAKER_VIEW,
    P.CARETAKER_CREATE,
    P.CARETAKER_UPDATE,
    P.ROUTE_VIEW,
    P.STOP_VIEW,
    P.TRIP_VIEW,
    P.LIVE_LOCATION_VIEW,
    P.INCIDENT_VIEW,
    P.INCIDENT_CREATE,
    P.NOTIFICATION_VIEW,
    P.ANNOUNCEMENT_VIEW,
    P.ANNOUNCEMENT_ACKNOWLEDGE,
    P.EVENT_VIEW,
    P.ORG_CHART_VIEW,
  ]),

  // Operates the vehicle.
  [ROLES.DRIVER]: Object.freeze([
    P.TRIP_VIEW,
    P.TRIP_START,
    P.TRIP_END,
    P.ROUTE_VIEW,
    P.STOP_VIEW,
    P.BUS_VIEW,
    P.CHECKLIST_SUBMIT,
    /*
     * The manifest, but only on a bus that carries nobody else.
     *
     * A driver on a two-crew bus must not be doing manifest work while
     * driving, and that has not changed. What changed is the admission that
     * plenty of school transport is a fifteen-seat van with one person aboard:
     * for those runs the old rule left the manifest owned by nobody, so the
     * children on the smallest vehicles were the ones nothing was recorded
     * about.
     *
     * Holding these four grants nothing on its own, in the same way
     * `crew.message.send` does not. `assertMayWorkManifest` in
     * `services/crewAuthority.js` admits a driver only on a trip whose frozen
     * `crewMode` is `DRIVER_ONLY` and only when they are that trip's driver;
     * on any other trip the service refuses, which is the rule above, enforced
     * where the trip is actually known.
     */
    P.MANIFEST_VIEW,
    P.STUDENT_BOARD,
    P.STUDENT_OFFBOARD,
    P.STUDENT_MARK_ABSENT,
    P.TRACKING_PUBLISH,
    P.LIVE_LOCATION_VIEW,
    P.INCIDENT_CREATE,
    P.ROUTE_DEVIATION_CREATE,
    P.EMERGENCY_CREATE,
    /*
     * `CA-08`. Not "may contact a parent" — may send a message *about this
     * trip*, to an audience the manifest decides. The service refuses any
     * trip they are not the crew of, so holding this grants nothing on its
     * own.
     */
    P.CREW_MESSAGE_SEND,
    P.CREW_MESSAGE_VIEW,
    P.NOTIFICATION_VIEW,
    P.ANNOUNCEMENT_VIEW,
    P.ANNOUNCEMENT_ACKNOWLEDGE,
    P.EVENT_VIEW,
  ]),

  // Owns the student manifest.
  [ROLES.CARETAKER]: Object.freeze([
    P.TRIP_VIEW,
    P.TRIP_START,
    P.TRIP_END,
    P.ROUTE_VIEW,
    P.STOP_VIEW,
    P.BUS_VIEW,
    P.MANIFEST_VIEW,
    P.STUDENT_BOARD,
    P.STUDENT_OFFBOARD,
    P.STUDENT_MARK_ABSENT,
    P.TRACKING_PUBLISH,
    P.LIVE_LOCATION_VIEW,
    P.INCIDENT_CREATE,
    P.ROUTE_DEVIATION_CREATE,
    P.EMERGENCY_CREATE,
    /*
     * `CA-08`. Not "may contact a parent" — may send a message *about this
     * trip*, to an audience the manifest decides. The service refuses any
     * trip they are not the crew of, so holding this grants nothing on its
     * own.
     */
    P.CREW_MESSAGE_SEND,
    P.CREW_MESSAGE_VIEW,
    P.NOTIFICATION_VIEW,
    P.ANNOUNCEMENT_VIEW,
    P.ANNOUNCEMENT_ACKNOWLEDGE,
    P.EVENT_VIEW,
  ]),

  // Their own classes only.
  [ROLES.TEACHER]: Object.freeze([
    P.TIMETABLE_VIEW,
    P.TIMETABLE_PUBLISH,
    /*
     * `TE-07`. A teacher answers what was addressed to them and sees nothing
     * else — the narrowing is by recipient inside the service, the same shape
     * as `classScopeFor`. No `COMPLAINT_MANAGE`: assigning and closing belong
     * to the office that owns the queue.
     */
    P.COMPLAINT_VIEW,
    P.COMPLAINT_RESPOND,
    P.FILE_VIEW,
    P.CLASS_VIEW,
    P.STUDENT_VIEW,
    P.MANIFEST_VIEW,
    P.NOTIFICATION_VIEW,
    P.ANNOUNCEMENT_VIEW,
    P.ANNOUNCEMENT_ACKNOWLEDGE,
    P.EVENT_VIEW,
  ]),

  // Their own children only. Relationship checks do the real work.
  [ROLES.PARENT]: Object.freeze([
    P.TIMETABLE_VIEW,
    // `PA-09`. Raising one and reading their own thread; `complaint.respond`
    // is for the staff side, a parent replies on their own thread by right.
    P.COMPLAINT_VIEW,
    P.COMPLAINT_CREATE,
    // `PA-12`. Reading is all: the narrowing to their own children is the
    // service's job, not this list's.
    P.FILE_VIEW,
    P.CHILD_VIEW,
    P.CHILD_TRANSPORT_VIEW,
    P.LIVE_LOCATION_VIEW,
    P.ROUTE_VIEW,
    P.STOP_VIEW,
    P.NOTIFICATION_VIEW,
    P.ANNOUNCEMENT_VIEW,
    P.ANNOUNCEMENT_ACKNOWLEDGE,
    P.EVENT_VIEW,
  ]),
});

export const permissionsForRole = (role) => ROLE_PERMISSIONS[role] ?? [];

export default ROLES;
