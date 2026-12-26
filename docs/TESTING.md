# Testing Strategy

358 tests as of M9.4: 332 backend, 26 frontend, plus eight browser drivers.

```bash
npm run verify              # constants, roadmap, lint, both suites

# The drivers need the stack up, seeded, and both dev servers running.
npm run drive               # the core admin screens
npm run drive:admin         # trips, people and the platform plane
npm run drive:crew          # crew flow with a real offline leg
npm run drive:tracking      # live tracking and parent isolation
npm run drive:notifications # fan-out and per-recipient isolation
npm run drive:onboarding    # a real school, administrator and parent, created
npm run drive:journey       # the whole product, empty database to completed trip
npm run drive:theme         # dark mode, measured for contrast rather than eyeballed
```

`drive:journey` is the audit driver. Unlike the others it **does not stop at the first
failure** — each check records a `BUGS.md`-shaped row and the run continues, so one pass
produces the whole defect list. It writes `frontend/screenshots/journey/findings.md`.

`drive:onboarding` writes real records. Run it against a development database.

Tests run against the Docker MongoDB using a `school_bus_test` database
(ADR-016), so transactions behave exactly as they will in production. The stack
must be up: `docker compose up -d`.

## What is covered

| Area | File | Tests |
|---|---|---|
| Authentication, sessions, lockout | `tests/integration/auth.test.js` | 25 |
| Tenant isolation, RBAC, relationships | `tests/unit/tenancy.test.js` | 41 |
| Transport assignments, capacity, history | `tests/integration/assignments.test.js` | 24 |
| Trips, boarding, reconciliation, offline sync | `tests/integration/trips.test.js` | 43 |
| One-person vehicles: who may work the manifest | `tests/integration/crewMode.test.js` | 12 |
| GPS ingest, geofencing, deviation, rooms | `tests/integration/tracking.test.js` | 39 |
| Notifications, fan-out, recipients | `tests/integration/notifications.test.js` | 19 |
| Emergencies, acknowledgement, retention | `tests/integration/emergencies.test.js` | 21 |
| Parent directory, child links | `tests/integration/people.test.js` | 7 |
| Platform plane, schools, logs | `tests/integration/platform.test.js` | 36 |
| Teacher class scoping | `tests/integration/teacher.test.js` | 14 |
| Route deviations, crew vs office | `tests/integration/deviations.test.js` | 14 |
| Vehicle incidents, Workflow §3 | `tests/integration/incidents.test.js` | 31 |
| Error grouping, 4xx rule, client crashes | `tests/integration/errorLogs.test.js` | 27 |
| Reports, and the three data fixes under them | `tests/integration/reports.test.js` | ~29 |
| A school's own settings | `tests/integration/school.test.js` | 10 |
| Accounts, escalation, forced password change | `tests/integration/users.test.js` | 25 |
| Packages, subscriptions, entitlements, invoices | `tests/integration/billing.test.js` | 32 |
| The sale: request → quote → accept → invoice → pay → confirm | `tests/integration/sale.test.js` | 44 |
| The sale, **attacked** | `tests/integration/saleSecurity.test.js` | 68 |
| Bulk student import, and a hostile spreadsheet | `tests/integration/studentImport.test.js` | 43 |
| Platform broadcasts, and the tenant rule they were built around | `tests/integration/broadcast.test.js` | 34 |
| Cross-tenant analytics — the one place `schoolId` is correctly absent | `tests/integration/platformAnalytics.test.js` | 22 |
| Bulk school operations | `tests/integration/bulkOperations.test.js` | 14 |
| Web push subscriptions, with and without VAPID | `tests/integration/push.test.js` | 17 |
| Redaction | `tests/unit/redaction.test.js` | 12 |
| API client, refresh, error shape | `frontend/tests/apiClient.test.js` | 15 |
| Tab strip keyboard contract | `frontend/tests/tabs.test.jsx` | 7 |

## The tests that matter most

These exist because the product is about children's safety, not because
coverage demanded them.

- A trip cannot complete while a student is marked ONBOARD, and the override is
  recorded with who and why.
