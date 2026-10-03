# Known defects

Open defects and flaws, severity-ordered. `ROADMAP.md` tracks what is *not built*; this
file tracks what is built and wrong.

| Severity | Meaning |
|---|---|
| **Critical** | Child-safety consequence, or a data leak across tenants |
| **High** | Blocks a core flow, or a role cannot do its job |
| **Medium** | Wrong, with a workaround |
| **Low** | Cosmetic or latent — no user hits it today |

Rows cite `ROADMAP.md` IDs where there is a matching capability.

`npm run drive:journey` builds a school from nothing in a real browser and writes its
findings to `frontend/screenshots/journey/findings.md` in this table's shape. It does not
stop at the first failure, so one run produces the whole list. Its last pass confirmed
B-02 through B-05 independently, and found nothing that is not recorded here.

---

## Open





### B-07 · Medium · Error messages and stack traces skip redaction
**Roadmap:** SA-07

`errorHandler` runs `redact()` over `safeParams`, `safeQuery` and `safeBody` — but stores
`message`, `stack` and `causeMessage` raw.

This is not theoretical. A Mongo duplicate-key error reads
`E11000 duplicate key error collection: schoolbus.users index: email_1 dup key: { email: "parent@example.com" }`.
`errorHandler.normalize()` is deliberately careful never to echo that to the client — the
file's own header says so — **and then the storage path writes it verbatim.** A parent's
email address lands in `errorLogs`. Mongoose `ValidationError` concatenates every failing
path's message and has the same shape of problem.

*Fix:* a value-pattern `redactMessage()` alongside the existing key-based `redact()`,
preserving structure (`… index: email_1 dup key: [REDACTED]` stays diagnostic). **M10.**

---

### B-08 · Medium · Reading a production stack trace is not audited
**Roadmap:** SA-07

`GET /platform/error-logs/:errorId` is the only endpoint that serves a stack, correctly
behind `ERROR_LOGS_VIEW` + `platform.cross_tenant`. But the read is not **recorded** —
and a System Admin reading production stacks across tenants is exactly the cross-tenant
read this product audits everywhere else. `studentService.getStudent` with
`includeSensitive` sets the precedent: permitted, and written down.

*Fix:* `recordAudit` on the stack-serving endpoint. **M10.**

---

### B-09 · Medium · Errors outside the HTTP chain are invisible
**Roadmap:** SA-07

`errorHandler` is the only writer of `errorLogs`, so anything that does not pass through
Express is lost:

- **Frontend crashes** — no `ErrorBoundary`, no `window.onerror`, no
  `unhandledrejection` handler, no ingest endpoint. `RouteErrorPage` displays the error
  and discards it.
- **BullMQ job failures** — `worker.on('failed')` only calls `log.error`.
- **Socket.IO handler throws** — `socket.on` does not await, so an async handler that
  rejects is an unhandled rejection.
- **`enqueueNotification` failures** — deliberately swallowed so a boarding never fails
  (correct), but therefore silent: a dead queue means parents are not being told their
  child boarded, and nothing records it.
- **`uncaughtException` / `unhandledRejection`** — logged, never persisted.

*Fix:* a `captureError(err, context)` entry point with adapters per source. **M10.**

---

### B-10 · Low · `errorLogs` has no retention policy
**Roadmap:** SA-07

`LocationHistory`, `Session` and `Notification` all carry TTL indexes.
`errorLogs` does not, and grows forever.

*Fix:* per-document `expiresAt`, longer for HIGH/CRITICAL. **M10.**

---

### B-11 · Low · Three `ErrorLog` fields are always undefined
**Roadmap:** SA-07

`module`, `controller` and `service` are on the schema and read by `persistError` from
its `meta` argument, which `errorHandler` never supplies.
`docs/ERROR_LOGGING.md` documents them as part of the contract.

*Fix:* replace with `source` (`API | CLIENT | JOB | SOCKET | PROCESS`) plus
`originFile`/`originLine`, which are derivable for free. **M10.**

---

### B-12 · Low · The frontend never sends a correlation ID
**Roadmap:** SA-07

`requestContext` honours an inbound `x-correlation-id` and validates it against log
injection; CORS lists it in `allowedHeaders`; the frontend renders the returned one as
"Reference: …". But the request interceptor in `api/client.js` sets only `Authorization`
and `x-school-id`, so the id is only ever server-generated and only ever travels one way.
A multi-request user flow cannot be stitched together, and a client-side crash report
could not be tied to the request that caused it.

*Fix:* generate and send one per request. **M10.**

---

### B-13 · Low · Nothing tests that an error is ever recorded
**Roadmap:** SA-07

