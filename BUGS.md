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

### B-26 · High · A lapsed subscription enforced nothing — **fixed**
**Roadmap:** SA-26, SA-09

M11 shipped a subscription with an end date and a nightly sweep that noticed
it. **Nothing read either.** A school whose term ended a year ago carried on
enrolling students, adding buses and creating accounts, because the only thing
between a lapsed subscription and full use of the product was a notification
nobody had to open.

**Fixed in M22.** `services/accessService.js` decides what a school may do, and
`resolveTenant` applies it — beside the tenant resolution itself, for the same
reason `attachScope` lives there: a middleware of its own is one a new router
can be written without. Two states, `OPEN` and `RESTRICTED`, and no third:
reads, safety, a trip already running and `/billing` are never blocked, so a
lapsed school loses the ability to *grow* and nothing else. 14 tests.

---

### B-27 · High · A lapse locked the administrator out of the renewal screen — **fixed**
**Roadmap:** SA-26

The expiry sweep set `School.status = SUSPENDED` on `EXPIRY_ACTION.SUSPEND`, and
`authService.finishLogin` refuses a sign-in to any school that is not
operational. So the single account able to put it right — the school
administrator — could not sign in to the screen where they would have renewed.
A commercial lever that can only be released by a support call is not a lever.

Two concepts had been conflated. A **suspension** is a deliberate act by a
platform operator against a tenant, with a reason recorded. A **lapse** is an
unpaid invoice. They need different consequences.

**Fixed in M22.** The sweep marks the subscription `EXPIRED` and leaves the
tenant alone; `accessService` reads that and restricts writes. Sign-in, every
read, every safety action and any trip in progress are untouched. Two tests,
one of which signs in again after the sweep.

---

### B-28 · High · Two racing confirmations could both settle one payment — **fixed**
**Roadmap:** SA-25

`confirmPayment` read the row, checked its status and saved it. Two operators on
the same row — or one double-clicked button — both passed the check, and each
went on to settle the invoice and start a term.

**Fixed in M22.** The transition is the lock: `findOneAndUpdate` filtered on
`status: DECLARED`, so exactly one writer moves it and the rest are told it is
already done. The invoice's balance is **summed** from its confirmed payments
rather than incremented, which makes the credit idempotent by construction
rather than by remembering to guard it. Found by a test that fires four
confirmations at once and asserts exactly one succeeds.

---

### B-29 · High · A school's next subscription was refused after its last one lapsed — **fixed**
**Roadmap:** SA-24

`Subscription.liveFor` carries a unique sparse index, maintained by `save` and
by query middleware. The query half called `query.set('liveFor', undefined)`,
which **looks** like it removes the field and does not: the update is built and
the key is silently dropped, leaving the stale value in place. The expired row
kept occupying the unique index, so the school's *next* subscription hit a
duplicate key.

It surfaced three steps away, as a confirmed payment that started no term —
money taken and nothing delivered.

**Fixed in M22.** Both models write `$unset` explicitly in their update
middleware.

---

### B-30 · Medium · `Subscription`'s unique index did not say what its comment said — **fixed**
**Roadmap:** SA-08

`{ schoolId, status }` with a partial filter on `[TRIAL, ACTIVE]` constrains the
**pair**. It permitted one `TRIAL` and one `ACTIVE` at the same time — two
answers to "what may this school use", which is exactly what the comment above
it said must not happen. Nothing hit it, because `subscribe` retires the
previous subscription first, but the index was decoration rather than defence.

**Fixed in M22.** A unique sparse index on a single field that is the school
while the term is live and absent otherwise, which is the only shape that means
"one". The old index is kept — it is additive history and dropping it would need
a migration.

---

### B-31 · Medium · An expired quotation could still be accepted — **fixed**
**Roadmap:** SA-20

`Quotation.validUntil` was set on every quotation from M11 and read by nothing.
A school could sit on an offer for a year and then accept last year's price.

**Fixed in M22.** `acceptQuotation` refuses a lapsed one with
`QUOTATION_EXPIRED` and tells them to ask for a new quotation.

---

### B-32 · Medium · A confirmed payment could lose its activation with no way back — **fixed**
**Roadmap:** SA-25

If starting the term threw after the payment was confirmed, the confirmation
stood and the subscription did not exist. Retrying the confirmation answered
"already confirmed", so the school had paid and had no term and there was no
path forward that did not involve a database shell.

