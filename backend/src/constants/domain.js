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

/**
 * How many people crew this vehicle.
 *
 * A forty-seat bus carries a driver and a caretaker, and the caretaker owns the
 * student manifest so that nobody is marking children on and off while holding
 * a steering wheel. A fifteen-seat minivan frequently carries nobody but the
 * driver, and before this existed the product had no way to say so: the trip
 * ran, the manifest sat there, and not one person on board held
 * `student.board`.
 *
 * `DRIVER_ONLY` is the school's explicit declaration, per vehicle, that this
 * bus has no second crew member. It is what unlocks the driver's manifest
 * permissions, and it unlocks them for that bus's trips alone — a driver on a
 * bus that *does* carry a caretaker is still kept away from the manifest, which
 * is the safety rule this product started with and is not weakened here.
 */
export const CREW_MODE = Object.freeze({
  DRIVER_AND_CARETAKER: 'DRIVER_AND_CARETAKER',
  DRIVER_ONLY: 'DRIVER_ONLY',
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

/**
 * How a vehicle incident may move (`SC-15`).
 *
 * The same table `COMPLAINT_TRANSITIONS` uses, written out rather than shared,
 * because the two are the same shape today by coincidence rather than by
 * rule — a complaint and a broken-down bus have no reason to keep agreeing
 * about this, and aliasing them would make the next divergence a refactor
 * instead of an edit.
 *
 * `RESOLVED` can go back to `INVESTIGATING`: a bus declared fixed that breaks
 * down again on the same fault is the same incident, not a new one. `CLOSED`
 * goes nowhere, which is what closing means.
 */
export const INCIDENT_TRANSITIONS = Object.freeze({
  OPEN: Object.freeze(['ACKNOWLEDGED', 'INVESTIGATING', 'RESOLVED']),
  ACKNOWLEDGED: Object.freeze(['INVESTIGATING', 'RESOLVED']),
  INVESTIGATING: Object.freeze(['RESOLVED']),
  RESOLVED: Object.freeze(['CLOSED', 'INVESTIGATING']),
  CLOSED: Object.freeze([]),
});

export const canTransitionIncident = (from, to) =>
  (INCIDENT_TRANSITIONS[from] ?? []).includes(to);

/**
 * A query or a complaint from a parent (`WORKFLOWS.md §8`, `PA-09`).
 *
 * One model for both, because the office handles them through the same queue
 * and a parent does not always know which they are raising — "the bus did not
 * come" is a question until it turns out to be a complaint. The distinction is
 * kept because it changes the tone of the reply, not the route it takes.
 */
/**
 * Files (`PL-27`).
 *
 * What a file is attached to. The permission check reads this pair
 * (`ownerType` + `ownerId`), so a new kind of attachment is a case in one
 * switch rather than a new collection.
 */
/**
 * Who a crew message reaches (`CA-08`, `CA-10`, `CA-11`).
 *
 * Every audience is **derived from the trip**, never typed. A caretaker
 * cannot address a parent; they can address *this run's parents*, and the
 * manifest decides who that is. That is what makes the channel approved:
 * neither side can reach the other outside it, and neither learns a phone
 * number.
 */
export const CREW_MESSAGE_AUDIENCE = Object.freeze({
  /** The guardians of the children on this run (`CA-10`). */
  TRIP_PARENTS: 'TRIP_PARENTS',
  /** The transport desk (`CA-11`). */
  OFFICE: 'OFFICE',
  /** The class teachers of the children on this run (`CA-11`). */
  CLASS_TEACHERS: 'CLASS_TEACHERS',
});

/**
 * What the crew is saying.
 *
 * A short list, because `CLAUDE.md` requires the crew interface to minimise
 * interaction while the vehicle is moving: a caretaker picks a reason and
 * optionally adds a line, rather than composing a message one thumb at a time
 * on a bus. The wording each produces lives in the service, so a school never
 * sees a half-typed sentence.
 */
export const CREW_MESSAGE_KIND = Object.freeze({
  RUNNING_LATE: 'RUNNING_LATE',
  TRAFFIC: 'TRAFFIC',
  BREAKDOWN: 'BREAKDOWN',
  DIVERTED: 'DIVERTED',
  CHILD_NOT_AT_STOP: 'CHILD_NOT_AT_STOP',
  ARRIVING_SOON: 'ARRIVING_SOON',
  OTHER: 'OTHER',
});

export const FILE_OWNER_TYPE = Object.freeze({
  SCHOOL: 'SCHOOL',
  BUS: 'BUS',
  DRIVER: 'DRIVER',
  CARETAKER: 'CARETAKER',
  STUDENT: 'STUDENT',
  CONTRACTOR: 'CONTRACTOR',
  COMPLAINT: 'COMPLAINT',
});

/**
 * Who may read it.
 *
 * `STAFF` is the default because a file nobody deliberately shared is not
 * shared. `GUARDIANS` means the parents of the student in `ownerId` and
 * nobody else's — the narrowest useful audience, and the one child documents
 * belong in.
 */
export const FILE_VISIBILITY = Object.freeze({
  STAFF: 'STAFF',
  GUARDIANS: 'GUARDIANS',
  ALL_PARENTS: 'ALL_PARENTS',
  CONTRACTOR: 'CONTRACTOR',
});

export const FILE_SCAN_STATUS = Object.freeze({
  PENDING: 'PENDING',
  CLEAN: 'CLEAN',
  INFECTED: 'INFECTED',
  /** No scanner configured. Distinct from CLEAN, which is a positive result. */
  SKIPPED: 'SKIPPED',
});

export const COMPLAINT_KIND = Object.freeze({
  QUERY: 'QUERY',
  COMPLAINT: 'COMPLAINT',
});

/**
 * What it is about.
 *
 * `CHILD_SAFETY` is the one with consequences beyond the queue: it cannot be
 * closed without a resolution note, and the record is retained rather than
 * removable (`SC-30`, and `CLAUDE.md`'s rule on student-safety records).
 */
export const COMPLAINT_CATEGORY = Object.freeze({
  CHILD_SAFETY: 'CHILD_SAFETY',
  DRIVING: 'DRIVING',
  DELAY: 'DELAY',
  MISSED_STOP: 'MISSED_STOP',
  STAFF_CONDUCT: 'STAFF_CONDUCT',
  VEHICLE_CONDITION: 'VEHICLE_CONDITION',
  BILLING: 'BILLING',
  OTHER: 'OTHER',
});

/** Categories a school may not quietly file away. */
export const COMPLAINT_SAFETY_CATEGORIES = Object.freeze([
  COMPLAINT_CATEGORY.CHILD_SAFETY,
  COMPLAINT_CATEGORY.DRIVING,
]);

export const isSafetyComplaint = (category) =>
  COMPLAINT_SAFETY_CATEGORIES.includes(category);

/**
 * Who the parent addressed it to.
 *
 * Naming a person is the point of `PA-09`: a parent who saw the driver
 * overtake on a blind bend is not raising it with the class teacher. The
 * office sees everything regardless — routing decides who is asked to answer,
 * not who is allowed to know.
 */
export const COMPLAINT_RECIPIENT = Object.freeze({
  OFFICE: 'OFFICE',
  TEACHER: 'TEACHER',
  CARETAKER: 'CARETAKER',
  DRIVER: 'DRIVER',
});

/**
 * The life of one, from `WORKFLOWS.md §8`.
 *
 * Reuses `INCIDENT_STATUS` rather than declaring a parallel enum with the same
 * five words in it. Written as a transition table for the same reason trips
 * are: "resolved" going back to "open" is a reopening and should be possible,
 * "closed" going back to anything is not.
 */
export const COMPLAINT_TRANSITIONS = Object.freeze({
  OPEN: ['ACKNOWLEDGED', 'INVESTIGATING', 'RESOLVED'],
  ACKNOWLEDGED: ['INVESTIGATING', 'RESOLVED'],
  INVESTIGATING: ['RESOLVED'],
  RESOLVED: ['CLOSED', 'INVESTIGATING'],
  CLOSED: [],
});

export const canTransitionComplaint = (from, to) =>
  (COMPLAINT_TRANSITIONS[from] ?? []).includes(to);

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

/**
 * Billing (`SA-08`–`SA-11`, `SA-18`–`SA-20`, `SC-19`).
 *
 * **Money is stored in paise**, as integers, everywhere in this subsystem.
 * A rupee amount in a float is a rounding error waiting for an auditor:
 * `0.1 + 0.2` is not `0.3` in any language this is written in, and an invoice
 * that disagrees with the sum of its lines by one paisa is an invoice a
 * school will not pay. Formatting happens at the edge, never in storage.
 */
export const BILLING_CURRENCY = 'INR';

/**
 * What a school buys: a package, for a term.
 *
 * Terms are whole years because that is how schools budget — an academic
 * year at a time, or a longer commitment for a better rate. The discount
 * falls out of the term rather than being typed per sale, which is what
 * stops two schools on the same package being quoted different numbers by
 * accident (`SA-18`).
 */
export const SUBSCRIPTION_TERM = Object.freeze({
  ONE_YEAR: 'ONE_YEAR',
  TWO_YEARS: 'TWO_YEARS',
  THREE_YEARS: 'THREE_YEARS',
});

export const TERM_YEARS = Object.freeze({
  ONE_YEAR: 1,
  TWO_YEARS: 2,
  THREE_YEARS: 3,
});

/**
 * A subscription's life (`SA-19`).
 *
 * `TRIAL` is a real subscription rather than the absence of one, so a trial
 * that is about to end is visible in the same list as everything else
 * (`SA-09`). `PENDING` is sold but not started — a school onboarded in March
 * for an April term.
 */
export const SUBSCRIPTION_STATUS = Object.freeze({
  TRIAL: 'TRIAL',
  PENDING: 'PENDING',
  ACTIVE: 'ACTIVE',
  EXPIRED: 'EXPIRED',
  CANCELLED: 'CANCELLED',
});

/**
 * What happens when a term runs out (`SA-19`).
 *
 * Never "delete the data". A school that lapses is a school that may come
 * back, and whose safety records are retained regardless.
 */
export const EXPIRY_ACTION = Object.freeze({
  /** Keep serving; the platform will chase payment. */
  GRACE: 'GRACE',
  /** Read-only: nobody can start a trip, everybody can read what happened. */
  SUSPEND: 'SUSPEND',
});

/**
 * Quotation, then invoice (`SA-20`, `SA-11`).
 *
 * A school that buys through a procurement office will not pay an invoice
 * that carries no purchase-order number, so the quotation comes first and
 * the PO number it comes back with is carried onto the invoice.
 */
export const QUOTATION_STATUS = Object.freeze({
  DRAFT: 'DRAFT',
  SENT: 'SENT',
  ACCEPTED: 'ACCEPTED',
  DECLINED: 'DECLINED',
  EXPIRED: 'EXPIRED',
});

export const INVOICE_STATUS = Object.freeze({
  DRAFT: 'DRAFT',
  ISSUED: 'ISSUED',
  PAID: 'PAID',
  OVERDUE: 'OVERDUE',
  VOID: 'VOID',
});

/**
 * How an invoice was settled.
 *
 * The gateway is deferred by decision (`SA-16`); these are the ways a school
 * actually pays today, recorded by hand. `provider` on the subscription is
 * the seam a gateway would attach to.
 */
export const PAYMENT_METHOD = Object.freeze({
  BANK_TRANSFER: 'BANK_TRANSFER',
  CHEQUE: 'CHEQUE',
  CASH: 'CASH',
  ONLINE: 'ONLINE',
  OTHER: 'OTHER',
});

/**
 * What a school asked for (`SA-24`).
 *
 * The sale starts with the buyer, not with us. A school picks a package out
 * of the catalogue and asks; the platform quotes, invoices, and activates
 * once the money is confirmed. Every step is a status here rather than a
 * boolean somewhere, because "where has this sale got to" is the question
 * the whole screen exists to answer.
 */
export const REQUEST_STATUS = Object.freeze({
  /** The school asked. Nothing has been offered yet. */
  SUBMITTED: 'SUBMITTED',
  /** A quotation has been raised against it and sent. */
  QUOTED: 'QUOTED',
  /** The school accepted the quotation, with a purchase-order number. */
  ACCEPTED: 'ACCEPTED',
  /** An invoice has been raised. */
  INVOICED: 'INVOICED',
  /** The money is confirmed and the subscription is running. */
  ACTIVATED: 'ACTIVATED',
  /** We said no, with a reason. */
  REJECTED: 'REJECTED',
  /** The school changed its mind before we quoted. */
  WITHDRAWN: 'WITHDRAWN',
});

/** Statuses a request can still move on from. */
export const OPEN_REQUEST_STATUSES = Object.freeze([
  REQUEST_STATUS.SUBMITTED,
  REQUEST_STATUS.QUOTED,
  REQUEST_STATUS.ACCEPTED,
  REQUEST_STATUS.INVOICED,
]);

/**
 * Why they are asking.
 *
 * `TRIAL` is the only kind that can activate itself: there is no money on it,
 * so there is nothing to confirm. Every other kind waits for a payment.
 */
export const REQUEST_KIND = Object.freeze({
  TRIAL: 'TRIAL',
  NEW: 'NEW',
  RENEWAL: 'RENEWAL',
  CHANGE: 'CHANGE',
});

/**
 * A payment the school says it made (`SA-25`).
 *
 * **Declared is not received.** A school typing a bank reference into a form
 * has told us something; it has not paid us. Only a platform operator who has
 * seen the money moves it to `CONFIRMED`, and only a confirmed payment moves
 * an invoice or starts a term. Treating the two as the same thing is how a
 * tenant gives itself a year of service by typing a number.
 */
export const PAYMENT_STATUS = Object.freeze({
  DECLARED: 'DECLARED',
  CONFIRMED: 'CONFIRMED',
  REJECTED: 'REJECTED',
});

/**
 * What a school may currently do, decided by its subscription (`SA-26`).
 *
 * Two states, never three. There is no state in which a bus stops reporting
 * or an emergency cannot be raised — a lapsed invoice is an accounting
 * problem and children on a bus are not.
 */
export const ACCESS_STATE = Object.freeze({
  /** Everything the role allows. */
  OPEN: 'OPEN',
  /** Reads, safety and paying us. No new records. */
  RESTRICTED: 'RESTRICTED',
});

/**
 * What a package may limit (`SA-10`).
 *
 * Seats are counted against live records, not against a watermark, so a
 * school that removes a bus gets the seat back. `null` anywhere means
 * unlimited — absence of a limit, not a limit of zero.
 */
export const ENTITLEMENT = Object.freeze({
  STUDENTS: 'maxStudents',
  BUSES: 'maxBuses',
  STAFF: 'maxStaff',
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
  VEHICLE_INCIDENT: 'VEHICLE_INCIDENT',
  INCIDENT_RESOLVED: 'INCIDENT_RESOLVED',
  REPLACEMENT_BUS: 'REPLACEMENT_BUS',
  EMERGENCY_RAISED: 'EMERGENCY_RAISED',
  RECONCILIATION_ALERT: 'RECONCILIATION_ALERT',
  GPS_SIGNAL_LOST: 'GPS_SIGNAL_LOST',
  ANNOUNCEMENT: 'ANNOUNCEMENT',
  COMPLAINT_RAISED: 'COMPLAINT_RAISED',
  COMPLAINT_REPLIED: 'COMPLAINT_REPLIED',
  COMPLAINT_RESOLVED: 'COMPLAINT_RESOLVED',
  FILE_SHARED: 'FILE_SHARED',
  DOCUMENT_EXPIRING: 'DOCUMENT_EXPIRING',
  CREW_MESSAGE: 'CREW_MESSAGE',
  SUBSCRIPTION_EXPIRING: 'SUBSCRIPTION_EXPIRING',
  INVOICE_ISSUED: 'INVOICE_ISSUED',
  QUOTATION_ISSUED: 'QUOTATION_ISSUED',
  SUBSCRIPTION_REQUEST_REJECTED: 'SUBSCRIPTION_REQUEST_REJECTED',
  PAYMENT_CONFIRMED: 'PAYMENT_CONFIRMED',
  PAYMENT_REJECTED: 'PAYMENT_REJECTED',
  SUBSCRIPTION_ACTIVATED: 'SUBSCRIPTION_ACTIVATED',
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

/**
 * An announcement's life.
 *
 * DRAFT is editable and reaches nobody. PUBLISHED is not editable, because the
 * receipts under it record who acknowledged *that wording* — editing after the
 * fact would make an acknowledgement a signature on a document that has since
 * changed. A correction is a new announcement.
 */
/**
 * A platform broadcast's life (`SA-13`).
 *
 * `SENT` rather than `PUBLISHED`, and there is no `ARCHIVED`: the per-school
 * announcements it became are archived in their own schools, by their own
 * offices, and a platform record of what was sent is not theirs to retire.
 * `PARTIAL` is a real outcome, not an error state — forty schools told and
 * one with nobody to tell is the common case, and calling that a failure
 * would hide the forty.
 */
export const BROADCAST_STATUS = Object.freeze({
  DRAFT: 'DRAFT',
  SENT: 'SENT',
  PARTIAL: 'PARTIAL',
  FAILED: 'FAILED',
});

export const ANNOUNCEMENT_STATUS = Object.freeze({
  DRAFT: 'DRAFT',
  PUBLISHED: 'PUBLISHED',
  ARCHIVED: 'ARCHIVED',
});

/**
 * What an announcement is about.
 *
 * Drives the icon and the filter, and nothing else — the audience decides who
 * reads it, not the kind.
 */
export const ANNOUNCEMENT_KIND = Object.freeze({
  GENERAL: 'GENERAL',
  EVENT: 'EVENT',
  HOLIDAY: 'HOLIDAY',
  TRANSPORT: 'TRANSPORT',
  URGENT: 'URGENT',
});

/**
 * Who an announcement is addressed to.
 *
 * Groups, never a typed list of people. "Every parent in class 5" survives a
 * child joining that class next week; a list of 32 user ids does not.
 */
export const ANNOUNCEMENT_AUDIENCE = Object.freeze({
  EVERYONE: 'EVERYONE',
  PARENTS: 'PARENTS',
  TEACHERS: 'TEACHERS',
  CREW: 'CREW',
  STAFF: 'STAFF',
  CLASSES: 'CLASSES',
  BUSES: 'BUSES',
});

/**
 * The days a timetable has periods on.
 *
 * Stored as names rather than numbers. `0` is Sunday in JavaScript, Monday in
 * half the libraries that touch a calendar, and neither in the room where
 * somebody says "Wednesday".
 */
export const WEEKDAY = Object.freeze({
  MON: 'MON',
  TUE: 'TUE',
  WED: 'WED',
  THU: 'THU',
  FRI: 'FRI',
  SAT: 'SAT',
  SUN: 'SUN',
});

export const WEEKDAY_ORDER = Object.freeze(Object.values(WEEKDAY));

/** What is on at the school that is not an ordinary teaching day. */
export const EVENT_KIND = Object.freeze({
  FUNCTION: 'FUNCTION',
  SPORTS: 'SPORTS',
  PARENT_MEETING: 'PARENT_MEETING',
  EXAM: 'EXAM',
  TRIP: 'TRIP',
  OTHER: 'OTHER',
});

/**
 * Why a day is not a school day.
 *
 * `affectsTransport` on the record is the operational half — a holiday that
 * the office declares but on which the buses still run (an exam day for one
 * year group) must not cancel everybody's trips.
 */
export const HOLIDAY_KIND = Object.freeze({
  PUBLIC: 'PUBLIC',
  SCHOOL: 'SCHOOL',
  VACATION: 'VACATION',
  EXAM: 'EXAM',
  WEATHER: 'WEATHER',
  OTHER: 'OTHER',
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
  /** The crew on a trip was set or changed, before it started. */
  TRIP_CREW_ASSIGNED: 'TRIP_CREW_ASSIGNED',
  TRIP_STARTED: 'TRIP_STARTED',
  TRIP_COMPLETED: 'TRIP_COMPLETED',
  TRIP_RECONCILIATION_OVERRIDDEN: 'TRIP_RECONCILIATION_OVERRIDDEN',
  STUDENT_BOARDED: 'STUDENT_BOARDED',
  STUDENT_OFFBOARDED: 'STUDENT_OFFBOARDED',
  STUDENT_MARKED_ABSENT: 'STUDENT_MARKED_ABSENT',
  /** One row for a whole spreadsheet: `SC-20` carries the counts in `context`. */
  STUDENTS_IMPORTED: 'STUDENTS_IMPORTED',
  INCIDENT_CREATED: 'INCIDENT_CREATED',
  INCIDENT_RESOLVED: 'INCIDENT_RESOLVED',
  EMERGENCY_TRIGGERED: 'EMERGENCY_TRIGGERED',
  EMERGENCY_RESOLVED: 'EMERGENCY_RESOLVED',
  DEVIATION_RESOLVED: 'DEVIATION_RESOLVED',
  PERMISSION_CHANGED: 'PERMISSION_CHANGED',
  SESSIONS_REVOKED: 'SESSIONS_REVOKED',
  /** A system admin triaged a platform error record. */
  ERROR_RESOLVED: 'ERROR_RESOLVED',
  ANNOUNCEMENT_CREATED: 'ANNOUNCEMENT_CREATED',
  ANNOUNCEMENT_UPDATED: 'ANNOUNCEMENT_UPDATED',
  /** Carries the recipient count: who the school told, and how many. */
  ANNOUNCEMENT_PUBLISHED: 'ANNOUNCEMENT_PUBLISHED',
  /** Carries the school count and the recipient total (`SA-13`). */
  BROADCAST_SENT: 'BROADCAST_SENT',
  /** One row for a batch; each school also keeps its own (`SA-14`). */
  SCHOOLS_BULK_UPDATED: 'SCHOOLS_BULK_UPDATED',
  ANNOUNCEMENT_ACKNOWLEDGED: 'ANNOUNCEMENT_ACKNOWLEDGED',
  TIMETABLE_PUBLISHED: 'TIMETABLE_PUBLISHED',
  EVENT_CREATED: 'EVENT_CREATED',
  EVENT_UPDATED: 'EVENT_UPDATED',
  HOLIDAY_DECLARED: 'HOLIDAY_DECLARED',
  HOLIDAY_WITHDRAWN: 'HOLIDAY_WITHDRAWN',
  COMPLAINT_RAISED: 'COMPLAINT_RAISED',
  COMPLAINT_ASSIGNED: 'COMPLAINT_ASSIGNED',
  COMPLAINT_REPLIED: 'COMPLAINT_REPLIED',
  COMPLAINT_STATUS_CHANGED: 'COMPLAINT_STATUS_CHANGED',
  FILE_UPLOADED: 'FILE_UPLOADED',
  FILE_DOWNLOADED: 'FILE_DOWNLOADED',
  FILE_DELETED: 'FILE_DELETED',
  FILE_SHARED: 'FILE_SHARED',
  CREW_MESSAGE_SENT: 'CREW_MESSAGE_SENT',
  INCIDENT_REPORTED: 'INCIDENT_REPORTED',
  INCIDENT_UPDATED: 'INCIDENT_UPDATED',
  INCIDENT_RESOLVED: 'INCIDENT_RESOLVED',
  INCIDENT_REPLACEMENT_SENT: 'INCIDENT_REPLACEMENT_SENT',
  PACKAGE_CREATED: 'PACKAGE_CREATED',
  PACKAGE_UPDATED: 'PACKAGE_UPDATED',
  SUBSCRIPTION_CREATED: 'SUBSCRIPTION_CREATED',
  SUBSCRIPTION_CHANGED: 'SUBSCRIPTION_CHANGED',
  QUOTATION_ISSUED: 'QUOTATION_ISSUED',
  INVOICE_ISSUED: 'INVOICE_ISSUED',
  INVOICE_PAID: 'INVOICE_PAID',
  INVOICE_VOIDED: 'INVOICE_VOIDED',
  SUBSCRIPTION_REQUESTED: 'SUBSCRIPTION_REQUESTED',
  SUBSCRIPTION_REQUEST_REVIEWED: 'SUBSCRIPTION_REQUEST_REVIEWED',
  QUOTATION_ACCEPTED: 'QUOTATION_ACCEPTED',
  PAYMENT_DECLARED: 'PAYMENT_DECLARED',
  PAYMENT_CONFIRMED: 'PAYMENT_CONFIRMED',
  PAYMENT_REJECTED: 'PAYMENT_REJECTED',
  PLATFORM_SETTINGS_CHANGED: 'PLATFORM_SETTINGS_CHANGED',
});

/** Security events. Distinct from audit: these describe attempts, not actions. */
export const SECURITY_EVENT = Object.freeze({
  LOGIN_FAILED: 'LOGIN_FAILED',
  LOGIN_LOCKED: 'LOGIN_LOCKED',
  INVALID_TOKEN: 'INVALID_TOKEN',
  REFRESH_REUSE_DETECTED: 'REFRESH_REUSE_DETECTED',
  /** A spent refresh token came back inside the grace window — a racing tab, not a thief. */
  REFRESH_RACE_TOLERATED: 'REFRESH_RACE_TOLERATED',
  CROSS_TENANT_ATTEMPT: 'CROSS_TENANT_ATTEMPT',
  PERMISSION_DENIED: 'PERMISSION_DENIED',
  RELATIONSHIP_DENIED: 'RELATIONSHIP_DENIED',
  RATE_LIMIT_TRIPPED: 'RATE_LIMIT_TRIPPED',
  UNAUTHORIZED_ROOM_JOIN: 'UNAUTHORIZED_ROOM_JOIN',
  REVOKED_DEVICE_USE: 'REVOKED_DEVICE_USE',
});
