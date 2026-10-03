# API Conventions

Base:
 /api/v1

## Response shape
Success:
{
  success: true,
  data: ...,
  meta: ...
}

Error:
{
  success: false,
  error: {
    code,
    message,
    correlationId,
    details
  }
}

Never expose stack traces to normal clients.

## Implemented endpoints

### Unauthenticated
| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | Liveness. Does not check dependencies. |
| GET | `/ready` | Readiness. 503 when MongoDB or Redis is unreachable. |
| GET | `/api/v1` | API identity and feature flags. |
| GET | `/api/v1/auth/config` | Whether to render the Google button. |
| POST | `/api/v1/auth/login` | Email and password. |
| POST | `/api/v1/auth/google` | Google ID token, verified server-side. |
| POST | `/api/v1/auth/refresh` | Rotates the refresh token. |
| POST | `/api/v1/auth/logout` | Ends the current session. |

### Authenticated
| Method | Path | Purpose |
|---|---|---|
| GET | `/api/v1/auth/me` | Principal, effective permissions, tenant. |
| GET | `/api/v1/auth/sessions` | Signed-in devices. |
| DELETE | `/api/v1/auth/sessions/:sessionId` | Revoke one device. |
| POST | `/api/v1/auth/logout-all` | Revoke every session, including live access tokens. |
| POST | `/api/v1/auth/change-password` | Changes the password and signs every session out. |

### Fleet — M3
| Method | Path | Permission |
|---|---|---|
| GET | `/contractors` | `contractor.view` |
| GET | `/contractors/:id` | `contractor.view` |
| POST | `/contractors` | `contractor.create` |
| PATCH | `/contractors/:id` | `contractor.update` |
| GET | `/buses` | `bus.view` |
| GET | `/buses/capacity` | `bus.view` |
| GET | `/buses/:id` | `bus.view` |
| GET | `/buses/:id/manifest` | `manifest.view` or `assignment.view` |
| POST | `/buses` | `bus.create` |
| PATCH | `/buses/:id` | `bus.update` |
| GET | `/devices` | `device.view` |
| POST | `/devices` | `device.register` |
| POST | `/devices/:id/revoke` | `device.revoke` |

### Transport — M3
| Method | Path | Permission |
|---|---|---|
| GET | `/routes` | `route.view` |
| GET | `/routes/:id` | `route.view` |
| POST | `/routes` | `route.create` |
| PATCH | `/routes/:id` | `route.update` |
| GET | `/routes/:routeId/stops` | `stop.view` |
| POST | `/routes/:routeId/stops` | `stop.create` |
| PUT | `/routes/:routeId/stops/order` | `stop.update` |
| PATCH | `/stops/:stopId` | `stop.update` |
| DELETE | `/stops/:stopId` | `stop.update` |
| POST | `/transport-assignments` | `assignment.create` |
| POST | `/transport-assignments/:id/end` | `assignment.update` |
| POST | `/transport-assignments/transfer` | `assignment.create` + `bus.assign` |
| GET | `/students/:id/transport-history` | `assignment.view` |

### People — M3
| Method | Path | Permission |
|---|---|---|
| GET | `/students` | `student.view` |
| GET | `/me/children` | `child.view` or `student.view` |
| GET | `/students/:id` | `student.view` or `child.view` + own-child check |
| POST | `/students` | `student.create` |
| PATCH | `/students/:id` | `student.update` |
| POST | `/students/:id/parents` | `student.update` + `parent.update` |
| DELETE | `/students/:id/parents/:parentUserId` | `student.update` + `parent.update` |
| GET/POST/PATCH | `/drivers`, `/drivers/:id` | `driver.*` |
| GET/POST/PATCH | `/caretakers`, `/caretakers/:id` | `caretaker.*` |
| GET/POST/PATCH | `/teachers`, `/teachers/:id` | `teacher.*` |
| GET/POST/PATCH | `/classes`, `/classes/:id` | `class.*` |
| GET | `/parents` | `parent.view` |
| GET | `/me/classes` | `class.view` + a Teacher record |
| GET | `/users`, `/users/:id` | `user.view` |
| POST | `/users` | `user.create` |
| PATCH | `/users/:id` | `user.update` |
| POST | `/users/:id/deactivate` | `user.deactivate` |
| POST | `/users/:id/reset-password` | `user.update` |