**Fixed in M22.** Activation is attempted inside a `try`, logged at error level
with the invoice number, and reported to the caller as `activationPending`;
`POST /platform/billing/requests/:id/activate` finishes the job and refuses
unless the invoice really is settled, so it is a repair rather than a second way
to be given a year.

---

### B-33 · Medium · A quoted request could not be withdrawn, and blocked every later one — **fixed**
**Roadmap:** SA-24

One open request per school is an invariant held by a unique index. Withdrawal
was allowed from `SUBMITTED` only — so a school that asked for the wrong package
and was quoted for it could neither withdraw that request nor raise another, and
was stuck until somebody at the platform rejected it on their behalf.

**Fixed in M22.** Withdrawal runs up to the moment of acceptance. After that
there is a purchase-order number and an invoice, and unpicking it is a
conversation rather than a button. Found by `npm run drive:sale`, not by a test:
every integration test creates its own school, so none of them ever met one that
already had an open request.

---

### B-40 · Medium · `Trip.delayMinutes` defaulted to zero and was never written — **fixed**
**Roadmap:** SC-18, TM-07

Declared on the schema since M1, written by nothing, and defaulted to **`0`**
rather than null. That second part is what made it a defect rather than dead
weight: a punctuality chart drawn over it would not have come back empty, it
would have drawn a flat line of perfect zeros across every trip the school had
ever run. An absent measurement reported as a perfect score is worse than no
chart, because somebody would have believed it.

**Fixed in M12.** Default is `null`, and `startTrip` writes it against a
`scheduledDepartureAt` frozen at creation. Signed, so an early departure reads
negative — a bus that leaves early strands a child who arrived at the printed
time, and clamping at zero would hide the worse of the two failures.

---

### B-41 · Medium · "HH:mm" timetable fields had no timezone handling — **fixed**
**Roadmap:** SC-18

`Route.morningStartTime`, `Route.afternoonStartTime` and `RouteStop`'s planned
times are wall-clock strings and mean nothing without a place. Nothing in the
backend had ever compared one to an instant, so the bug was latent — but the
first thing that did, punctuality reporting, would have read "07:30" as UTC
and made every Indian school's morning run appear five and a half hours late.
Consistently, which is exactly the kind of error a chart makes look like a
finding rather than a bug.

**Fixed in M12.** `utils/clock.js` resolves a wall-clock time in a named zone
through `Intl`, two-pass for DST. Any future arrival-delay work must go
through it rather than `new Date("...T07:30")`.

---

### B-42 · Low · Arrival punctuality is not computable — **open, by design**
**Roadmap:** SC-18

A trip stores only `lastStopArrivedAt`, overwritten at every stop, so there is
no per-stop actual to compare a per-stop planned time against. Departure delay
is therefore the only honest punctuality measure this product can report
today, and `/reports/punctuality` says so rather than inventing an arrival
figure from the one timestamp that survives.

Recording stop arrivals individually is a real piece of work, not an
oversight. Left open deliberately so that the next person who wants arrival
delay finds the reason rather than the gap.

---

### B-39 · Critical · Any parent could read any child's travel history — **fixed**
**Roadmap:** PA-06, PA-01

`GET /students/:id/attendance` was gated on
`authorizeAny(STUDENT_VIEW, CHILD_TRANSPORT_VIEW)`. Every parent holds
`child.transport.view`, and `attendanceService.studentHistory` scopes on
`schoolId` alone — so **any parent could read any child in their school**:
every boarding, every drop-off, every stop, every bus, every timestamp, by
walking student ids.

`CLAUDE.md` states the rule outright — *never expose a parent to
buses/students outside their authorized relationships* — and `PA-01` is built
on it. The guard already existed: `requireOwnChild` is applied to the student
*record* in `people.routes.js`. It was simply never applied to the child's
*movements*, which is the more sensitive of the two: a record says who a child
is, the history says where they are at half past seven every morning.

It survived because `PA-06` was filed as a missing **screen** — "the API is
reachable; no parent screen consumes it" — so nobody had looked at what the
API would do once something did consume it. Found while building that screen.