- The same `clientEventId` submitted three times — sequentially *and*
  concurrently — produces exactly one boarding event.
- Replaying a rotated refresh token revokes the whole family.
- A parent is refused another family's child, a school admin another school's
  bus, a driver the student manifest.
- `TRIP_COMPLETED → IN_TRANSIT` is rejected.
- No password, token, cookie or OTP reaches a log line.
- An off-route position with poor accuracy raises nothing; one sample off route
  raises nothing; only a sustained, accurate deviation does.
- A parent's socket cannot join another bus's room, and `/tracking/fleet`
  returns only their own children's buses.
- A school administrator is refused every `/platform` endpoint, even though they
  hold `school.view` inside their own school.
- A stack trace appears only on `/platform/error-logs/:errorId`, never in the list.
- The parent directory never carries another school's children, and never a
  password hash.
- No tenant-scoped route can create a `SYSTEM_ADMIN`, and no caller can create a
  role carrying an administrative permission they lack themselves.
- An account on an administrator-issued password is refused every route but the
  handful it needs to change that password — and the temporary password reaches
  no audit, security or error log.
- A crew member cannot resolve their own route deviation, and cannot give a reason for a
  trip they are not on.
- A school cannot lift its own suspension or grant itself a feature by PATCHing itself.
- A teacher reads only their own classes' children, a teacher with no classes reads
  none, and a principal who is not a teacher is unaffected.

## Three files that test an absence

Most of this suite asserts that a tenant boundary holds. Three of the newer
files assert something harder to see, and they are worth knowing about before
writing anything near them.

`platformAnalytics.test.js` covers the **only** aggregations in this product
that deliberately omit `schoolId`. An endpoint there that quietly scoped
itself to one school would still answer 200 with a chart that draws — the
numbers would simply be too small, and nothing would say so. So the tests come
in pairs: one proving tenants really are added together, one proving nobody
below the platform can call it.

`broadcast.test.js` covers a feature whose whole purpose is to cross a tenant
boundary, so most of it checks that the boundary survived: each school gets
its own announcement, the operator's current tenant is never the target, and
no document in `announcements` ends up without a `schoolId`. The target test
is the one named "does not write into the operator's own current tenant" — a
platform operator's `ctx.schoolId` is whichever school they last looked at,
and using it would write forty copies into one school while every "an
announcement was created" assertion still passed.

`bulkOperations.test.js` checks the **side effects** of a bulk change rather
than the status field, because the status field is the one thing a single
`updateMany` would get right. The audit row per school, the suspension
timestamp and the reason are what a school needs six months later, and they
are what a bulk shortcut would quietly drop.

## One suite written from the outside

`tests/integration/saleSecurity.test.js` is the only file here written as an
attacker rather than as a user, and the shape is worth copying for anything
that touches money or tenancy. Every test assumes a school administrator who
has read the JavaScript bundle, knows every endpoint and field name, holds a
valid token, and wants either a year of free service or a rival school's
invoices.

It is organised by what the attacker is trying to do, not by endpoint:

| | Asks |
|---|---|
| **Can a tenant promote itself?** | Reach `/platform`, confirm its own payment, mint an account holding `payment.confirm`, take a paid package as a trial by naming it one, race two trials or two requests at once. |
| **Can a tenant pay less than it owes?** | Send a price, a discount, a status or a school in the body; ask for a term the package is not sold on; ask for a withdrawn or private package; wait for the catalogue to drop and then accept an old quotation. |
| **Can a tenant see another tenant?** | Reach another school's quotation, invoice, payment or request by id, by header, by query parameter or by body field. |
| **The ones that are not about tenancy** | Replay, double-spend, operator objects where an id belongs, over-long input, a script tag, and whether the audit trail actually names who did what. |

Two conventions in it are deliberate and easy to get wrong:

**A 404 where you expect a 403.** A school reaching for another school's
invoice is told it does not exist, because "forbidden" confirms the id is
real. The tenant is applied **in the query** rather than checked after the
read, which is what makes the two cases indistinguishable — and several tests
assert the 404 specifically.