Every error-log test seeds `ErrorLog.create()` directly. No test asserts that
`errorHandler` writes a row at all, so the persistence rule could be deleted and the
suite would stay green.

*Fix:* an integration test that throws from a route and asserts the record. **M10.**

---

### B-14 · Low · `toServiceDate()` floors in UTC
**Roadmap:** PL-01

`toServiceDate()` does `d.setUTCHours(0,0,0,0)`. For a school west of UTC, a 23:00 local
trip is filed under the next service date. Invisible today because every tenant is
Asia/Kolkata (UTC+5:30); it bites the first tenant that is not.

*Fix:* floor in the school's own timezone. Needs a migration, so it is its own change.
**Not scheduled** — raise before onboarding a non-IST school.

---

## Fixed

### B-02 · Medium · Route deviations cannot be seen or resolved — *fixed*
**Roadmap:** SC-16, CA-07

`RouteDeviationEvent` is an orphan: written by `geofenceService`, read only as a count by
`dashboardService`, and **exposed by no route at all**. `route_deviation.view`,
`.create` and `.resolve` are granted to four roles and enforced nowhere.

So `docs/WORKFLOWS.md §4` stops after step 3. A caretaker cannot give a reason; an
administrator cannot resolve one; the operations dashboard shows "2 buses off route with
no reason given" and clicking through leads nowhere.


**Fixed in M9.4.** `RouteDeviationEvent` now has a router. The crew gives a one-tap
reason from `DEVIATION_REASON` (defined in M5, used by nothing until now), which moves the
event to AUTHORIZED — *explained*, not closed. An administrator then signs it off with a
required note.

The split is deliberate: `route_deviation.create` is the crew's, `route_deviation.resolve`
is the office's, and the crew explicitly **cannot** resolve their own. A self-certifying
record is the one thing a bus off route with children aboard must not produce. The reason
is further restricted to the crew actually on that trip, resolved by `staffId` against the
trip's driver and caretaker — the same check `trackingService` already makes. 14 tests.
---

### B-05 · Medium · School settings and feature flags are unreachable — *fixed*
**Roadmap:** SA-03, SC-13

`School.settings` has six fields that change real behaviour —
`requireVehicleChecklist`, `stopApproachMinutes`, `notifyParentsOnDeviation`,
`reconciliationOverrideRequiresAdmin`, `locationRetentionDays`,
`notifyOnStopApproach` — and `School.features` has six more. `PATCH
/platform/schools/:schoolId` accepts both. **No UI exposes either**, and a school admin
has no settings screen at all, despite holding `school.update`.

Worse: **nothing in the backend ever reads `School.features`.** Six flags that do
nothing.


**Fixed in M9.4.** `GET`/`PATCH /school` — tenant-scoped, taking no identifier, since
`resolveTenant` supplies it. A `SettingsPage` where each field says what it *does*:
"reconciliation override requires admin" is a field name, and the person changing it is
deciding who may complete a trip with a child unaccounted for.

`status` and `slug` are absent from the schema and the response, so a tenant cannot lift
its own suspension by PATCHing itself. `features` is absent too — the flags are what a
plan sells, and a school switching on `advancedReports` for itself would be helping itself
to it. 10 tests, including both of those.
---

### B-03 · Medium · A school admin cannot create a trip — *fixed*
**Roadmap:** SC-11

`POST /trips` exists and is permissioned (`trip.create`). No screen calls it, and
`frontend/src/api/resources.js` has no `trips` module at all — `TripsPage` calls
`api.get` directly and is read-only. Trips therefore exist only via
`npm run seed:trip`.

*Expected:* create trips for a date from the Trips screen — per bus, or for the whole
fleet at once.

**Fixed in M9.3.** `CreateTripsDrawer` creates one run per bus for a date and a
direction, with the fleet pre-selected and each bus pre-filled with the route it usually
runs — the common case is "create today", not "create today for bus three". There is no
bulk endpoint, so it is several calls reported **per bus**, the same contract the offline
attendance sync uses: one bad row must not lose the other seven. A trip that already
exists is a *skip*, not a failure — the unique index on
`{schoolId, busId, serviceDate, tripType}` is what makes a duplicate morning run
impossible, and reporting that as an error would mislead. Verified in a browser: eight
trips created from an empty day.

---

### B-04 · Medium · Devices cannot be registered or revoked from the UI — *fixed*
**Roadmap:** SC-12

`POST /devices` and `POST /devices/:id/revoke` exist. `SafetyPage` consumes only
`GET /tracking/devices/offline`, so the only device information in the product is a list
of the ones that have gone quiet. A school cannot enrol a new phone or revoke a lost one
without calling the API directly — and a lost crew phone is a device that can still
publish GPS for a bus full of children.

