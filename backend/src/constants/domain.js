/**
 * Domain state vocabulary.
 *
 * Every status, event type and enumerated reason the transport domain uses.
 * docs/CODING_STANDARDS.md forbids magic strings for states and events; this is
 * where they live instead.
 */

// ---------------------------------------------------------------------------
// Bus
// ---------------------------------------------------------------------------
export const BUS_OWNERSHIP = Object.freeze({
  SCHOOL: 'SCHOOL',
  CONTRACTOR: 'CONTRACTOR',
});

export const BUS_STATUS = Object.freeze({
  AVAILABLE: 'AVAILABLE',
  ASSIGNED: 'ASSIGNED',
  IN_TRANSIT: 'IN_TRANSIT',
  MAINTENANCE: 'MAINTENANCE',
  BREAKDOWN: 'BREAKDOWN',
  RETIRED: 'RETIRED',
});

// ---------------------------------------------------------------------------
// Trip
// ---------------------------------------------------------------------------
export const TRIP_TYPE = Object.freeze({
  MORNING: 'MORNING',
  AFTERNOON: 'AFTERNOON',
  SPECIAL: 'SPECIAL',
});

export const TRIP_STATUS = Object.freeze({
  SCHEDULED: 'SCHEDULED',
  TRIP_READY: 'TRIP_READY',
  IN_TRANSIT: 'IN_TRANSIT',
  DELAYED: 'DELAYED',
  ROUTE_DEVIATION: 'ROUTE_DEVIATION',
  BREAKDOWN: 'BREAKDOWN',
  EMERGENCY: 'EMERGENCY',
  COMPLETED: 'COMPLETED',
  CANCELLED: 'CANCELLED',
});

/**
 * Permitted trip state transitions.
 *
 * ADR-004 and docs/WORKFLOWS.md: a completed trip cannot silently become active
 * again. Anything not listed here is rejected with INVALID_TRIP_TRANSITION, so a
 * bug or a replayed mobile request cannot corrupt operational history.
 *
 * The in-flight exception states (DELAYED, ROUTE_DEVIATION, BREAKDOWN,
 * EMERGENCY) can all fall back to IN_TRANSIT once resolved.
 */
export const TRIP_TRANSITIONS = Object.freeze({
  [TRIP_STATUS.SCHEDULED]: Object.freeze([TRIP_STATUS.TRIP_READY, TRIP_STATUS.CANCELLED]),
  [TRIP_STATUS.TRIP_READY]: Object.freeze([
    TRIP_STATUS.IN_TRANSIT,
    TRIP_STATUS.CANCELLED,
    TRIP_STATUS.SCHEDULED,
  ]),
  [TRIP_STATUS.IN_TRANSIT]: Object.freeze([
    TRIP_STATUS.DELAYED,
    TRIP_STATUS.ROUTE_DEVIATION,
    TRIP_STATUS.BREAKDOWN,
    TRIP_STATUS.EMERGENCY,
    TRIP_STATUS.COMPLETED,
  ]),
  [TRIP_STATUS.DELAYED]: Object.freeze([
    TRIP_STATUS.IN_TRANSIT,
    TRIP_STATUS.ROUTE_DEVIATION,
    TRIP_STATUS.BREAKDOWN,
    TRIP_STATUS.EMERGENCY,
    TRIP_STATUS.COMPLETED,
  ]),
  [TRIP_STATUS.ROUTE_DEVIATION]: Object.freeze([
    TRIP_STATUS.IN_TRANSIT,
    TRIP_STATUS.DELAYED,
    TRIP_STATUS.BREAKDOWN,
    TRIP_STATUS.EMERGENCY,
    TRIP_STATUS.COMPLETED,
  ]),
  [TRIP_STATUS.BREAKDOWN]: Object.freeze([
    TRIP_STATUS.IN_TRANSIT,
    TRIP_STATUS.EMERGENCY,
    TRIP_STATUS.COMPLETED,
    TRIP_STATUS.CANCELLED,
  ]),
  [TRIP_STATUS.EMERGENCY]: Object.freeze([
    TRIP_STATUS.IN_TRANSIT,
    TRIP_STATUS.BREAKDOWN,
    TRIP_STATUS.COMPLETED,
    TRIP_STATUS.CANCELLED,
  ]),
  // Terminal.
  [TRIP_STATUS.COMPLETED]: Object.freeze([]),
  [TRIP_STATUS.CANCELLED]: Object.freeze([]),
});