**Fixed in M12.** `requireOwnChild` on the route; staff still pass through on
`student.view`, bounded by the tenant as everywhere else. Four tests: a parent
reads their own child, is refused another family's with a 403, the refusal is
recorded as a `RELATIONSHIP_DENIED` security event rather than a bare 403, and
school staff are unaffected.

---

### B-44 · Low · A new literal route answered 422 for a request that was never invalid — **fixed**
**Roadmap:** SA-14

`PATCH /platform/schools/bulk-status` was first registered after
`PATCH /platform/schools/:schoolId`. Express matches on shape, so every bulk
request was taken by the `:schoolId` route with `schoolId: "bulk-status"`,
failed the object-id check, and came back **422 with a validation error** —
for a body that was perfectly valid.

Recorded although it never shipped, because of how it presents. A literal
path losing to a parameterised one usually surfaces as a 404, which reads as
"that endpoint does not exist" and sends you to the router. This one surfaces
as a validation error naming a field the client did not send, which reads as
a client bug and sends you to the payload. Seven tests failed on it and every
one of them pointed at the wrong place.

The fix is ordering, and the route now carries the reason in a comment so it
is not quietly moved back. Moving it also broke it a second way: the bulk
body schema had been built from `statusSchema`, a `const` declared beside the
single-school route further down the file, and a `const` cannot be read above
its own declaration. The schema is spelled out in full where it is used.

---

### B-38 · Critical · No bus ever reported its position from a real browser — **fixed**
**Roadmap:** CA-09, PL-05, SC-10, PA-02

`B-22` fixed the crew publisher and was marked done. It was still broken, and
the test suite could not see it.

`POST /tracking/device` validates `platform` at **60** characters.
`BusDevice.platform` was `maxlength: 40`. `useTrackingPublisher` sends
`navigator.userAgent.slice(0, 60)`. So a crew phone enrolling from any real
browser passed route validation, reached Mongoose, and failed there with a
422 the crew never saw — after which `authorizeFix` refused every subsequent
fix and the bus never moved on the parents' map.

**It survived because every enrolment test called `enrolForTrip` directly.**
The service was never wrong. Nobody had sent a realistic `platform` string
over the wire, so a field length two layers disagreed about worked in the
tests and nowhere else. Found by `npm run drive:incident`, which signs in as
a real caretaker in a real browser.

**Fixed in M21.** `BusDevice.platform` is 60, matching the route. The
regression test goes over HTTP with a genuine Chrome user agent and fails
against the old model with the same 422.

---

### B-43 · Low · A hover card on a bottom row opened off the screen — *fixed*
**Roadmap:** PL-29

`OrgFlowNode` opened the node hover card at the node's own top edge and gave it
no height limit. That is right for every node but the ones near the bottom of
the window: the card is several hundred pixels tall when the node has children
under it, so on the last row it began at the node and ran off the end of the
screen, with the part worth reading — the contact details and what is
underneath — below the fold and unreachable.

**Fixed.** The card is measured after its first paint and pulled back up by
however much it overhangs, in a `useLayoutEffect` so the correction happens
before the browser paints rather than as a visible jump; it is laid out but
hidden for that one frame. It is also capped at the window height and given a
column layout, so a node with forty children scrolls inside the card instead of
making a card taller than the screen. The horizontal flip near the right edge
was already there and is unchanged.

---

### B-37 · High · An interrupted rotation turned the next refresh into "theft" — **fixed**
**Roadmap:** PL-03

Found by triaging a dashboard alert: one CRITICAL `REFRESH_REUSE_DETECTED`,
which the overview screen correctly describes as what theft looks like. It was
not theft.

Retiring the presented refresh token and minting its replacement were **two
separate writes**. The first landed; the second did not, because the database
had stopped answering — the same outage left a `MongoServerSelectionError` on
`/auth/login` with a duration of 8.9 seconds. That left the family with its
token spent and **no successor**: the client never received a new cookie, so
it still held the old one.

Its next refresh was therefore a replay. `isToleratedReplay` forgives a replay
inside a thirty-second window **only if the family still has a live token** —
deliberately, so a stale replay cannot resurrect a signed-out family — and
this one had none. So a replay five seconds after the spend, well inside the
window, was recorded as CRITICAL theft, the family was revoked, and the user
was signed out of a site they were sitting in front of.

The evidence was in the family itself: two sessions, both `ROTATED`, no third.