**Fixed in M9.3.** `BusDevicesDrawer`, reached from a Devices action on each bus row —
scoped to the bus because that is the question being asked, and because `tracking/ping`
checks the device is registered *to that bus* before accepting a fix. Revoking is
confirmed and keeps the record, since the positions it already reported are part of those
trips' history. Verified in a browser: registered and revoked.

---

### B-15 · High · A stale active school locked a System Admin out — *fixed*
**Roadmap:** SA-05

Reported: signing in as `ops@platform.test` answered **"School was not found."**

`x-school-id` is persisted in `sessionStorage` so a System Admin stays in the
tenant they were working in across a reload. That id can outlive the school —
deleted, or the database reseeded under a browser with the tab still open. Every
later request then carried an id the server refused, **including the request that
lists the schools**, so the one control that could have fixed it was itself
broken. There was no way out but clearing storage by hand.

Caused by `npm run seed -- --fresh` during M9, which drops the database.

**Fixed.** Two halves, and the split is the point:

- The server now answers `TENANT_NOT_FOUND` (404) rather than a generic
  `NOT_FOUND`, so a client can tell *"your stored tenant is stale"* from *"that
  student is not here"*.
- The API client clears the stored id and retries once on that code. The retry
  goes out with no tenant header, which for a System Admin is the platform
  plane — exactly where they can pick a school again.

Keyed on the code, never the 404 alone: a missing student is also a 404 and must
not drop the tenant. Four tests in `frontend/tests/apiClient.test.js` cover
healing, the single retry, the missing-record case, and the no-header case.

---

### B-01 · High · The teacher role was broken on arrival
**Roadmap:** TE-01, TE-02

Two faults that compound.

`router/homePath.js` sends `TEACHER` to `/dashboard`. That is the only ungated route in
`frontend/src/router/index.jsx`, and its only data call is `GET /dashboard/operations`,
which `dashboard.routes.js` protects with `authorize(P.TRIP_VIEW)`. A teacher holds
exactly four permissions — `class.view`, `student.view`, `manifest.view`,
`notification.view` — so the call 403s and they land on an error state. Their sidebar
filters down to a broken Dashboard and Students. **There is no teacher screen anywhere in
`frontend/src/modules/`.**

Separately, `docs/RBAC.md` promises the teacher is scoped to "own classes", and the data
model supports it — `Teacher.assignments[].classId`, `SchoolClass.classTeacherId`, and an
index `{schoolId: 1, 'assignments.classId': 1}`. No query uses any of it, so
**a teacher can read every student in the school.** Not a tenant leak, but a broken
promise and a real over-exposure of children's records.

*Reproduce:* sign in as `sharma@xyzschool.test` → 403 on the dashboard; open `/students`
→ all 120 students.

*Expected:* a teacher lands on a screen built for them, showing their own classes and
those children's transport status, and `GET /students` returns only their classes'
children.

**Fixed in M9.** `teacherService.classScopeFor()` resolves a principal's classes from
their `staffId` — a relationship signal, not a role name, so `contractorScope`'s pattern
holds and no call site gains an `if (role === …)`. `listStudents`, `getStudent` and the
class list apply it; a child outside the teacher's classes answers *not found* rather
than *forbidden*, because saying forbidden would confirm the record exists. A new
`GET /me/classes` and `MyClassesPage` give the teacher somewhere to land, and
`/dashboard` is now permission-gated so no role can be sent to a screen it cannot read.
`null` (not a teacher) and `[]` (a teacher with no classes) are kept distinct — collapsing
them would hand a new teacher the whole school. 14 tests in
`tests/integration/teacher.test.js`.

---

---

### B-06 · Medium · The staff↔user link was written in one direction by the app
**Roadmap:** SC-09

`userService.createAccount()` sets `User.staffId` but never the reverse
`Driver.userId` / `Caretaker.userId` / `Teacher.userId`. The seeder *does* set them
(`seed/index.js:311,327,342`). So a login created through the UI leaves the staff
record's `userId` null while a seeded one has it.

Latent today — `trackingService` scopes crew by `req.user.staffId`, the direction that is
written. But `Teacher.userId` carries a unique partial index, and the B-01 teacher
scoping needs exactly that lookup, so the inconsistency becomes live the moment that
lands. `studentService.linkParent` is the precedent: both sides together, in one
transaction, or not at all.

**Fixed in M9.** `linkStaffRecord()` writes the reverse link in both `createAccount` and
`updateAccount`, and releases the previous holder first — `userId` carries a unique
partial index, so moving a login between staff records has to free the old one. Two tests
in `tests/integration/users.test.js`.

---