/** Statuses in which a trip accepts GPS fixes and attendance events. */
export const TRIP_ACTIVE_STATUSES = Object.freeze([
  TRIP_STATUS.IN_TRANSIT,
  TRIP_STATUS.DELAYED,
  TRIP_STATUS.ROUTE_DEVIATION,
  TRIP_STATUS.BREAKDOWN,
  TRIP_STATUS.EMERGENCY,
]);

export const isTripActive = (status) => TRIP_ACTIVE_STATUSES.includes(status);

export const canTransition = (from, to) => (TRIP_TRANSITIONS[from] ?? []).includes(to);

// ---------------------------------------------------------------------------
// Student attendance
// ---------------------------------------------------------------------------
export const ATTENDANCE_EVENT = Object.freeze({
  ONBOARD: 'ONBOARD',
  OFFBOARD: 'OFFBOARD',
  ABSENT: 'ABSENT',
});

/** Derived per-trip state for a student. The events above are the source of truth. */
export const MANIFEST_STATUS = Object.freeze({
  EXPECTED: 'EXPECTED',
  ONBOARD: 'ONBOARD',
  OFFBOARD: 'OFFBOARD',
  ABSENT: 'ABSENT',
  NOT_TRAVELLING: 'NOT_TRAVELLING',
});

export const ASSIGNMENT_STATUS = Object.freeze({
  ACTIVE: 'ACTIVE',
  ENDED: 'ENDED',
  SUSPENDED: 'SUSPENDED',
});

export const ASSIGNMENT_KIND = Object.freeze({
  PERMANENT: 'PERMANENT',
  // Replacement bus after a breakdown. Never overwrites the PERMANENT record.
  TEMPORARY: 'TEMPORARY',
});

// ---------------------------------------------------------------------------
// Tracking and geofencing
// ---------------------------------------------------------------------------
export const GEOFENCE_EVENT = Object.freeze({
  STOP_APPROACHING: 'STOP_APPROACHING',
  BUS_AT_STOP: 'BUS_AT_STOP',
  BUS_LEFT_STOP: 'BUS_LEFT_STOP',
});

export const GPS_HEALTH = Object.freeze({
  OK: 'OK',
  POOR_ACCURACY: 'POOR_ACCURACY',
  STALE_WARNING: 'STALE_WARNING',
  STALE_ALERT: 'STALE_ALERT',
  STALE_CRITICAL: 'STALE_CRITICAL',
  OFFLINE: 'OFFLINE',
});

export const DEVIATION_REASON = Object.freeze({
  TRAFFIC: 'TRAFFIC',
  ROAD_CLOSED: 'ROAD_CLOSED',
  ACCIDENT: 'ACCIDENT',
  POLICE_DIVERSION: 'POLICE_DIVERSION',
  WEATHER: 'WEATHER',
  VEHICLE_BREAKDOWN: 'VEHICLE_BREAKDOWN',
  STUDENT_EMERGENCY: 'STUDENT_EMERGENCY',
  MEDICAL_EMERGENCY: 'MEDICAL_EMERGENCY',
  WRONG_ROUTE: 'WRONG_ROUTE',
  OTHER: 'OTHER',
});

export const DEVIATION_STATUS = Object.freeze({
  DETECTED: 'DETECTED',
  ACKNOWLEDGED: 'ACKNOWLEDGED',
  AUTHORIZED: 'AUTHORIZED',
  RESOLVED: 'RESOLVED',
});

