# Build Progress

Living tracker for the School Bus Management SaaS build. Updated at every milestone
boundary. See `CLAUDE.md` for the coding contract and `docs/` for domain detail.

**Current scope:** vertical slice from authentication through live GPS tracking
(context-pack Phases 1–4). Deferred work is listed at the bottom.

| Milestone | Status |
|---|---|
| M0 — Workspace & infrastructure | ✅ Done |
| M1 — Backend foundation | ✅ Done |
| M2 — Frontend shell & auth | 🟡 In progress |
| M3 — Core domain & admin CRUD | ⬜ Not started |
| M4 — Trips, boarding & reconciliation | ⬜ Not started |
| M5 — Realtime GPS & live tracking | ⬜ Not started |
| M6 — Seed, verify & document | ⬜ Not started |

Legend: ⬜ not started · 🟡 in progress · ✅ done

---

## M0 — Workspace & infrastructure

- [x] Git repository initialised
- [x] `.gitignore`, `.gitattributes`, `.editorconfig`, `.nvmrc`
- [x] Docs promoted to repo root (`CLAUDE.md`, `AGENTS.md`, `docs/`)
- [x] `README.md` written
- [x] `PROGRESS.md` created
- [x] `docker-compose.yml` — MongoDB replica set + Redis + mongo-express
- [x] Stack verified healthy, `rs.status()` reports PRIMARY
- [x] `CLAUDE.md` extended with repo layout and run commands

## M1 — Backend foundation

- [x] Project scaffold, scripts, ESLint
- [x] `config/env.js` — fail-fast schema validation of every variable
- [x] MongoDB + Redis connections with retry/backoff
- [x] Pino logger with redaction allowlist (`docs/SECURITY.md`)
- [x] `AppError` + typed error codes, response envelope
- [x] Middleware chain: requestId → helmet → CORS → sanitize → rate limit →
      authenticate → resolveTenant → authorize → validate → errorHandler
- [x] RBAC: 73 permissions, role→permission map, `authorize()` / `authorizeAny()`
- [x] Relationship guards: `requireOwnChild`, `requireOwnContractor`
- [x] Tenant resolution with cross-tenant detection and security logging
- [x] Auth: scrypt local, Google ID token verification, rotating refresh with
      reuse detection, session/device management, lockout
- [x] Models: users, schools, sessions, auditLogs, securityLogs, errorLogs
- [x] `/health` and `/ready`
- [x] Tests: 78 passing — tenant isolation, RBAC, refresh rotation, redaction
- [x] Docs: `RBAC.md`, `SECURITY.md`, `API.md`, `DECISIONS.md`

### Bugs the tests caught
| Issue | Why it mattered |
|---|---|
| `sparse` unique index on `googleSub` with `default: null` | A sparse index skips missing values, not nulls — the second user at any school collided. |
| Inline GeoJSON `type` default | Wrote `{type:'Point'}` with no coordinates; the 2dsphere index rejected every insert. Fixed with a shared point subdocument. |
| `iat` second-precision vs `tokensValidFrom` | A token minted in the same second as a password change looked stale, signing the user out of the session they just created. |
| `auth` matched as a substring | Redacted `authorized`, which would have hidden the authorized-pickup-person record. |
| scrypt at production cost in tests | A 74-minute suite that starved the event loop until MongoDB's heartbeat timed out. |

## M2 — Frontend shell & auth

- [ ] Vite + React + Tailwind v4 scaffold
- [ ] `components/ui` kit
- [ ] Layouts: Admin, Crew, Parent, Public
- [ ] Router with `ProtectedRoute` / `RequirePermission`
- [ ] Axios client with single-flight silent refresh
- [ ] Login (email/password + optional Google), profile, sessions, 403/404
- [ ] Role-aware post-login redirect

## M3 — Core domain & admin CRUD

- [ ] Contractors, buses, bus devices
- [ ] Drivers, caretakers, teachers
- [ ] Classes, sections, students, parents
- [ ] Routes and route stops (GeoJSON + geofence radius)
- [ ] Transport assignments with effective-dating
- [ ] Capacity and assignment-history business rules
- [ ] Admin UI for all of the above
- [ ] Docs: `DATABASE.md`, `API.md`

## M4 — Trips, boarding & reconciliation

- [ ] Trip model and guarded state machine
- [ ] Trip student manifest from active assignments
- [ ] Pre-trip vehicle checklist gate
- [ ] Boarding / offboarding events with `clientEventId` idempotency
- [ ] End-trip reconciliation with blocking safety check
- [ ] Offline batch sync endpoint
- [ ] Crew PWA screens with offline outbox
- [ ] Docs: `WORKFLOWS.md`

## M5 — Realtime GPS & live tracking

- [ ] Tracking ingest with active-assignment validation
- [ ] Redis current-location state
- [ ] Sampled history worker (never every tick)
- [ ] Socket.IO authenticated handshake + server-side room authorization
- [ ] Stop geofence events
- [ ] Route deviation detection with grace period
- [ ] Stale-GPS escalation watcher
- [ ] NotificationService + BullMQ fan-out
- [ ] Live fleet dashboard, bus detail, parent live map
- [ ] Docs: `REALTIME.md`, `API.md`

## M6 — Seed, verify & document

- [ ] Demo seeder: XYZ Public School, 2 contractors, 8 buses, 4 routes, ~120 students
- [ ] GPS simulator script
- [ ] Full manual end-to-end acceptance run
- [ ] Final docs pass

---

## Deferred to a later plan

Contractor self-service portal · vehicle and driver document expiry · complaints ·
announcements · reports and analytics · subscriptions, plans, payments and feature
flags · public marketing site and SEO · SMS/WhatsApp channels · QR/OTP pickup
verification.

The data model is designed so these drop in without reshaping the core.
