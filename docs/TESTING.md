# Testing Strategy

199 tests as of M6: 184 backend, 15 frontend, plus three browser drivers.

```bash
npm run verify          # constants, lint, both suites
npm run drive           # admin screens in a browser
npm run drive:crew      # crew flow with a real offline leg
npm run drive:tracking  # live tracking and parent isolation
```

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
| Redaction | `tests/unit/redaction.test.js` | 12 |
| API client, refresh, error shape | `frontend/tests/apiClient.test.js` | 15 |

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

## Why there is a browser layer

Three of the worst bugs in this repo passed every unit test and every build:

| Bug | What the tests saw |
|---|---|
| Tailwind's preflight reset `margin` on `<dialog>`, so every modal rendered in the top-left corner | Green. The component mounted and the API was fine. |
| `normalizeError` ran twice, so every server error in the UI read "cannot reach the server" | Green. Both layers worked in isolation. |
| `/tracking/fleet` returned the whole fleet to parents | Green. No test asked what a *parent* received, and the UI filtered client-side. |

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
