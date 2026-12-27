/**
 * Permissions.
 *
 * Flat, dot-separated capability strings. Routes declare the permission they
 * require; `authorize()` checks it against the principal. There is no
 * `if (user.role === 'admin')` anywhere in this codebase, by design — see
 * docs/RBAC.md.
 */
export const PERMISSIONS = Object.freeze({
  // Platform
  CROSS_TENANT_ACCESS: 'platform.cross_tenant',
  PLATFORM_ANALYTICS_VIEW: 'platform.analytics.view',
  /** Address several schools at once, from the platform plane (`SA-13`, `SA-23`). */
  PLATFORM_BROADCAST: 'platform.broadcast',
  SYSTEM_SETTINGS_MANAGE: 'system_settings.manage',
  ERROR_LOGS_VIEW: 'error_logs.view',
  SECURITY_LOGS_VIEW: 'security_logs.view',

  // School
  SCHOOL_VIEW: 'school.view',
  SCHOOL_CREATE: 'school.create',
  SCHOOL_UPDATE: 'school.update',
  SCHOOL_SUSPEND: 'school.suspend',

  // Users
  USER_VIEW: 'user.view',
  USER_CREATE: 'user.create',
  USER_UPDATE: 'user.update',
  USER_DEACTIVATE: 'user.deactivate',

  // Contractors
  CONTRACTOR_VIEW: 'contractor.view',
  CONTRACTOR_CREATE: 'contractor.create',
  CONTRACTOR_UPDATE: 'contractor.update',

  // Fleet
  BUS_VIEW: 'bus.view',
  BUS_CREATE: 'bus.create',
  BUS_UPDATE: 'bus.update',
  BUS_ASSIGN: 'bus.assign',
  DEVICE_VIEW: 'device.view',
  DEVICE_REGISTER: 'device.register',
  DEVICE_REVOKE: 'device.revoke',

  // Crew
  DRIVER_VIEW: 'driver.view',
  DRIVER_CREATE: 'driver.create',
  DRIVER_UPDATE: 'driver.update',
  CARETAKER_VIEW: 'caretaker.view',
  CARETAKER_CREATE: 'caretaker.create',
  CARETAKER_UPDATE: 'caretaker.update',
  TEACHER_VIEW: 'teacher.view',
  TEACHER_CREATE: 'teacher.create',
  TEACHER_UPDATE: 'teacher.update',

  // Academic
  CLASS_VIEW: 'class.view',
  CLASS_CREATE: 'class.create',
  CLASS_UPDATE: 'class.update',

  // Students and families
  STUDENT_VIEW: 'student.view',
  STUDENT_CREATE: 'student.create',
  STUDENT_UPDATE: 'student.update',
  PARENT_VIEW: 'parent.view',
  PARENT_CREATE: 'parent.create',
  PARENT_UPDATE: 'parent.update',
  CHILD_VIEW: 'child.view',
  CHILD_TRANSPORT_VIEW: 'child.transport.view',

  // Transport assignment
  ASSIGNMENT_VIEW: 'assignment.view',
  ASSIGNMENT_CREATE: 'assignment.create',
  ASSIGNMENT_UPDATE: 'assignment.update',

  // Routes
  ROUTE_VIEW: 'route.view',
  ROUTE_CREATE: 'route.create',
  ROUTE_UPDATE: 'route.update',
  STOP_VIEW: 'stop.view',
  STOP_CREATE: 'stop.create',
  STOP_UPDATE: 'stop.update',

  // Trips
  TRIP_VIEW: 'trip.view',
  TRIP_CREATE: 'trip.create',
  TRIP_START: 'trip.start',
  TRIP_END: 'trip.end',
  TRIP_OVERRIDE_RECONCILIATION: 'trip.override_reconciliation',
  CHECKLIST_SUBMIT: 'checklist.submit',
  MANIFEST_VIEW: 'manifest.view',

  // Attendance
  STUDENT_BOARD: 'student.board',
  STUDENT_OFFBOARD: 'student.offboard',
  STUDENT_MARK_ABSENT: 'student.mark_absent',

  // Tracking
  TRACKING_PUBLISH: 'tracking.publish',
  TRACKING_INGEST_VIEW: 'tracking.ingest.view',
  LIVE_LOCATION_VIEW: 'live_location.view',

  // Safety
  ROUTE_DEVIATION_VIEW: 'route_deviation.view',
  ROUTE_DEVIATION_CREATE: 'route_deviation.create',
  ROUTE_DEVIATION_RESOLVE: 'route_deviation.resolve',
  INCIDENT_VIEW: 'incident.view',
  INCIDENT_CREATE: 'incident.create',
  INCIDENT_UPDATE: 'incident.update',
  INCIDENT_RESOLVE: 'incident.resolve',
  EMERGENCY_VIEW: 'emergency.view',
  EMERGENCY_CREATE: 'emergency.create',
  EMERGENCY_RESOLVE: 'emergency.resolve',

  // Communication
  NOTIFICATION_VIEW: 'notification.view',
  ANNOUNCEMENT_VIEW: 'announcement.view',
  ANNOUNCEMENT_CREATE: 'announcement.create',
  ANNOUNCEMENT_UPDATE: 'announcement.update',
  ANNOUNCEMENT_PUBLISH: 'announcement.publish',
  ANNOUNCEMENT_ACKNOWLEDGE: 'announcement.acknowledge',
  TIMETABLE_VIEW: 'timetable.view',
  TIMETABLE_PUBLISH: 'timetable.publish',
  EVENT_VIEW: 'event.view',
  EVENT_MANAGE: 'event.manage',
  HOLIDAY_MANAGE: 'holiday.manage',
  COMPLAINT_VIEW: 'complaint.view',
  COMPLAINT_CREATE: 'complaint.create',
  COMPLAINT_RESPOND: 'complaint.respond',
  COMPLAINT_MANAGE: 'complaint.manage',
  FILE_VIEW: 'file.view',
  FILE_UPLOAD: 'file.upload',
  FILE_MANAGE: 'file.manage',
  CREW_MESSAGE_SEND: 'crew_message.send',
  CREW_MESSAGE_VIEW: 'crew_message.view',

  /**
   * Ask the assistant a question (`M23`).
   *
   * Its own permission rather than a reuse of `org_chart.view`, because the
   * two are withdrawn for different reasons. The chart is a way of reading
   * the school; the assistant is a way of reading the school *through a third
   * party's model*. A school that decides it does not want questions leaving
   * its own infrastructure should be able to say so without also losing the
   * organisation chart.
   *
   * It grants nothing by itself. Every tool the assistant can reach declares
   * its own permission and is withheld from the model entirely when the asker
   * does not hold it, so this permission opens the door and decides nothing
   * about what is behind it.
   */
  ASSISTANT_USE: 'assistant.use',

  // Back office
  ORG_CHART_VIEW: 'org_chart.view',
  REPORTS_VIEW: 'reports.view',
  AUDIT_VIEW: 'audit.view',
  SUBSCRIPTION_VIEW: 'subscription.view',
  SUBSCRIPTION_MANAGE: 'subscription.manage',
  /**
   * Ask to be put on a package (`SA-24`).
   *
   * Held by a school administrator and by nobody else in a school. It is the
   * one billing verb a tenant has, and it changes nothing by itself: a
   * request is a question, and the answer is the platform's.
   */
  SUBSCRIPTION_REQUEST: 'subscription.request',
  PAYMENT_VIEW: 'payment.view',
  /** Tell us a transfer was made. Declaring is not being paid (`SA-25`). */
  PAYMENT_DECLARE: 'payment.declare',
  /**
   * Say the money arrived.
   *
   * Platform-only, and escalating. This is the permission that turns a
   * sentence typed into a form into a year of service, so it is the one a
   * tenant must never hold under any circumstances.
   */
  PAYMENT_CONFIRM: 'payment.confirm',
});