`/me/classes` is a teacher's own classes with each child's transport. Like
`/me/children` it takes **no identifier**, so a teacher cannot ask for another teacher's
class — there is nowhere to name one.

### Teachers are scoped by relationship

`docs/RBAC.md` has always said a teacher is confined to their own classes, and the data
supported it (`Teacher.assignments[].classId`, `SchoolClass.classTeacherId`, indexed) —
but nothing read it, so a teacher holding `student.view` could read every child in the
school. `teacherService.classScopeFor(ctx, principal)` now narrows `GET /students`,
`GET /students/:id` and `GET /classes`.

The narrowing signal is the **relationship on the principal**, never the role name:
a `staffId` that resolves to a Teacher record scopes; one that resolves to a Driver does
not. That keeps `if (role === 'TEACHER')` out of the call sites — which `CLAUDE.md`
forbids, and which would be wrong the first time somebody is both a teacher and a
transport manager.

Two details that matter:

- A student outside the teacher's classes answers **404, not 403**. Saying forbidden
  would confirm the record exists — the same reasoning `findByIdOrFail` already applies
  across tenants.
- `null` (not class-scoped) and `[]` (a teacher with no classes yet) are kept distinct.
  Collapsing them would hand a brand-new teacher the entire school on their first day.

`/users` is the accounts that can **sign in**, as opposed to the staff *records*
under `/drivers`, `/caretakers` and `/teachers`. A driver has both: a `Driver`
document holding their licence, and optionally a `User` that opens the crew app.
Most schools have people on the roster who never touch the product.

`/parents` is a read-only view of `/users` filtered to `PARENT`, with each one's
children resolved. It exists for the unlinked parent — an account with no
children receives no boarding notification at all and is otherwise discovered by
a complaint.

### Account creation rules

These are enforced in `userService`, not in the router, and are the reason it is
not a generated CRUD surface:

- **No password field.** The server generates a 14-character temporary password
  and returns it in the creation response **once**. It is hashed on arrival,
  `redact()` covers the field name, and it is not retrievable afterwards —
  `POST /users/:id/reset-password` issues a new one. An administrator who types
  the password picks a weak one and then knows it, which for a parent account
  means knowing how to watch somebody's child.
- **No `SYSTEM_ADMIN`.** The role is not expressible in the schema, and the
  service refuses it again.
- **No escalation.** A caller cannot create an account carrying an
  `ESCALATING_PERMISSIONS` entry they do not hold themselves. That set is
  explicit rather than a whole-role subset check, because roles are not a
  hierarchy: a `PARENT` holds `child.view` and a `DRIVER` holds
  `tracking.publish`, neither of which a `SCHOOL_ADMIN` has, and a school admin
  creating a driver is the ordinary case.
- **Links are verified against the caller's school.** A parent's children and a
  staff member's record must already be in it, or the request is a 404.
- Deactivating an account, resetting its password, or changing its role **ends
  every open session** for it. A removed staff member who can still read a
  student manifest for fifteen minutes is fifteen minutes too long.

### The forced password change

An account created this way is `PENDING_INVITE` with `mustChangePassword: true`.
It can sign in, and then nothing else: `requirePasswordChange` is mounted once in
`app.js` — not per router — and answers `PASSWORD_CHANGE_REQUIRED` (403) to
everything except `GET /auth/me`, `POST /auth/change-password`,
`POST /auth/refresh` and the two logout routes.

`mustChangePassword` is also on the user object in `/auth/login` and `/auth/me`,
so the client can route straight to the change screen rather than discovering it
by collecting a 403 on every request. That is a convenience; the middleware is
the enforcement.

`POST /auth/change-password` clears the flag, sets the status to `ACTIVE`, and —
as it does for a voluntary change — ends every session. The user signs in again
with the password they just chose. `PENDING_INVITE` is accepted by `login`,
`authenticate` **and `refresh`**: refusing it in `refresh` revoked the whole token
family, so reloading the page on the change screen signed the user out for good.

### Route deviations — M9.4

| Method | Path | Permission |
|---|---|---|
| GET | `/route-deviations` | `route_deviation.view` |
| GET | `/route-deviations/:id` | `route_deviation.view` |
| POST | `/route-deviations/:id/reason` | `route_deviation.create` |
| POST | `/route-deviations/:id/resolve` | `route_deviation.resolve` |
| GET | `/trips/:tripId/route-deviations` | either of the above |