// ---------------------------------------------------------------------------
// Safety
// ---------------------------------------------------------------------------
export const INCIDENT_TYPE = Object.freeze({
  VEHICLE_BREAKDOWN: 'VEHICLE_BREAKDOWN',
  ACCIDENT: 'ACCIDENT',
  MEDICAL: 'MEDICAL',
  STUDENT_SAFETY: 'STUDENT_SAFETY',
  SECURITY: 'SECURITY',
  DELAY: 'DELAY',
  OTHER: 'OTHER',
});

export const INCIDENT_STATUS = Object.freeze({
  OPEN: 'OPEN',
  ACKNOWLEDGED: 'ACKNOWLEDGED',
  INVESTIGATING: 'INVESTIGATING',
  RESOLVED: 'RESOLVED',
  CLOSED: 'CLOSED',
});

export const EMERGENCY_TYPE = Object.freeze({
  MEDICAL: 'MEDICAL',
  ACCIDENT: 'ACCIDENT',
  STUDENT_SAFETY: 'STUDENT_SAFETY',
  VEHICLE: 'VEHICLE',
  SECURITY: 'SECURITY',
  OTHER: 'OTHER',
});

/** Pre-trip vehicle inspection. A trip cannot start until every item is answered. */
export const CHECKLIST_ITEMS = Object.freeze([
  'BRAKES',
  'LIGHTS',
  'TYRES',
  'DOORS',
  'FIRST_AID_KIT',
  'FIRE_EXTINGUISHER',
  'EMERGENCY_EXIT',
  'GPS_DEVICE',
  'DOCUMENTS',
]);

// ---------------------------------------------------------------------------
// Platform
// ---------------------------------------------------------------------------
export const USER_STATUS = Object.freeze({
  ACTIVE: 'ACTIVE',
  INACTIVE: 'INACTIVE',
  SUSPENDED: 'SUSPENDED',
  PENDING_INVITE: 'PENDING_INVITE',
});

export const SCHOOL_STATUS = Object.freeze({
  ACTIVE: 'ACTIVE',
  TRIAL: 'TRIAL',
  SUSPENDED: 'SUSPENDED',
  CANCELLED: 'CANCELLED',
});

export const AUTH_PROVIDER = Object.freeze({
  LOCAL: 'LOCAL',
  GOOGLE: 'GOOGLE',
});

export const DEVICE_STATUS = Object.freeze({
  ACTIVE: 'ACTIVE',
  REVOKED: 'REVOKED',
});

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

/**
 * What a notification is *about*.
 *
 * Categorised so a school can turn off the chatty ones without losing the ones
 * that matter. A parent who mutes stop-approach notices must still be told
 * their child boarded.
 */
export const NOTIFICATION_EVENT = Object.freeze({
  STUDENT_BOARDED: 'STUDENT_BOARDED',
  STUDENT_OFFBOARDED: 'STUDENT_OFFBOARDED',
  STUDENT_ABSENT: 'STUDENT_ABSENT',
  BUS_APPROACHING_STOP: 'BUS_APPROACHING_STOP',
  TRIP_STARTED: 'TRIP_STARTED',
  TRIP_COMPLETED: 'TRIP_COMPLETED',
  TRIP_DELAYED: 'TRIP_DELAYED',
  ROUTE_DEVIATION: 'ROUTE_DEVIATION',
  BUS_BREAKDOWN: 'BUS_BREAKDOWN',
  REPLACEMENT_BUS: 'REPLACEMENT_BUS',
  EMERGENCY_RAISED: 'EMERGENCY_RAISED',
  RECONCILIATION_ALERT: 'RECONCILIATION_ALERT',
  GPS_SIGNAL_LOST: 'GPS_SIGNAL_LOST',
  ANNOUNCEMENT: 'ANNOUNCEMENT',
});

export const NOTIFICATION_CATEGORY = Object.freeze({
  TRANSPORT: 'TRANSPORT',
  SAFETY: 'SAFETY',
  SCHOOL: 'SCHOOL',
  ACCOUNT: 'ACCOUNT',
});

