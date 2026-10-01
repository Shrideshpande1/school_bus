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
/audit-logs
/error-logs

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

## Rate limits

| Scope | Window | Limit | Keyed by |
|---|---|---|---|
| API baseline | `RATE_LIMIT_WINDOW_MS` | `RATE_LIMIT_MAX` | user, else IP prefix |
| Auth routes | `RATE_LIMIT_WINDOW_MS` | `AUTH_RATE_LIMIT_MAX` | IP prefix + submitted email |
| GPS ingest | 60s | 240 | device id |
| Admin writes | 60s | 60 | user, else IP prefix |

Counters live in Redis so limits are per deployment, not per process. IPv6
addresses are collapsed to a /64 so one client cannot multiply its budget.