**Fixed in M22.** The spend and the mint are one commit, through the existing
`inTransaction` helper, and `issueSession` takes a mongoose session so it can
join it. There are now only two outcomes and both are safe: either both writes
land, and a prompt replay finds the live successor and is forgiven; or neither
does, the presented token is still valid, and the client's retry works.

Three tests, one of which fails on the old code — it makes the mint throw and
asserts the presented token still works. Without the transaction that retry
answers `401`, which is precisely the alert that started this.

---

### B-36 · Medium · A quotation outlived the request it was raised against — **fixed**
**Roadmap:** SA-24, SA-20

Rejecting a request, or the school withdrawing one, left the linked quotation
at `SENT`. Three consequences, each worse than the last: the school was told
"you have a quotation waiting" for an offer that led nowhere; it was shown the
form to accept it; and accepting it **worked**, recording a purchase-order
number against an offer that could never become an invoice, because
`invoiceRequest` reads the request rather than the quotation.

**Fixed in M22**, in all three places it could have been fixed in one — because
only one of them holds against a stale browser tab:

- ending a request declines its `SENT` quotation (`retireQuotationFor`);
- `acceptQuotation` refuses when the request behind it is not `QUOTED`, which
  is the server-side guarantee;
- the school's Requests tab gates the form on the request's own status, so the
  control is not offered in the first place.

Found by `npm run drive:sale`, not by a test: every integration test builds its
own school, so none of them ever accumulated a dead quotation. Two tests now
cover it.

---

### B-34 · Low · The payment form offered yesterday as the date paid — **fixed**
**Roadmap:** SA-25

`new Date().toISOString().slice(0, 10)` is the UTC date. For an Indian school
after about half past five in the evening it is yesterday, and it was the
pre-filled default on "Date you paid" — a wrong value somebody would eventually
submit without reading.

**Fixed in M22.** The field is filled from the viewer's own calendar date.

---

### B-35 · Low · Two npm scripts the contract cited did not exist — **fixed**
**Roadmap:** —

`CLAUDE.md` and `ROADMAP.md` have both cited `npm run check:constants` and
`npm run check:roadmap` since M13. Neither existed. `ROADMAP.md` went further
and explained *why* the second one had to exist: "The counts above are generated
from the rows, not typed… they were wrong once, by hand, which is why."

**Fixed in M22.** Both are written. `check:constants` compares the backend and
frontend permission lists and asserts every permission belongs to at least one
role; `check:roadmap` recounts the summary table from the rows and prints the
corrected table on a mismatch. It found the table stale on its first run.

---

### B-22 · Critical · The crew device never publishes its position — **fixed**
**Roadmap:** CA-09, TM-04, SC-10

**Resolved.** The crew app now reports the bus position for as long as the trip
is on the road, and a bus moves on the parent's map without anyone tapping
anything.

Three things were missing, and all three had to land together — any one of them
alone still leaves the map frozen:

- **The publisher.** `hooks/useTrackingPublisher.js` posts a fix every five
  seconds while the trip is running, paired with `GPS_PING_INTERVAL_SECONDS`.
  It takes the fix from the screen's existing `useGeolocation` rather than
  opening a second `watchPosition` against the same battery, and it holds a
  screen wake lock — re-acquired on `visibilitychange`, because the browser
  drops it silently whenever the tab is backgrounded.
- **Device identity.** `modules/crew/device.js` mints and persists
  `sb_device_id`, the key `CrewManifestPage` had always read and nothing had
  ever written. Every attendance event until now shipped `deviceId: undefined`,
  which is the same root cause as B-24.
- **Self-enrolment.** `deviceService.enrolForTrip` lets the crew bind the phone
  they are holding to the bus they are on, gated on `tracking.publish` rather
  than the administrator's `device.register`. Without it the device id had to
  exist before `authorizeFix` would take a fix, and nobody could create one —
  so in practice no bus ever reported. The bus is read off the trip, never the
  request, and the caller must be that trip's recorded crew: a caretaker on
  another bus asking to enrol gets `NO_ACTIVE_ASSIGNMENT`.

Verified end to end against a running trip: a ping before enrolment is refused
with `DEVICE_NOT_REGISTERED`; after enrolment the parent's `/tracking/fleet`
shows that bus moving while the two other buses their children ride sit
`OFFLINE`; and four pings produced one `locationHistory` document, so the
sampling rule in `CLAUDE.md` still holds where it belongs, in the service.

