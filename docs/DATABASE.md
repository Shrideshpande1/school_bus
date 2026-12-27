# Database Design

Models live in `backend/src/models/`, one file per collection, and
`models/index.js` registers them all. The count grew from seventeen at M3;
the groups below are the current set.

## Collections

### Platform
| Collection | Purpose |
|---|---|
| `schools` | The tenant (ADR-002). Every school-scoped record carries its `_id` as `schoolId`. |
| `users` | Everyone who can sign in, all roles in one collection. |
| `sessions` | One refresh-token family per signed-in device. |
| `platformBroadcasts` | One thing the platform says to many schools (`SA-13`, `SA-23`). Platform-owned: **no `schoolId`**, deliberately — see below. |

### Billing — M11, M22
| Collection | Purpose |
|---|---|
| `packages` | The shop window. Platform-owned: no `schoolId`. |
| `subscriptions` | The receipt. Price, limits and features copied at the moment of sale, so a catalogue edit never restates one. |
| `subscriptionRequests` | What a school asked for, and how far the sale got. The offer is frozen onto `quoted` when the platform quotes. |
| `quotations` · `invoices` | The offer, and the demand. Totals stored, never recomputed on read. |
| `payments` | One row per claimed transfer. `DECLARED` is a claim; `CONFIRMED` is a fact. |
| `platformSettings` | A singleton that creates itself on first read. |

Three invariants in this group are carried by **indexes rather than by code**,
because each is a rule the application would otherwise have to remember at
every call site:

| Index | Stops |
|---|---|
| `subscriptions.liveFor` unique sparse | A school holding two live subscriptions, and therefore two answers to "what may it use". |
| `subscriptionRequests.openFor` unique sparse | Forty requests submitted in a second, and two half-finished sales racing over one term. |
| `payments.{invoiceId, reference}` unique partial | A double-tapped Submit becoming two claims against one transfer. |

The first two are a single field that is the school while the record is live
and **absent** otherwise. The obvious spelling — `{schoolId, status}` with a
partial filter — constrains the *pair*, so it would happily permit one
`TRIAL` and one `ACTIVE` at the same time. A unique sparse index on one
field is the only shape that means "one".

Mongoose turns `doc.field = undefined` into `$unset` on `save`, but a query
update does **not**: `query.set('liveFor', undefined)` silently drops the key
and leaves the stale value in place. Both models therefore write `$unset`
explicitly in their update middleware. Getting this wrong surfaced three
steps away, as a confirmed payment that started no term.

### Observability
| Collection | Purpose |
|---|---|
| `auditLogs` | Someone did something. Append-only. |
| `securityLogs` | Someone attempted something. Failed logins, cross-tenant probes. |
| `errorLogs` | Something went wrong. Feeds the System Admin dashboard. |

### Safety
| Collection | Purpose |
|---|---|
| `emergencyEvents` | Somebody pressed the button. Never deleted. |
| `routeDeviationEvents` | A bus left its route far enough, long enough. |
| `vehicleIncidents` | Something happened to a bus or a run (`WORKFLOWS.md §3`). Never deleted. |

`vehicleIncidents` and `emergencyEvents` look alike and are used at different
moments. An emergency is a **button** — nothing about it is optional and
everyone is told at once. An incident is a **record** — it has a required
description, a status worked through, and the replacement vehicle recorded
against it. Collapsing them would make every flat tyre an emergency.

### Fleet
| Collection | Purpose |
|---|---|
| `contractors` | Transport vendors, scoped to one school. |
| `buses` | Vehicles. Not accounts (ADR-003). `crewMode` says whether one carries a caretaker. |
| `busDevices` | Phones and trackers registered to report a bus position. |

### People
| Collection | Purpose |
|---|---|
| `drivers` | Operate the vehicle. Record attendance only on a `DRIVER_ONLY` bus. |
| `caretakers` | Own the student manifest on a bus that carries one. |
| `teachers` | See their own classes only. |
| `classes` | Class with embedded sections. Model name `SchoolClass`. |
| `students` | Enrolment. Carries **no** bus or route fields. Holds `homeAddress`. |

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

