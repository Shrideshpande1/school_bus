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

  // Back office
  REPORTS_VIEW: 'reports.view',
  AUDIT_VIEW: 'audit.view',
  SUBSCRIPTION_VIEW: 'subscription.view',
  SUBSCRIPTION_MANAGE: 'subscription.manage',
});

export const PERMISSION_VALUES = Object.freeze(Object.values(PERMISSIONS));

export default PERMISSIONS;