**What is deliberately not queued.** A position is only worth the moment it
describes, so a fix produced out of signal is dropped rather than sent later —
unlike an attendance event, which is a fact about a child and goes to the
outbox. A queue here would replay a bus through streets it left ten minutes ago.

**Still open, both tracked under M14 and neither a tracking defect of its own:**
no service worker or PWA, so iOS still suspends the page when the phone locks
and the wake lock only narrows that window; and `POST /tracking/ping` has no
idempotency key, so a retried ping still double-counts against the history
sampler (`keys.idempotency` in `config/redis.js` remains dead code).

<details>
<summary>The original report</summary>

`ROADMAP.md` marks CA-09 ✅ and describes `useGeolocation` on `CrewTripPage` and
`CrewManifestPage` as publishing "over the tracking socket". Three things are
wrong with that sentence: nothing in `frontend/src` ever calls
`POST /tracking/ping`; `sockets/index.js` accepts only `watch:bus`,
`unwatch:bus`, `watch:trip`, `unwatch:trip` and has no tracking handler; and
ingest is by design HTTP, not socket (`docs/REALTIME.md:14`). The only client
that has ever published a fix is `backend/src/seed/simulator.js`.

`useGeolocation` is used in three crew screens, but only to *stamp* a location
onto something else — trip start/complete, an attendance event, an SOS. So a bus
moves on the live map only when the crew taps something, and goes dark between
taps. `jobs/gpsWatch.js` will therefore escalate to `STALE_ALERT` at two minutes
and `STALE_CRITICAL` at five on essentially every real trip, notifying school
staff each time.

The server half is built and tested (Redis live state, sampled history, geofence
and deviation detection, stale escalation). It has no production data source.

Also missing on the device end, and needed before a publisher would work:
- **Device identity.** `CrewManifestPage.jsx:106` reads
  `localStorage.getItem('sb_device_id')` and nothing in the repo ever writes
  that key, so attendance ships `deviceId: undefined`. Crew cannot register
  their own phone either — `DEVICE_REGISTER` is not in the `DRIVER` or
  `CARETAKER` permission sets.
- **No wake lock, service worker or PWA.** A browser suspends `watchPosition`
  when the tab is backgrounded or the phone locks, so a publisher added today
  would stop the moment the caretaker pockets the phone.
- **No offline queue for positions.** `modules/crew/outbox.js` is
  attendance-only; a fix produced out of signal is discarded.
- **No idempotency on `POST /tracking/ping`**, so a retried ping double-counts
  against the history sampler and re-runs geofence transitions. The
  `keys.idempotency` builder in `config/redis.js:192` is dead code.

</details>

---

### B-23 · Critical · Any parent could download any bus's GPS path — **fixed**
**Roadmap:** SC-10, PA-05

`GET /tracking/trips/:tripId/path` gated on `live_location.view`, which `PARENT`
holds (`roles.js:301`), and `locationService.tripPath` filtered on
`{schoolId, tripId}` alone. So a parent who learned any trip id could download
thirty days of any vehicle's movements — coordinates, speed and timestamps —
including buses none of their children have ever been on. Contractors could read
rival firms' trips by the same route.

Confirmed against the running stack before the fix: a parent whose children ride
BUS-001/002/003, and whose `/tracking/fleet` correctly returned exactly those
three, fetched BUS-008's full path and got 7 points and 1.81 km.

`PROGRESS.md:210` records the *identical* bug being found and fixed on
`/tracking/fleet`. The fix was applied to `fleetPositions` and not to
`tripPath`, and no test covered the second one.

**Fixed** by routing the read through `trackingService.tripPathFor`, which asks
the same `visibleBusIdsFor` question the live map asks — so there is now one
answer to "which buses may this person see", used everywhere it is asked. A trip
outside the caller's reach answers 404, not 403: that it exists is itself what
is being withheld. Six role-by-role tests added.

---

### B-24 · High · No device was ever recorded as having been heard from — **fixed**
**Roadmap:** SC-12, CO-07

`trackingService.js` called `deviceService.touchDevice(fix.deviceObjectId)` on
every ping, and the ping schema has never carried a `deviceObjectId` — the
device sends a `deviceId` string, and the ObjectId exists only on the record
`authorizeFix` resolves. The filter was therefore `{ _id: undefined }`.