/**
 * How urgently it should be surfaced.
 *
 * CRITICAL is reserved for things a person must act on now — an emergency, a
 * child unaccounted for at the end of a trip. If everything is critical then
 * nothing is, so the list is deliberately short.
 */
export const NOTIFICATION_PRIORITY = Object.freeze({
  LOW: 'LOW',
  NORMAL: 'NORMAL',
  HIGH: 'HIGH',
  CRITICAL: 'CRITICAL',
});

export const NOTIFICATION_CHANNEL = Object.freeze({
  IN_APP: 'IN_APP',
  PUSH: 'PUSH',
  EMAIL: 'EMAIL',
  SMS: 'SMS',
});

/** Audit actions. Extend deliberately: these are the operational record. */
export const AUDIT_ACTION = Object.freeze({
  USER_LOGIN: 'USER_LOGIN',
  USER_LOGOUT: 'USER_LOGOUT',
  USER_CREATED: 'USER_CREATED',
  USER_UPDATED: 'USER_UPDATED',
  USER_DEACTIVATED: 'USER_DEACTIVATED',
  SCHOOL_CREATED: 'SCHOOL_CREATED',
  SCHOOL_UPDATED: 'SCHOOL_UPDATED',
  BUS_CREATED: 'BUS_CREATED',
  BUS_UPDATED: 'BUS_UPDATED',
  BUS_CREW_ASSIGNED: 'BUS_CREW_ASSIGNED',
  DEVICE_REGISTERED: 'DEVICE_REGISTERED',
  DEVICE_REVOKED: 'DEVICE_REVOKED',
  ROUTE_CREATED: 'ROUTE_CREATED',
  ROUTE_UPDATED: 'ROUTE_UPDATED',
  ASSIGNMENT_CREATED: 'ASSIGNMENT_CREATED',
  ASSIGNMENT_ENDED: 'ASSIGNMENT_ENDED',
  TRIP_CREATED: 'TRIP_CREATED',
  TRIP_STARTED: 'TRIP_STARTED',
  TRIP_COMPLETED: 'TRIP_COMPLETED',
  TRIP_RECONCILIATION_OVERRIDDEN: 'TRIP_RECONCILIATION_OVERRIDDEN',
  STUDENT_BOARDED: 'STUDENT_BOARDED',
  STUDENT_OFFBOARDED: 'STUDENT_OFFBOARDED',
  STUDENT_MARKED_ABSENT: 'STUDENT_MARKED_ABSENT',
  INCIDENT_CREATED: 'INCIDENT_CREATED',
  INCIDENT_RESOLVED: 'INCIDENT_RESOLVED',
  EMERGENCY_TRIGGERED: 'EMERGENCY_TRIGGERED',
  EMERGENCY_RESOLVED: 'EMERGENCY_RESOLVED',
  DEVIATION_RESOLVED: 'DEVIATION_RESOLVED',
  PERMISSION_CHANGED: 'PERMISSION_CHANGED',
  SESSIONS_REVOKED: 'SESSIONS_REVOKED',
  /** A platform operator triaged a platform error record. */
  ERROR_RESOLVED: 'ERROR_RESOLVED',
});

/** Security events. Distinct from audit: these describe attempts, not actions. */
export const SECURITY_EVENT = Object.freeze({
  LOGIN_FAILED: 'LOGIN_FAILED',
  LOGIN_LOCKED: 'LOGIN_LOCKED',
  INVALID_TOKEN: 'INVALID_TOKEN',
  REFRESH_REUSE_DETECTED: 'REFRESH_REUSE_DETECTED',
  CROSS_TENANT_ATTEMPT: 'CROSS_TENANT_ATTEMPT',
  PERMISSION_DENIED: 'PERMISSION_DENIED',
  RELATIONSHIP_DENIED: 'RELATIONSHIP_DENIED',
  RATE_LIMIT_TRIPPED: 'RATE_LIMIT_TRIPPED',
  UNAUTHORIZED_ROOM_JOIN: 'UNAUTHORIZED_ROOM_JOIN',
  REVOKED_DEVICE_USE: 'REVOKED_DEVICE_USE',
});
