# Database Design

Seventeen collections as of M3. Models live in `backend/src/models/`, one file
per collection, and `models/index.js` registers them all.

## Collections

### Platform
| Collection | Purpose |
|---|---|
| `schools` | The tenant (ADR-002). Every school-scoped record carries its `_id` as `schoolId`. |
| `users` | Everyone who can sign in, all roles in one collection. |
| `sessions` | One refresh-token family per signed-in device. |

### Observability
| Collection | Purpose |
|---|---|
| `auditLogs` | Someone did something. Append-only. |
| `securityLogs` | Someone attempted something. Failed logins, cross-tenant probes. |
| `errorLogs` | Something went wrong. Feeds the System Admin dashboard. |

### Fleet
| Collection | Purpose |
|---|---|
| `contractors` | Transport vendors, scoped to one school. |
| `buses` | Vehicles. Not accounts (ADR-003). |
| `busDevices` | Phones and trackers registered to report a bus position. |

### People
| Collection | Purpose |
|---|---|
| `drivers` | Operate the vehicle. Cannot record attendance. |
| `caretakers` | Own the student manifest. |
| `teachers` | See their own classes only. |
| `classes` | Class with embedded sections. Model name `SchoolClass`. |
| `students` | Enrolment. Carries **no** bus or route fields. |

### Transport
| Collection | Purpose |
|---|---|
| `routes` | Ordered run, with an optional drawn path for deviation detection. |
| `routeStops` | Stops with coordinates and geofence radius. |
| `transportAssignments` | Which child travels on which bus, and when (ADR-005). |

Arriving in later milestones: `trips`, `tripStudents`, `liveLocations`,
`locationHistory`, `boardingEvents`, `offboardingEvents`,
`routeDeviationEvents`, `vehicleIncidents`, `emergencyEvents`, `notifications`,
`announcements`, `complaints`, `vehicleDocuments`, `driverDocuments`,
`subscriptionPlans`, `schoolSubscriptions`, `payments`.

## TransportAssignment — the central design decision

A student has no `busId`. Which bus a child travels on is an effective-dated
assignment, because children change buses and overwriting a field answers
"which bus does this child use" while destroying "which bus was this child on
last Tuesday" — and the second question is the one asked when something has
gone wrong.

```
studentId  busId  routeId  pickupStopId  dropStopId
kind: PERMANENT | TEMPORARY
effectiveFrom           effectiveTo (null while current)
status: ACTIVE | ENDED | SUSPENDED
morningTrip  afternoonTrip
```

Changing a bus closes the old record and opens a new one. Nothing is edited in
place; nothing is deleted.

**PERMANENT vs TEMPORARY.** A breakdown creates a TEMPORARY assignment onto the
replacement bus and leaves the permanent one untouched (ADR-008). When the
temporary record lapses the normal arrangement is simply in force again — there
is no restore step anyone could forget.

**Querying "in force at time T"** uses `assignmentInForceAt(at)`, which filters
on dates and excludes only SUSPENDED. It deliberately does *not* require
`status === ACTIVE`: an assignment that ended in October still was in force in
September, and requiring ACTIVE would make every historical date return nothing.

## Indexing

Built from the real query patterns, not added speculatively.

| Collection | Index | Serves |
|---|---|---|
| `users` | `{schoolId, email}` unique | Sign-in. Email is unique *per school*, so one address can exist at two schools. |
| `users` | `{googleSub}` unique **partial** | See the sparse note below. |
| `buses` | `{schoolId, fleetNumber}` unique | Fleet numbers repeat across schools. |
| `buses` | `{chassisNumber}` unique | A chassis belongs to one vehicle platform-wide. |
| `transportAssignments` | `{schoolId, busId, status, effectiveTo}` | Manifest building. |
| `transportAssignments` | `{studentId, kind}` unique **partial** | At most one active permanent assignment per student. |
| `routeStops` | `{routeId, sequence}` unique | Stop ordering. |
| `routeStops` | `{location}` 2dsphere | Geofence proximity. |
| `routes` | `{path}` 2dsphere sparse | Corridor deviation. |
| `sessions` | `{expiresAt}` TTL | MongoDB sweeps expired sessions; no cron job. |

### Two traps worth stating (ADR-019)

**`sparse` is not `partial`.** A sparse unique index skips *missing* values, not
nulls. `googleSub` with `default: null` and a sparse unique index made the
second user at any school collide with the first. Optional unique fields use
`partialFilterExpression` instead.

**Inline GeoJSON defaults.** Declaring `location.type` with
`default: 'Point'` inline writes `{ type: 'Point' }` with no coordinates for
every document without a location, and a 2dsphere index then rejects the insert
— on the *next* write to the collection, not the one that caused it. Optional
geometry uses the subdocuments in `models/shared/pointSchema.js`
(`optionalPoint`, `requiredPoint`, `optionalLineString`), which are absent
entirely when unset.

Both were caught by tests, and both would have reached production.

## GeoJSON

Coordinates are `[longitude, latitude]`, in that order — the most common bug in
this kind of system. Every boundary goes through `toPoint(lat, lng)` and
`fromPoint(point)` in `utils/geo.js` rather than building the array by hand, and
the API accepts and returns human-ordered `{ lat, lng }`.

## Sensitive fields

Fields that could harm a child if disclosed are `select: false`, so a careless
`Student.find()` cannot sweep them into a list response. Reading them requires
an explicit opt-in, and that read is audited.

| Collection | Hidden by default |
|---|---|
| `students` | `medicalNotes`, `dateOfBirth`, `authorizedPickups`, `photoKey` |
| `buses` | `chassisNumber`, `engineNumber` |
| `drivers` | `licenceNumber` |
| `contractors` | `registrationNumber`, `taxId` |
| `users` | `passwordHash`, `googleSub` |

## Tenant scoping

`TenantRepository` (`backend/src/repositories/`) injects `schoolId` into every
query and *overwrites* any supplied by a caller. The only way across the
boundary is `.unscoped`, named so it stands out in a diff — if it appears in a
request-handling path, that is the bug.

## Data lifecycle

Assignments, audit logs, security logs and (from M4) boarding events are never
deleted by the application. Soft deletion via `isActive` is used for directory
records, so a bus referenced by last term's trips still resolves.