Mongoose answers that with `matchedCount: 0` rather than matching everything, so
nothing was corrupted — but `lastSeenAt` and `lastLocationAt` were never written
on any device. Confirmed on the seeded school: 8 registered devices, 0 with
`lastSeenAt`. `deviceService.offlineDevices` filters on
`lastSeenAt < cutoff || lastSeenAt == null`, so **every registered device
reported as offline for ever**, feeding the Safety page's "offline devices"
panel and the contractor dashboard count.

**Fixed** by passing the device `authorizeFix` already resolved — it was in hand
three lines away and thrown out by the destructure. Three tests added, including
one asserting a neighbouring device is *not* stamped: the filter matched nothing
here, but an undefined id is one small change away from matching everything,
which on this collection would be a cross-tenant write.

---


### B-25 · Medium · A system admin could not read their own notifications — **fixed**
**Roadmap:** SA-01, PL-01

`GET /notifications/unread-count` answered `400 TENANT_REQUIRED` for a system
admin who had not chosen a school — so the notification bell in the admin shell
polled, failed and showed nothing, six times over a run of `drive:journey`.

Nothing in `notifications.routes.js` demands a tenant, and nothing should: a
notification belongs to a *person*, the inbox takes no identifier, and
`markRead` is filtered on `userId`. The 400 came from a router that does not
define the path. `fleetRoutes`, `transportRoutes` and the rest are mounted at
`'/'` and each applies `requireTenant` at its own `router.use`, which in Express
runs for **every** path under the mount. `/notifications` was mounted after
them, so their guard ran first.

`routes/v1/index.js` already documents this exact trap twice — it is why
`/platform` and `/org-chart` are mounted ahead of the root routers. Notifications
are the third path that is meaningful without a school and were not on that
list.

**Fixed** by moving the mount up beside the other two — and, because moving it
is only half the answer, by spreading `authenticate, resolveTenant, authorize`
into each of the four routes instead of `router.use()`. The first attempt kept
the `router.use()` and broke `orgChart.test.js > writes exactly one security log
for one cross-tenant request`: a router mounted at `'/'` runs its `use()`
middleware for *every* path in the API, so `resolveTenant` ran twice and wrote
two cross-tenant audit rows per request. `orgChart.routes.js` had already paid
for that lesson and says so at length; this router now has the same shape.

Four tests added at the HTTP layer, since mount order is invisible from the
router's own file. One asserts `/buses` *still* answers `TENANT_REQUIRED`, so
the guard is not quietly weakened by a later reshuffle.

---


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

### B-21 · Low · A row card nested a button inside a button — *fixed*
**Roadmap:** PL-24

`DataTable`'s phone card wrapped every row in a `<button>`, and made it
`disabled` when the table had no row click. On the error log — the one table
whose actions are not hidden on a phone — that put an enabled action button
inside a disabled one: invalid HTML, and React says so.

Caught by `drive:admin`, which treats a console error as a finding.

**Fixed.** The card is a button only when there is something to click, and an
ordinary `<div>` otherwise. The row action on a phone now works rather than
sitting inside a disabled control.

---

### B-20 · Low · A toolbar `<select>` clipped its own descenders — *fixed*
**Roadmap:** PL-21

The compact toolbar variant appended `py-0` to a class string that already had
`py-1.5`. Tailwind resolves that by **stylesheet order, not string order**, so
the form padding won: 6px top and bottom inside a 26px control, around 12px
text. "Any status" rendered as "Anv status".

**Fixed** by making density a parameter of `controlClasses` rather than an
override appended by the caller, so the two paddings never both exist. The
general lesson is worth keeping: a Tailwind "override" that leaves the original
class in place is a coin flip.

---

### B-19 · Medium · `?isActive=false` returned active records — *fixed*
**Roadmap:** PL-22

`GET /routes` validated `isActive` with `z.coerce.boolean()`. Coercion reads any
non-empty string as true, so `"false"` parsed to `true` — and `validate`
replaces `req.query` with what it parsed, so the service never saw the original.
Asking for inactive routes returned active ones.

Found while giving every table a filter: the first filter wired up was the one
that already existed, and it was wrong.

**Fixed.** `z.enum(['true', 'false'])` with `asBoolean` doing the conversion, as
every other boolean filter in the codebase already did. Covered by
`backend/tests/integration/people.test.js`, which asserts the inactive filter
returns the inactive record and not the active one.