The split is the design. `create` is the crew's — *why* the bus left its route —
and `resolve` is the office's, and the crew **cannot** resolve their own: a
self-certifying record is the one thing a bus off route with children aboard
must not produce. A reason moves the event to `AUTHORIZED`: explained, and still
waiting for somebody to agree. Giving one is further restricted to the crew
actually on that trip, by `staffId` against the trip's driver and caretaker.
Resolving requires a note — a safety record kept with no account of why is the
same as an open one nobody will reopen.

### A school's own record — M9.4

| Method | Path | Permission |
|---|---|---|
| GET | `/school` | `school.view` |
| PATCH | `/school` | `school.update` |

Takes no identifier: the school is the caller's own, which `resolveTenant`
derived from the principal — the same reason `/me/children` and `/me/classes`
take none.

`status`, `suspendedAt` and `suspendedReason` are absent from the schema **and**
the response, so a tenant cannot lift its own suspension by PATCHing itself and
the field never reaches a form that could send it back. `features` is absent
too: those flags are what a plan sells.

Nested objects merge rather than replace, so sending one setting does not reset
the other five to their defaults.

### Platform — M6

Mounted at `/platform`. Every route reads **across tenants**, so each carries
`requirePlatformScope` (the caller must hold `platform.cross_tenant`) on top of
its own permission, and `requireTenant` is deliberately absent. These are mounted
*before* the root-mounted routers in `routes/v1/index.js`: those apply
`requireTenant` at their own router level, which in Express runs for every path
under the mount, including paths they do not define.

| Method | Path | Permission |
|---|---|---|
| GET | `/platform/summary` | `platform.analytics.view` |
| POST | `/platform/schools` | `school.create` |
| GET | `/platform/schools` | `school.view` |
| PATCH | `/platform/schools/:schoolId` | `school.update` |
| GET | `/platform/schools/:schoolId` | `school.view` |
| PATCH | `/platform/schools/:schoolId/status` | `school.suspend` |
| GET | `/platform/error-logs` | `error_logs.view` |
| GET | `/platform/error-logs/:errorId` | `error_logs.view` |
| POST | `/platform/error-logs/:errorId/resolve` | `error_logs.view` |
| GET | `/platform/security-logs` | `security_logs.view` |
| GET | `/platform/audit-logs` | `audit.view` |

Two rules worth stating because they are easy to lose:

- **Stack traces are served from `/platform/error-logs/:errorId` only.** The list
  endpoint excludes them. A list carrying thousands of traces would be enormous
  and a far larger thing to have leaked by a client bug.
- **Suspending a school requires a reason** (`422` without one). It is recorded on
  the school and in the audit trail, and cleared on reinstatement. Suspension
  stops a tenant — including its parents' live tracking — so the record of why
  has to be made at the moment it is done.
- **`POST /platform/schools` creates the first administrator too**, in the same
  transaction, and returns that account's temporary password once. A school with
  nobody who can sign in is not a usable tenant, and a second step is one that
  gets forgotten — in the window between them the only way in would be another
  system admin working inside somebody else's school.
- **`PATCH /platform/schools/:schoolId` cannot change status.** It merges nested
  `settings` and `features` rather than replacing them, so sending one setting
  does not reset the other eleven to their defaults.

`GET /platform/security-logs?excludeAuthorized=true` drops the records written by
authorized platform access. An operator browsing a tenant writes one per request,
and leaving them in buries the attempts that mean something.

## Route groups (planned)
/auth
/schools
/users
/contractors
/buses
/devices
/drivers
/caretakers
/teachers
/classes
/students
/parents
/transport-assignments
/routes
/stops
/trips
/tracking
/incidents
/emergencies
/notifications
/announcements
/complaints
/documents
/reports
/subscriptions
/payments

## Middleware order
As implemented in `backend/src/app.js`:

```
requestContext      correlation ID, request logger
  -> helmet         security headers
  -> cors           strict origin allowlist, credentials enabled
  -> compression
  -> body parsers   size-limited
  -> cookieParser
  -> sanitize       strip Mongo operator keys from body/params/query
  -> optionalAuth   attaches req.user when a valid token is present; never rejects
  -> rateLimit      keyed per user when known, otherwise per IP prefix
  -> routes
       -> authenticate     who is this
       -> resolveTenant    which school (derived, never supplied)
       -> authorize        may they
       -> validate         is the input well-formed
       -> controller -> service -> repository/model
  -> notFoundHandler
  -> errorHandler   the only place a thrown value becomes a response
```