export const PERMISSION_VALUES = Object.freeze(Object.values(PERMISSIONS));

/**
 * The permissions that confer power over accounts, tenants or the platform.
 *
 * Used by `userService` to decide whether creating an account would hand out
 * more than the creator holds. It has to be an explicit set rather than a
 * subset comparison across whole roles, because roles are not a hierarchy: a
 * PARENT holds `child.view` and a DRIVER holds `tracking.publish`, neither of
 * which a SCHOOL_ADMIN has or wants, and neither of which is escalation. What
 * would be escalation is a narrower account minting one that can create further
 * accounts, reach other tenants, or read the platform's logs.
 */
export const ESCALATING_PERMISSIONS = Object.freeze([
  PERMISSIONS.CROSS_TENANT_ACCESS,
  PERMISSIONS.PLATFORM_ANALYTICS_VIEW,
  // Writing into every tenant's notification centre at once is platform power.
  PERMISSIONS.PLATFORM_BROADCAST,
  PERMISSIONS.SYSTEM_SETTINGS_MANAGE,
  PERMISSIONS.ERROR_LOGS_VIEW,
  PERMISSIONS.SECURITY_LOGS_VIEW,
  PERMISSIONS.SCHOOL_CREATE,
  PERMISSIONS.SCHOOL_UPDATE,
  PERMISSIONS.SCHOOL_SUSPEND,
  PERMISSIONS.USER_CREATE,
  PERMISSIONS.USER_UPDATE,
  PERMISSIONS.USER_DEACTIVATE,
  PERMISSIONS.AUDIT_VIEW,
  PERMISSIONS.SUBSCRIPTION_MANAGE,
  PERMISSIONS.PAYMENT_CONFIRM,
  // Overriding reconciliation is how a trip completes with a child unaccounted
  // for. Handing that out is handing out the ability to close the gap quietly.
  PERMISSIONS.TRIP_OVERRIDE_RECONCILIATION,
]);

export default PERMISSIONS;