---

### B-18 · Medium · No row could create a crew login — *fixed*
**Roadmap:** SC-09

`StaffTab` read a `loginRole` prop to decide whether to offer "create a sign-in
for this person", and no caller ever passed one. So the action never rendered on
any row, for any directory, and `CreateLoginDrawer` — which exists, works, and is
wired to `userService.createAccount` — was unreachable from the staff
directories. A school had to create crew logins through the parents screen or not
at all.

Invisible to the drivers because they checked for the *create staff* button,
which is a different control with a similar name.

**Fixed.** The three directories declare their role (`DRIVER`, `CARETAKER`,
`TEACHER`). The server already refused anything else — `assertCanGrantRole` is
unchanged — so this only restores the way in.

---

### B-17 · Medium · `ShieldCheck` was used and never imported — *fixed*
**Roadmap:** PL-24

Introduced and caught in the same pass, but worth recording for what it says
about the safety net: a component referenced in JSX but never imported is a
blank screen at runtime and **silent at build time**. `vite build` succeeded and
`eslint` passed.

`no-undef` was not enabled; enabling it does not help either, because `<Foo />`
is a `JSXIdentifier` that the base rule does not resolve. Catching this class of
bug needs `eslint-plugin-react`'s `react/jsx-no-undef`, which is not installed.

**Fixed** the instance, and `no-undef` is now on for the identifiers it *can*
see. The JSX gap is noted in `eslint.config.js` and is worth closing with the
plugin.

---

### B-16 · High · Users were signed out while still using the site — *fixed*
**Roadmap:** AU-04

Reported: *"user shouldn't be auto log out… sometimes I am using the site and go
to another page and come back, and it redirects to the login page."*

Two independent causes, both of which look like an idle timeout and neither of
which is one — there is no idle timer anywhere in the product.

**Refresh-token rotation met a browser.** Strict single-use assumes one client
per token family, and a browser is not one. Two tabs — or one tab waking beside
a freshly opened one — restore the same session from the same cookie. One wins
the rotation; the other arrives holding a token spent milliseconds earlier.
`authService.refresh` read that as a replay, and a replay is theft: it revoked
the entire family, signing the user out of every tab at once. The reuse
detection was not wrong, it simply could not tell a race from a thief.

Made worse by the client: `restoreSession` posted to `/auth/refresh` directly
rather than through the single-flight guard in `api/client.js`, so a reload that
also hit a 401 raced *itself* within one tab.

**A failed connection was read as a failed session.** `restoreSession.rejected`
went to `unauthenticated` whatever the cause, so a laptop waking before its
network, an API restart or a dropped tunnel all discarded a session that was
probably fine and presented a login form — on the strength of no answer at all.

**Fixed.** Four changes:

- A bounded grace window (`REFRESH_REUSE_GRACE_SECONDS`, default 30) in which a
  spent token mints a *sibling* session in the same family rather than revoking
  it. Three conditions, all required: inside the window, the family still has a
  live token, and the token has not already been forgiven five times — the cap
  claimed atomically so a burst cannot slip past. A thief exfiltrates and
  replays later than the window, so detection keeps its teeth exactly where it
  matters, and the tolerated case is recorded as its own LOW security event
  rather than a CRITICAL one.
  - A sibling, deliberately, not a rotation of the winner's session: rotating
    the winner would spend a token its tab is still holding, and the logout
    would simply arrive fifteen minutes later instead.
  - Tolerance requires a *live* token in the family, so a replay cannot undo an
    explicit sign-out or an earlier reuse revocation.
- `restoreSession` now goes through the single-flight `refreshAccessToken()`.
- A transient restore failure (`status: 0`) retries with backoff and then holds
  the session in a new `unreachable` state, which renders a retry rather than a
  login form, and recovers by itself on `online` and on a tab becoming visible.
- `REFRESH_REUSE_GRACE_SECONDS=0` restores strict single-use.

Covered by four tests in `backend/tests/integration/auth.test.js` (the race, the
LOW event, the replay cap, and a sign-out that a replay must not undo) and by
`npm run drive:session`, which does it in a real browser with two real tabs. The
theft tests now backdate `usedAt` past the window, because a test for theft has
to look like theft.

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
