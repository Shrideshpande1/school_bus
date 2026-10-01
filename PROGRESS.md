# Build Progress

Living tracker for the School Bus Management SaaS build. Updated at every milestone
boundary. See `CLAUDE.md` for the coding contract and `docs/` for domain detail.

**Current scope:** vertical slice from authentication through live GPS tracking
(context-pack Phases 1–4). Deferred work is listed at the bottom.

| Milestone | Status |
|---|---|
| M0 — Workspace & infrastructure | ✅ Done |
| M1 — Backend foundation | ✅ Done |
| M2 — Frontend shell & auth | ✅ Done |
| M3 — Core domain & admin CRUD | ✅ Done |
| M4 — Trips, boarding & reconciliation | 🟡 Next |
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

- [x] Vite 6 + React 19 + Tailwind v4 scaffold
- [x] Design tokens as CSS theme; status colour always paired with a label
- [x] `components/ui` kit — Button (incl. 56px crew size), Field/Input/Select,
      Card/StatCard, Modal/ConfirmDialog on native `<dialog>`, Alert, Badge,
      StatusBadge, EmptyState, LoadingState, ErrorState, ToastRegion
- [x] Three layouts: desk portal (sidebar), crew (bottom tabs, always-visible SOS),
      parent (mobile-first)
- [x] Router with `RequireAuth`, `RequireGuest`, `RequirePermission`, role landing
- [x] Axios client with single-flight silent refresh and normalized errors
- [x] `authSlice` + `usePermission`; access token held in memory, never in storage
- [x] Login (email/password + optional Google via GIS), profile, device list,
      change password, 403/404/route-error pages
- [x] Demo seeder — XYZ Public School and one account per role
- [x] `scripts/check-constants.mjs` fails CI if backend and frontend vocabularies drift
- [x] Tests: 12 passing, covering single-flight refresh and error normalization

### Verified end to end
Signed in through the Vite proxy as caretaker, driver, parent and platform
operator:
- Refresh token arrives httpOnly, scoped to `/api/v1/auth`, absent from the body.
- Caretaker holds `student.board`; **driver does not** — the safety separation.
- Parent holds exactly six family-scoped permissions.
- Refresh rotates; replaying the retired token revokes the whole family.
- A school user naming another school gets `TENANT_MISMATCH` + a HIGH security log.
- A platform operator naming a school gets it, logged as authorized.

### Bugs caught
| Issue | Why it mattered |
|---|---|
| `/auth/me` returned a null tenant and school | The header would have rendered without a school name, and the UI had no tenant to operate in. `resolveTenant` was never mounted on the route. |
| `optionalAuthenticate` rejected expired tokens | It runs before the rate limiter, so a stale token would have blocked the very `/auth/refresh` call needed to recover. |

## M3 — Core domain & admin CRUD

- [x] Contractors, buses, bus devices
- [x] Drivers, caretakers, teachers
- [x] Classes with embedded sections, students
- [x] Routes and route stops (GeoJSON + geofence radius + drawn path)
- [x] Transport assignments with effective-dating
- [x] `TenantRepository` — injects `schoolId` into every query, overwrites any supplied
- [x] CRUD factory so 11 collections share one audited implementation
- [x] Business rules: ownership/contractor agreement, capacity, stop sequencing,
      stop removal blocked while assigned, contractor-scoped fleet access
- [x] 38 endpoints across fleet, transport and people
- [x] Admin UI: buses, contractors, routes + stop editor, students + assignment
- [x] `DataTable` — search, pagination, and stacked cards on phones
- [x] Playwright driver (`npm run drive`) walking the admin screens
- [x] Docs: `DATABASE.md`, `API.md`

### Verified in a real browser
`npm run drive` signs in as the seeded admin and walks every admin screen,
capturing 10 screenshots. Latest run: all headings render, the bus form shows
and hides the contractor field with ownership, an empty submit produces three
validation messages, no console errors, no failed requests, no 5xx, and no
horizontal scroll at 390px.

### Verified against the running API
A parent sees only their own child; listing students returns `FORBIDDEN`,
reading another family's child returns `RELATIONSHIP_REQUIRED`, creating a bus
returns `FORBIDDEN`. Chassis numbers never appear in list responses. Stop
insertion shifts later stops down; reordering rewrites the whole sequence; a
partial reorder is refused.

### Bugs caught
| Issue | Why it mattered |
|---|---|
| `Route.path` repeated the inline-GeoJSON-default trap | Every route insert failed once a 2dsphere index existed. Fixed once, in the shared geo module. |
| "In force at T" filtered on `status === ACTIVE` | Made every historical date return nothing, defeating effective dating. |
| Multi-document `create()` in a session needs `ordered: true` | The breakdown transfer failed entirely. |
| Assignment response returned the pre-write seat count | A UI would have shown a seat that was no longer free. |
| Tailwind preflight resets `margin` on `<dialog>` | Every modal rendered in the top-left corner instead of centred. Only visible in a browser. |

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