## Why a broadcast is not an announcement without a tenant

`SA-13` and `SA-23` both needed one wording delivered to several schools, and
the obvious shape was to let `announcements.schoolId` be optional and treat
its absence as "all schools". That is the wrong shape and it is worth saying
why here rather than only in the service.

The first non-negotiable rule in `CLAUDE.md` is that every school-owned
resource is tenant-scoped by `schoolId`. The moment one document in a
collection has none, every query over that collection needs a second rule for
the exception — the office's list, the receipt join, the archive sweep, the
tenant guard in `tenantRepository`. One of those would eventually be written
without it, and the failure mode is one school's announcement appearing in
another school's notification centre.

So `platformBroadcasts` is a separate collection on the platform plane, and
sending one **fans it out into an ordinary, fully tenant-scoped `announcement`
per school**. Each copy resolves its own audience, writes its own receipts and
is acknowledged by its own people, because it is an ordinary announcement in
every respect; nothing downstream of it learns a new case. The broadcast keeps
the wording once and a `deliveries` array recording what happened in each
school, because "we told everybody" is a claim somebody will have to check.

The same reasoning applies to any future record that belongs to the platform
rather than to a tenant: give it its own collection rather than a nullable
`schoolId` in a tenant-scoped one.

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

## Addresses, and the points they mean

One shape, in `models/shared/addressSchema.js`, used wherever somebody lives:

- `addressSchema` — the words alone: `line1`, `line2`, `area`, `landmark`,
  `city`, `district`, `state`, `postalCode`, `country` (default `India`).
  `landmark` is not decoration; in much of the country it is the only thing
  that finds a house.
- `placeSchema` — the same words plus `location` (a GeoJSON point),
  `locationSource` (`MANUAL` or `GEOCODED`) and `geocodedAt`.

| Where | Field | Shape |
|---|---|---|
| `schools` | `address` + top-level `location`, `locationSource` | text + point |
| `students` | `homeAddress` | `placeSchema`, `select: false` |
| `users` | `address` | `placeSchema`, `select: false` |

The school's point stays at the top of its document rather than inside
`address`: it predates the shared shape and every map in the product reads it
there. Moving it would be a destructive change for no gain.

`locationSource` is the whole rule. `MANUAL` means a person dropped the pin,
and nothing recomputes it — somebody who knows the gate is on the far side of
the compound outranks a geocoder. `GEOCODED` is re-derived only when the
address text actually changes. A geocoding key is optional; without one every
address is stored as text and simply has no point.

Points on a `placeSchema` are indexed `2dsphere` and sparse, because most
addresses have no point for most of a school's first week.

## Sensitive fields

Fields that could harm a child if disclosed are `select: false`, so a careless
`Student.find()` cannot sweep them into a list response. Reading them requires
an explicit opt-in, and that read is audited.

| Collection | Hidden by default |
|---|---|
| `students` | `medicalNotes`, `dateOfBirth`, `authorizedPickups`, `photoKey`, `homeAddress` |
| `buses` | `chassisNumber`, `engineNumber` |
| `drivers` | `licenceNumber` |
| `contractors` | `registrationNumber`, `taxId` |
| `users` | `passwordHash`, `googleSub`, `address` |

## Tenant scoping

`TenantRepository` (`backend/src/repositories/`) injects `schoolId` into every
query and *overwrites* any supplied by a caller. The only way across the
boundary is `.unscoped`, named so it stands out in a diff — if it appears in a
request-handling path, that is the bug.

## Data lifecycle

Assignments, audit logs, security logs and (from M4) boarding events are never
deleted by the application. Soft deletion via `isActive` is used for directory
records, so a bus referenced by last term's trips still resolves.