`optionalAuthenticate` runs ahead of the rate limiter purely so limits can be
keyed per user rather than per shared school-office IP. It swallows token
failures, because a client holding a stale access token still has to be able to
reach `/auth/refresh` to recover.

## API rules
- Validate body, params and query.
- Pagination is mandatory for large collections.
- Use allowlists for sortable/filterable fields.
- Never allow client-provided Mongo operators.
- Never return secrets/tokens.
- Use consistent HTTP status codes.
- Use idempotency keys for mobile event writes.
- Webhooks must be authenticated/verified.


## Authentication

Short-lived JWT access token in the response body, kept in memory by the client.
Rotating refresh token in an httpOnly cookie scoped to `/api/v1/auth`, so it is
not sent with ordinary API calls and JavaScript cannot read it.

```
POST /auth/login          -> { accessToken, expiresIn, user }  + Set-Cookie
POST /auth/refresh        -> { accessToken, expiresIn, user }  + Set-Cookie (new)
Authorization: Bearer <accessToken>
```

A refresh token presented twice means it was captured, so the whole family is
revoked and a CRITICAL security event is written. See `docs/SECURITY.md`.

## Tenant header

`SYSTEM_ADMIN` names a school with `x-school-id`. Every other role has its school
derived from the authenticated principal; supplying the header is only permitted
when it matches, and a mismatch is a `TENANT_MISMATCH` plus a security event.

A school id that no longer exists answers **`TENANT_NOT_FOUND` (404)**, not a
generic `NOT_FOUND`. The distinction is load-bearing: the frontend persists the
chosen school, that id can outlive the school, and every later request would
then fail — including the one that lists the schools. On this code the client
clears the stored id and retries once without it. It must not do that for a
plain 404, because a missing student is one too.

Authorized use is not silent either: every request carrying the header writes a
`CROSS_TENANT_ATTEMPT` record with `detail.authorized: true` and `LOW` severity,
which is what `excludeAuthorized` on the security log filters out.

The frontend sets the header from the school switcher in the portal header
(`modules/platform/SchoolSwitcher.jsx`), shown only to operators. Until one is
chosen, the tenant-scoped navigation groups are hidden — every one of their
screens would otherwise answer `TENANT_REQUIRED`.

## Rate limits

| Scope | Window | Limit | Keyed by |
|---|---|---|---|
| API baseline | `RATE_LIMIT_WINDOW_MS` | `RATE_LIMIT_MAX` | user, else IP prefix |
| Auth routes | `RATE_LIMIT_WINDOW_MS` | `AUTH_RATE_LIMIT_MAX` | IP prefix + submitted email |
| GPS ingest | 60s | 240 | device id |
| Admin writes | 60s | 60 | user, else IP prefix |

Counters live in Redis so limits are per deployment, not per process. IPv6
addresses are collapsed to a /64 so one client cannot multiply its budget.


## Conventions worth knowing

**Identifiers.** Resources are addressed by `publicId` (`BUS-7F3K9Q`,
`STU-8M2XT4`) rather than MongoDB ObjectId (ADR-017). Endpoints accept either,
so internal callers holding an ObjectId work unchanged.

**Coordinates.** The API speaks `{ lat, lng }`; GeoJSON `[lng, lat]` order is an
internal storage detail and never crosses the boundary.

**Literal paths before parameters.** `/buses/capacity` is declared before
`/buses/:id`, and `/me/children` before `/students/:id`. Express matches in
declaration order, so the reverse would route "capacity" as an id.

**Sensitive fields.** Hidden by default and returned only on an explicit
`?includeSensitive=true`, which is permission-checked and audited. A medical
note is not something to return because a list query happened to include it.

**Soft deletion.** `PATCH { isActive: false }`, not `DELETE`. An operational
record that vanishes takes its history with it, and a bus referenced by last
term's trips must still resolve. The one exception is `DELETE /stops/:stopId`,
which is refused while any child is assigned to that stop.

**Partial updates.** `PATCH` with only the changed fields. Immutable identity —
`chassisNumber`, `publicId`, `schoolId` — is stripped by the validators, so a
client that sends it is ignored rather than refused.
