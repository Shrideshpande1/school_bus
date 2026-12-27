/**
 * Permission strings used by the UI.
 *
 * Mirrors `backend/src/constants/permissions.js`. These decide what to render;
 * the server checks the same strings on every request (ADR-009), so a mismatch
 * here is a cosmetic bug, never a security hole.
 *
 * `npm run check:constants` in the repo root fails if the two files drift.
 */
export const PERMISSIONS = Object.freeze({
  CROSS_TENANT_ACCESS: 'platform.cross_tenant',
  PLATFORM_ANALYTICS_VIEW: 'platform.analytics.view',
  PLATFORM_BROADCAST: 'platform.broadcast',
  SYSTEM_SETTINGS_MANAGE: 'system_settings.manage',
  ERROR_LOGS_VIEW: 'error_logs.view',
  SECURITY_LOGS_VIEW: 'security_logs.view',

  SCHOOL_VIEW: 'school.view',
  SCHOOL_CREATE: 'school.create',
  SCHOOL_UPDATE: 'school.update',
  SCHOOL_SUSPEND: 'school.suspend',

  USER_VIEW: 'user.view',
  USER_CREATE: 'user.create',
  USER_UPDATE: 'user.update',
  USER_DEACTIVATE: 'user.deactivate',

  CONTRACTOR_VIEW: 'contractor.view',
  CONTRACTOR_CREATE: 'contractor.create',
  CONTRACTOR_UPDATE: 'contractor.update',

  BUS_VIEW: 'bus.view',
  BUS_CREATE: 'bus.create',
  BUS_UPDATE: 'bus.update',
  BUS_ASSIGN: 'bus.assign',
  DEVICE_VIEW: 'device.view',
  DEVICE_REGISTER: 'device.register',
  DEVICE_REVOKE: 'device.revoke',

  DRIVER_VIEW: 'driver.view',
  DRIVER_CREATE: 'driver.create',
  DRIVER_UPDATE: 'driver.update',
  CARETAKER_VIEW: 'caretaker.view',
  CARETAKER_CREATE: 'caretaker.create',
  CARETAKER_UPDATE: 'caretaker.update',
  TEACHER_VIEW: 'teacher.view',
  TEACHER_CREATE: 'teacher.create',
  TEACHER_UPDATE: 'teacher.update',

  CLASS_VIEW: 'class.view',
  CLASS_CREATE: 'class.create',
  CLASS_UPDATE: 'class.update',

  STUDENT_VIEW: 'student.view',
  STUDENT_CREATE: 'student.create',
  STUDENT_UPDATE: 'student.update',
  PARENT_VIEW: 'parent.view',
  PARENT_CREATE: 'parent.create',
  PARENT_UPDATE: 'parent.update',
  CHILD_VIEW: 'child.view',
  CHILD_TRANSPORT_VIEW: 'child.transport.view',

  ASSIGNMENT_VIEW: 'assignment.view',
  ASSIGNMENT_CREATE: 'assignment.create',
  ASSIGNMENT_UPDATE: 'assignment.update',

  ROUTE_VIEW: 'route.view',
  ROUTE_CREATE: 'route.create',
  ROUTE_UPDATE: 'route.update',
  STOP_VIEW: 'stop.view',
  STOP_CREATE: 'stop.create',
  STOP_UPDATE: 'stop.update',

  TRIP_VIEW: 'trip.view',
  TRIP_CREATE: 'trip.create',
  TRIP_START: 'trip.start',
  TRIP_END: 'trip.end',
  TRIP_OVERRIDE_RECONCILIATION: 'trip.override_reconciliation',
  CHECKLIST_SUBMIT: 'checklist.submit',
  MANIFEST_VIEW: 'manifest.view',

  STUDENT_BOARD: 'student.board',
  STUDENT_OFFBOARD: 'student.offboard',
  STUDENT_MARK_ABSENT: 'student.mark_absent',

  TRACKING_PUBLISH: 'tracking.publish',
  TRACKING_INGEST_VIEW: 'tracking.ingest.view',
  LIVE_LOCATION_VIEW: 'live_location.view',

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

  ASSISTANT_USE: 'assistant.use',

  ORG_CHART_VIEW: 'org_chart.view',
  REPORTS_VIEW: 'reports.view',
  AUDIT_VIEW: 'audit.view',
  SUBSCRIPTION_VIEW: 'subscription.view',
  SUBSCRIPTION_MANAGE: 'subscription.manage',
  SUBSCRIPTION_REQUEST: 'subscription.request',
  PAYMENT_VIEW: 'payment.view',
  PAYMENT_DECLARE: 'payment.declare',
  PAYMENT_CONFIRM: 'payment.confirm',
});

export default PERMISSIONS;
