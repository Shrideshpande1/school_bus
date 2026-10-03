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
| GPS ingest, geofencing, deviation, rooms | `tests/integration/tracking.test.js` | 39 |
| Notifications, fan-out, recipients | `tests/integration/notifications.test.js` | 19 |
| Emergencies, acknowledgement, retention | `tests/integration/emergencies.test.js` | 21 |
| Parent directory, child links | `tests/integration/people.test.js` | 7 |
| Platform plane, schools, logs | `tests/integration/platform.test.js` | 36 |
| Teacher class scoping | `tests/integration/teacher.test.js` | 14 |
| Route deviations, crew vs office | `tests/integration/deviations.test.js` | 14 |
| A school's own settings | `tests/integration/school.test.js` | 10 |
| Accounts, escalation, forced password change | `tests/integration/users.test.js` | 25 |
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

## Why there is a browser layer

Four of the worst bugs in this repo passed every unit test and every build:

| Bug | What the tests saw |
|---|---|
| Dark mode rendered two table columns grey-on-grey | Green. The markup, the API and every assertion were identical — only the colour changed. `drive:theme` now measures the contrast ratio of every text node against the surface behind it. |
| Tailwind's preflight reset `margin` on `<dialog>`, so every modal rendered in the top-left corner | Green. The component mounted and the API was fine. |
| `normalizeError` ran twice, so every server error in the UI read "cannot reach the server" | Green. Both layers worked in isolation. |
| `/tracking/fleet` returned the whole fleet to parents | Green. No test asked what a *parent* received, and the UI filtered client-side. |
| A platform operator's sidebar offered eight screens that could only answer `TENANT_REQUIRED` | Green. Every endpoint behaved exactly as specified; nothing had asked what the navigation then *did* with a user who has no school. |

A unit test asserts what you thought to ask. The browser drivers assert what a
person would actually meet, and they check payloads rather than pixels for
exactly the third case: a screen that *displays* one bus while *receiving*
twelve has already leaked every child's location to anyone who opens dev tools.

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