**Concurrency, not just sequence.** "Refuses the second one" and "refuses the
second one when both arrive at once" are different claims, and the second
found a real defect: two parallel confirmations both settled one payment,
because the check and the write were separate statements. Any test that
guards an invariant with a read-then-write fires four requests with
`Promise.all` and asserts exactly one succeeds.

## Why there is a browser layer

Four of the worst bugs in this repo passed every unit test and every build:

| Bug | What the tests saw |
|---|---|
| Dark mode rendered two table columns grey-on-grey | Green. The markup, the API and every assertion were identical — only the colour changed. `drive:theme` now measures the contrast ratio of every text node against the surface behind it. |
| Tailwind's preflight reset `margin` on `<dialog>`, so every modal rendered in the top-left corner | Green. The component mounted and the API was fine. |
| `normalizeError` ran twice, so every server error in the UI read "cannot reach the server" | Green. Both layers worked in isolation. |
| `/tracking/fleet` returned the whole fleet to parents | Green. No test asked what a *parent* received, and the UI filtered client-side. |
| A platform operator's sidebar offered eight screens that could only answer `TENANT_REQUIRED` | Green. Every endpoint behaved exactly as specified; nothing had asked what the navigation then *did* with a user who has no school. |
| A school quoted for the wrong package could neither withdraw the request nor raise another | Green. Every integration test creates its own school, so not one of them ever met a school that already had an open request. `drive:sale` runs against the seeded tenant twice and met it immediately. |
| Any parent could read any child's travel history | Green. `requireOwnChild` guarded the student *record* and not the child's *movements*, and no test asked what `/students/:id/attendance` did for a parent who did not own the child — because the roadmap filed it as a missing screen. Found by building the screen. |
| No bus ever reported its position from a real browser | Green. `BusDevice.platform` capped at 40 while the route allowed 60, so a crew phone sending `navigator.userAgent.slice(0, 60)` failed Mongoose after passing validation. Every enrolment test called the service directly and never sent a realistic string, so the service — which was never wrong — passed. `drive:incident` signs in as a caretaker in a real browser and hit it on the first run. |

A unit test asserts what you thought to ask. The browser drivers assert what a
person would actually meet, and they check payloads rather than pixels for
exactly the third case: a screen that *displays* one bus while *receiving*
twelve has already leaked every child's location to anyone who opens dev tools.

### Pointing a driver at a second stack

Every driver takes `APP_URL`, and `vite.config.js` takes `API_PROXY_TARGET`,
so a driver can be run against a rebuilt backend without stopping the one
somebody is using:

```bash
cd backend  && PORT=5056 CORS_ORIGINS=http://localhost:5181 node --env-file=.env server.js
cd frontend && API_PROXY_TARGET=http://localhost:5056 npx vite --port 5181 --strictPort
cd frontend && APP_URL=http://localhost:5181 npm run drive:sale
```

`CORS_ORIGINS` has to name the new port. Forgetting it produces "Origin not
allowed" on the sign-in, which is the first thing a driver does — and the
reason `drive:sale` retries its sign-in once and then reports what the page
actually said rather than a bare navigation timeout.

## Writing a test here

- Build two schools. Almost every security question in this product is a form of
  "can a user at school A reach something at school B", and one tenant cannot
  express it. `seedTwoSchools()` in `tests/helpers/fixtures.js`.
- Audit and security logs are written fire-and-forget on the request path, so
  assert on them with `waitForLogs()` rather than reading immediately.
- The suite lowers `PASSWORD_SCRYPT_COST` to 12. At the production cost of 16 a
  run takes over an hour and starves the event loop badly enough that MongoDB's
  heartbeat times out. `config/env.js` refuses the lowered value outside tests.
- Chassis numbers are unique platform-wide, so a fixture building a second
  school's fleet needs its own.

## Still to come

Load testing, dependency and OWASP review before launch (`docs/DEPLOYMENT.md`),
and E2E coverage of the workflows that arrive with later milestones —
complaints, announcements, subscriptions.
