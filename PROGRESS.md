# Build Progress

Living tracker for the School Bus Management SaaS build. Updated at every milestone
boundary. See `CLAUDE.md` for the coding contract and `docs/` for domain detail.

**Scope delivered:** the vertical slice from authentication through live GPS
tracking (context-pack Phases 1–4), complete and verified in a browser.
Deferred work is listed at the bottom.

**1,213 tests** — 1,118 backend, 95 frontend — plus eight Playwright drivers that
walk the live application in a real browser. `npm run verify` for the suites;
`npm run drive*` for the drivers, which need the stack up and seeded.

| Milestone | Status |
|---|---|
| M0 — Workspace & infrastructure | ✅ Done |
| M1 — Backend foundation | ✅ Done |
| M2 — Frontend shell & auth | ✅ Done |
| M3 — Core domain & admin CRUD | ✅ Done |
| M4 — Trips, boarding & reconciliation | ✅ Done |
| M5 — Realtime GPS & live tracking | ✅ Done |
| M6 — Seed, verify & document | ✅ Done |
| M7 — Trips, people & platform screens | ✅ Done |
| M8 — Onboarding: schools and accounts | ✅ Done |
| M9 — Audit: the roadmap, the bug list, and the teacher | ✅ Done |
| M9.1 — Restyle to the shared design language | ✅ Done |
| M9.2 — Drawers, table controls, density | ✅ Done |
| M9.3 — Trips, devices, the top-nav shell | ✅ Done |
| M9.4 — Deviations and school settings | ✅ Done |
| M23 — Ask: a conversational layer over the CRM | ✅ Done |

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
- A system admin naming a school gets it, logged as authorized.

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

- [x] `Trip` with a guarded state machine and an embedded timeline
- [x] `TripStudent` manifest, frozen from the assignments in force on the day
- [x] `AttendanceEvent` — one immutable collection for board/offboard/absent
- [x] Pre-trip vehicle checklist gate (driver only), notes required on failures
- [x] Idempotent attendance writes keyed on a device-generated `clientEventId`
- [x] End-of-trip reconciliation that **blocks** completion, with an audited override
- [x] Offline batch sync with a per-event result
- [x] Crew PWA: trip, checklist, manifest, IndexedDB outbox
- [x] `npm run seed:trip` — dev reset so the crew flow is repeatable
- [x] `npm run drive:crew` — Playwright driver including a real offline leg
- [x] 43 trip tests, 145 backend in total

### Verified in a real browser, on a phone viewport
`npm run drive:crew` signs in as the **driver**, completes the nine-item vehicle
check, hands over to the **caretaker**, starts the trip, boards a child online,
then **goes offline**, boards another, and comes back online:

- the row updates instantly while offline — the child is already on the bus
- the event is durably written to IndexedDB (verified by reading the store)
- the queue drains to zero on reconnect, with no duplicate event
- ending the trip with children aboard is refused, naming them, and telling the
  caretaker only an administrator can override

### Bugs caught
| Issue | Why it mattered |
|---|---|
| `normalizeError` ran twice | The interceptor rejects with a normalized error and the hooks normalized again — so **every** server error in the UI read "cannot reach the server", including the reconciliation block a caretaker must act on. |
| `useMutation` and StrictMode | The cleanup set `mounted = false` and the remount never reset it, so any button starting a mutation spun forever after the server answered. |
| Manifest built at UTC midnight | An assignment made that morning fell outside the window, so the child was enrolled for transport and missing from the manifest — exactly the error that leaves someone at a stop. |
| Idempotency check ran after the manifest check | Three concurrent retries of one tap reported `STUDENT_ALREADY_ONBOARD` instead of collapsing into one event. |
| Caretaker offered the vehicle check | It is a driver permission; the button led straight to a 403. |
| Filter chip and row action shared a name | A screen reader announced two identical "On board" buttons doing different things. |

## M5 — Realtime GPS & live tracking

- [x] `POST /tracking/ping` — registered device + active trip + crew-on-this-trip
- [x] Redis current position with TTL; `SET NX EX` sampling to `locationHistory`
- [x] TTL index on history, so retention is enforced by the database
- [x] Socket.IO with authenticated handshake and server-side room authorization
- [x] Stop geofences: approaching / at / left, each emitted once
- [x] Route deviation behind three gates — accuracy, distance, duration
- [x] GPS health escalation, re-aged client-side so a dead device visibly goes stale
- [x] `MapView` abstraction: Google when keyed, Leaflet/OSM otherwise
- [x] Live fleet map, ordered by what needs attention
- [x] Parent live map — their own child's bus only
- [x] GPS simulator driving the real HTTP API (`npm run simulate`)
- [x] Route-level code splitting: main bundle 557kB → 405kB
- [x] 39 tracking tests, 184 backend in total
- [x] Docs: `REALTIME.md`

### Verified in a real browser
`npm run drive:tracking` opens the admin fleet map and a parent's phone-sized
view at once while the simulator drives a trip:

- the socket connects and the bus marker moves within 12 seconds
- geofence events fire in order — approaching Barshi Road, arrived at Barshi Road
- the parent's browser receives **exactly one** bus id, checked by reading the
  network and websocket payloads rather than the rendered page

### The bug that mattered
`GET /tracking/fleet` was gated on `live_location.view` — which parents hold,
because they need it for their own child's bus. Every parent was being handed
the whole fleet. It passed every backend test, because no test asked what a
*parent* got back, and it was invisible on screen because the UI filtered to one
bus client-side.

The browser check caught it by inspecting payloads instead of pixels. Scoping
now happens inside the service, so no future route can reintroduce it, and five
unit tests pin the per-role answer.

### Also caught
| Issue | Why it mattered |
|---|---|
| Trip public ids counted per school, indexed globally | The second school's first trip each day would collide. Now unique per school, with a retry for the count-then-insert race. |
| Parent saw "your assigned stop" | Assignments returned ids, not names. Population is now opt-in, so internal callers that compare ids are unaffected. |

## M6 — Seed, verify & document

- [x] Full demo tenant: XYZ Public School, 2 contractors, 8 buses, 4 routes,
      120 students, 36 parent accounts, a login for every crew member
- [x] Real Latur coordinates, so routes follow actual roads and geofences sit on
      real junctions
- [x] The family from the brief: one parent, three children, three buses
- [x] `npm run seed:trip -- --start` — a trip per bus, balanced manifests
- [x] `npm run simulate` — drives the fleet through the real HTTP API
- [x] Three browser drivers (`npm run drive`, `drive:crew`, `drive:tracking`)
- [x] Docs: `README.md`, `TESTING.md`, `DECISIONS.md`

### The demo, end to end
```
docker compose up -d
npm run seed
npm run seed:trip -- --start
npm run simulate -- --speed 4
```
Eight buses move across a map of Latur, stop arrivals appear as they happen, and
a parent signed in beside it sees only their own three children's buses.

### Bugs caught
| Issue | Why it mattered |
|---|---|
| Trip sequence derived by counting | Seeding eight trips at once aborted a transaction. Retrying inside one does not work — a duplicate key poisons the session. Now an atomic counter claimed before the transaction (ADR-020). |
| Seeder filled the first bus on each route to capacity | Correct behaviour from `assignStudent`, but it left half the fleet empty — not how a school balances a route. |
| Only one crew member had a login | Seven of eight buses could not report a position, because ingest requires the reporter to be crew on the trip. A seed that demonstrates a broken fleet demonstrates nothing. |
| Fleet map left a band of white | The bus list column grows with the fleet; a fixed map height only looked right with one bus. |
| Simulator walked legs with a stale length | It subtracted the *first* leg's length repeatedly, so a bus crossed its route in a handful of ticks. |
| `--deviate` raised nothing at high speed | Correct behaviour — the run finished before the 180s grace period. The simulator now measures the real route and says so, rather than letting someone conclude the detector is broken. |

### Acceptance run
Against a live stack, all passing:

| Check | Result |
|---|---|
| MongoDB replica set PRIMARY, `/ready` green | ✅ |
| Cross-tenant read refused + HIGH security log | `TENANT_MISMATCH` |
| Parent listing students | `FORBIDDEN` |
| Parent fleet positions | 3 of 8 buses — their own children's |
| Driver holds `student.board` | `false` (holds `trip.start`) |
| Triple-tapped boarding | 3 requests, 1 event stored |
| Completing with a child aboard | `RECONCILIATION_INCOMPLETE`, names them |
| Caretaker override | `FORBIDDEN` |
| Admin override | Completed, reason recorded permanently |
| Restarting a completed trip | `INVALID_TRIP_TRANSITION` |
| Route deviation at 0.6× | 508 m off route, raised after 185s |

---

## M7 — Trips, people & the platform plane

The last three placeholder routes, replaced with real screens. The admin portal
no longer has a "arriving in M‑something" page anywhere in it, and
`modules/dashboard/Placeholders.jsx` is gone.

- [x] **Trips** — a filterable list by service date and status, and a detail view
      that is really an audit trail: expected vs boarded vs dropped off vs absent,
      the vehicle checklist with any failed items, the student manifest, the stop
      timeline, and the reconciliation banner naming the override and its reason
- [x] **People** — drivers, caretakers, teachers, classes and parents behind one
      tab strip, each tab gated by its own permission. Compliance expiry dates are
      the point of the staff tabs: an expired licence is flagged red on the list
      and a month's warning is amber
- [x] **Platform** — the system-admin plane: tenants and usage, the school list
      with suspension, the error log, the security log and the cross-tenant audit
      trail
- [x] `GET /parents` — the directory the navigation had been promising. Read-only,
      with each parent's linked children, so an unlinked account is visible
- [x] `/platform/*` — nine endpoints behind `requirePlatformScope`
- [x] A school switcher for system admins, with the tenant-scoped navigation
      hidden until one is chosen
- [x] `components/ui/Tabs.jsx` — the WAI-ARIA tab pattern, keyboard contract tested
- [x] 35 new backend tests, 7 new frontend tests, a fifth browser driver (`npm run drive:admin`)
- [x] Docs: `API.md`

### Bugs caught
| Issue | Why it mattered |
|---|---|
| `/platform/*` returned `TENANT_REQUIRED` for everything | `fleet`, `transport`, `people` and `trips` are mounted at `/` and apply `requireTenant` at their own router level — which in Express runs for **every** path under the mount, not just the ones they define. So the platform router, mounted after them, never saw a request without a tenant already demanded of it. The whole plane was unreachable in production and the integration test is what found it. Now mounted before them, with a comment saying why. |
| The operator's navigation offered eight screens that could not load | A `SYSTEM_ADMIN` belongs to no school, so `/buses`, `/students` and the rest answered "this endpoint requires a school". The switcher fixes the cause; the nav now hides `tenantScoped` groups until a school is chosen. |
| The security log buried real attempts under the reader's own footprints | Browsing a tenant as an operator writes one authorized `CROSS_TENANT_ATTEMPT` per request. Sixteen screens of self-generated rows, and the one genuine attempt on page four. The tab now defaults to "attempts only" (`excludeAuthorized`). |
| Duplicate `tripId` index on `EmergencyEvent` | Declared both as `index: true` and again with `schema.index()`, so Mongoose warned on every boot — the same class of mistake as the `Notification.occurredAt` TTL collision in M5. |
| `DescriptionItem` took `value`, not `children` | Nine call sites rendered an em dash instead of the field. A build and a lint both pass on that. |

### Verified in a browser
`node scripts/drive-admin-screens.mjs` — 16 screenshots, no console errors, no
5xx, no 403 on a screen the role is meant to see.

| Check | Result |
|---|---|
| Trip detail renders the manifest | ✅ |
| Every People tab loads its panel | ✅ |
| Contractor field appears only for a contractor-employed driver | ✅ |
| Empty driver form surfaces validation | 2 messages |
| School admin reaching `/platform` | redirected to `/forbidden` |
| Tenant screens hidden before a school is chosen | ✅ |
| Operator loads `/buses` after choosing one | 8 buses |
| Horizontal scroll at 390px | none |

---

## M8 — Onboarding: schools and accounts

A gap, not a deferral. There was no HTTP route to create a school or **any** user
account — `createUser` existed in `authService` with a comment saying it was for
"the seeder and admin user management", and only the seeder ever called it. On a
fresh deployment a system admin could sign in, see an empty platform, and do
nothing; `npm run seed` was the only way to populate the product.

The permission model already described the right division and needed no change:
SYSTEM_ADMIN holds `school.create`, SCHOOL_ADMIN holds `user.create` and
`parent.create`, matching `PRODUCT.md`. A system admin picks up parent creation
inside any tenant through the school switcher.

- [x] `POST /platform/schools` — creates the tenant **and its first
      administrator** in one transaction. A school nobody can sign in to is not a
      usable tenant, and a second step is one that gets forgotten
- [x] `PATCH /platform/schools/:id` — profile, settings and features, merged
      rather than replaced; status stays on its own permission
- [x] `/users` — list, create, update, deactivate, reset password
- [x] Server-generated temporary passwords, returned once and never retrievable
- [x] `mustChangePassword` + `requirePasswordChange`, mounted once in `app.js`
- [x] `ESCALATING_PERMISSIONS` and the guard that reads it
- [x] UI: "Add school" with its first admin, a creatable Parents tab with a
      child picker, "Create login" on any staff row, and the one-time password
      dialog all three share
- [x] `ChangePasswordRequired` — rendered instead of the app, not redirected to
- [x] 34 new backend tests, a sixth browser driver
- [x] Docs: `API.md`, `RBAC.md`, `SECURITY.md`

### Why the password is generated, not typed
An administrator who types a parent's password picks a weak one and then knows
it — which, for a parent account, means knowing how to watch somebody's child.
The server generates 14 characters, returns them once, and the account can do
nothing at all until the person it belongs to has replaced them.

### Bugs caught
| Issue | Why it mattered |
|---|---|
| `refresh` refused `PENDING_INVITE` **and revoked the whole token family** | Reloading the page on the change-password screen signed the new user out permanently. It is the most likely thing a new user does, and the browser driver is what found it — the backend tests all held one session in memory and never reloaded. |
| Changing the password signed the user straight out with no explanation | Correct behaviour (a password change ends every session, as on the profile screen) meeting a screen that assumed otherwise. The screen now says so and asks them to sign in with what they just chose, rather than the rule being bent for one case. |
| The first escalation guard compared whole permission sets | A SCHOOL_ADMIN could not create a PARENT, because a PARENT holds `child.view` and they do not. Roles are not a hierarchy; the guard now compares an explicit `ESCALATING_PERMISSIONS` set. |
| The driver's first "API refuses a gated session" check passed for the wrong reason | It fetched from the page, which carries only the cookie, so it earned a plain 401 and would have passed with the gate removed entirely. It now signs in from Node and asserts on `PASSWORD_CHANGE_REQUIRED` specifically. |

### Verified in a browser
`npm run drive:onboarding` — creates a real school, administrator and parent:

| Check | Result |
|---|---|
| Short name suggested from the school name | ✅ |
| School created, temporary password shown once | 14 characters |
| New administrator lands on the password gate | ✅ |
| A gated token reaching `/buses` | 403 `PASSWORD_CHANGE_REQUIRED` |
| Reloading on `/buses` while gated | still gated, session intact |
| The temporary password after the change | refused |
| Signing in with the chosen password | reaches the portal |
| Parent created by that administrator | listed, flagged "No children linked" |
| Parent signs in, clears the gate, reads their children | HTTP 200 |
| The seeded school's children in that payload | none |

---

## M9 — Audit: the roadmap, the bug list, and the teacher

The first milestone of the M9–M14 plan, and deliberately not a feature. Before plans,
analytics and announcements go on top, find out what is already holed.

- [x] **`ROADMAP.md`** — every capability in the specification pack, grouped by the role
      that uses it, each marked done / partial / pending / deferred with the file path or
      the reason. Stable IDs, so bug rows and commits can cite them
- [x] **`BUGS.md`** — fourteen defects, severity-ordered, with reproduction and expected
      behaviour
- [x] **`npm run drive:journey`** — a System Admin creates a school, its administrator
      builds it from nothing, and every seeded role signs in. It **does not stop at the
      first failure**: each check records a `BUGS.md`-shaped row and the run continues,
      so one pass produces the whole list rather than its first item
- [x] The teacher role fixed, both halves (`B-01`)
- [x] The staff↔account link written in both directions (`B-06`)
- [x] "Platform operator" → "System Admin" throughout the UI and the prose
- [x] 16 new backend tests · docs: `API.md`, `RBAC.md`

### The teacher was the find
Signing in as a teacher landed on `/dashboard` — the only ungated route in the router —
whose only data call requires `trip.view`. A teacher holds four permissions and that is
not one of them, so they arrived at a 403 with nowhere else to go, and no teacher screen
existed anywhere. Separately, `docs/RBAC.md` promised they were scoped to "own classes"
and the model supported it (`Teacher.assignments[].classId`, `SchoolClass.classTeacherId`,
indexed) — but **no query read any of it, so a teacher could read every child in the
school.** Not a tenant leak; a broken promise and a real over-exposure of children's
records.

The fix is the third access-control layer this product already uses twice. The narrowing
signal is a relationship on the principal, never the role name — a `staffId` resolving to
a Teacher record scopes, one resolving to a Driver does not — so no call site gained an
`if (role === …)`, which `CLAUDE.md` forbids and which would break the first time
somebody is both a teacher and a transport manager.

Two details worth keeping:

- A child outside the teacher's classes answers **404, not 403**. Forbidden would confirm
  the record exists — the reasoning `findByIdOrFail` already applies across tenants.
- `null` (not class-scoped) and `[]` (a teacher with no classes yet) stay distinct.
  Collapsing them hands a brand-new teacher the whole school on their first day.

### Bugs caught
| Issue | Why it mattered |
|---|---|
| The teacher role, both halves | Above. A whole role was unusable and over-privileged at the same time. |
| `userService` wrote `User.staffId` but never `Driver.userId` | The seeder wrote both, so a seeded login and a UI-created one differed. Latent until the teacher scope started resolving through exactly that link — then it would have been a teacher who could see nothing. `userId` carries a unique partial index, so moving a login between staff records must release the old holder, which the fix does. |
| The journey driver shared one browser context across roles | The second sign-in inherited the first role's refresh cookie, so `/login` redirected away before rendering and the run hung. A driver bug, but the kind that makes an audit report a false failure. |
| My own class list crushed every name to "Ta…" at 390px | Found by reading the driver's screenshot, not by any assertion. One flex row at every width squeezed the name column — useless on the device a teacher actually holds. |

### What the audit found
`drive:journey` confirmed four open defects independently and found nothing that was not
already recorded. All four are about a capability that exists in the API and has no
screen: creating a trip (`B-03`), registering a device (`B-04`), reviewing a route
deviation (`B-02`), and changing the school's own settings (`B-05`).

| Check | Result |
|---|---|
| System Admin creates a school, admin signs in | ✅ |
| Contractor, bus, route, class, student, crew, parents — create actions present | ✅ |
| Create today's trips from the UI | ❌ `B-03` |
| Register a device from the UI | ❌ `B-04` |
| Review a route deviation | ❌ `B-02` |
| School settings screen | ❌ `B-05` |
| Teacher lands on `/my-classes` | ✅ |
| Caretaker and driver land on `/crew` | ✅ |
| Parent lands on `/family` | ✅ |
| Teacher sees 2 classes of 6, 36 students of 120 | ✅ |

---

## M9.1 — Restyle to the shared design language

The product now follows `soft-tracker`'s `UI_GUIDELINES.md`: periwinkle primary,
compact desk scale, notched input labels, grey sticky table headings with zebra rows,
small radii, dark sidebar, 4px gradient scrollbars, Lucide icons, em dashes for empty
values — and dark mode.

Thirteen kit components and four shells changed; **no screen was touched for styling**.
Every screen imports from `components/ui/index.js`, so the whole product inherited it.
That is the payoff of the barrel, and the reason the next restyle will be the same size.

- [x] Tokens rewritten in `styles/index.css` — the reference's palette expressed as
      Tailwind v4 `@theme` rather than ported to a `tailwind.config.js` v4 no longer reads
- [x] Notched labels in `Field.jsx`, with the same public API so 31 screens kept working
- [x] `DataTable` to the reference's table contract, zebra at zero specificity so a row
      tinted for meaning still wins
- [x] Dark mode: `useTheme`, a toggle in all three shells, and a pre-paint script
- [x] A scripted sweep mapped 212 hardcoded `slate-*` utilities to grey with dark
      counterparts
- [x] `npm run drive:theme` — a new driver that measures contrast rather than looking
- [x] Docs: `docs/UI.md`

### Three deliberate departures
Recorded in `docs/UI.md` so they read as decisions rather than oversights.

**The crew keeps its large targets.** The reference's `text-xs` and ~26px controls are
right for a desk. A caretaker marks children aboard a moving bus one-handed; `CLAUDE.md`
requires that interface to minimise interaction, and 26px is not something you hit
reliably over a speed bump. `.crew-scale` restores 48px minimums. Colours and chrome
adopted; density not.

**The status palette stays ours.** Status here means a child boarded or a bus is off
route — tuned for a phone screen in daylight and always paired with a label and an icon.
The reference's `CHART_COLORS` are adopted separately, for charts.

**Tables keep pagination.** The look is adopted in full; infinite scroll is not. The
office reads these lists by page.

### Bugs caught
| Issue | Why it mattered |
|---|---|
| Dark mode made the Route and Seats columns unreadable | Screens that hardcoded `text-slate-600` had no dark counterpart. Found by looking at a screenshot, which is the only way it *can* be found — the markup, the API and every assertion were unchanged. That is what `drive:theme` now automates, by measuring contrast rather than trusting the eye. |
| A JSX comment placed inside `{footer && (…)}` | Two siblings in an expression that allows one. A parse error, caught immediately — but the kind of edit a scripted replacement makes easy. |
| The dedupe pass ate the indentation on five lines | `re.sub(r"  +", " ")` does not know the difference between a double space and a four-space indent. Lint did not care; a reader would. |

### Verified
`npm run drive:theme` — the toggle applies, sets `color-scheme`, survives a reload, and
**all ten desk screens clear WCAG AA in dark mode**. `drive`, `drive:admin`, `drive:crew`
and `drive:journey` all still pass, the last with the same four findings and no new ones.

---

## M9.2 — Drawers, table controls and density

Four things, from the reference and from what was visibly wrong on screen.

- [x] **The dark dropdown was a real bug.** A `<select>` draws its own popup and the
      browser paints option rows from the *select's* background — transparent here,
      because the notched shell owns the fill. Light mode falls back to white; dark mode
      came out dark-on-dark and unreadable. `color-scheme` does not fix it once a page
      sets its own background, so the colours are stated in `index.css`
- [x] **Density** — `space-y-6` on a `py-6` shell left visible gaps against the new
      compact scale. Now `space-y-4` / `py-4`, matching the reference's `gap-4`, with the
      content width at its 1400px
- [x] **The Trips filter row** was the last bare input with a label beside it; it now uses
      the same notched fields as every form, plus a refresh button
- [x] **Drawers** — ten forms and detail panels slide in from the right, leaving the list
      behind them visible. Confirmations and the one-time password handover stay modals
- [x] **Tables** — three-state sorting, a refresh control, and a `title` on every
      truncated cell
- [x] `npm run check:roadmap`, and the roadmap's own summary corrected
- [x] Docs: `docs/UI.md`

### Why the drawer is not a `<dialog>`
The modals use the native element and get focus trapping, inertness and Escape for free.
But `<dialog>` centres itself in the top layer and cannot be slid in from an edge without
fighting the browser's own positioning. So the three things it was providing are
implemented deliberately: Escape bound on the document so it works before anything inside
is focused, focus moved in on open and **returned on close** — without the second half,
closing drops a keyboard user at the top of the page — and a *counted* scroll lock,
because drawers stack and the last to unmount must not unlock the page while another is
still open.

### Sorting is server-side
The repositories allowlist which fields may be sorted: an unchecked `sort` lets a caller
order by a field they cannot read and infer its values from the ordering. So a column
opts in with `sortKey`, the table reports intent rather than reordering rows it holds,
and `aria-sort` announces the direction — which an arrow glyph alone does not.

Verified round-tripping: three clicks send `sort=fleetNumber`, then `-fleetNumber`, then
nothing, and the first row follows.

### Bugs caught
| Issue | Why it mattered |
|---|---|
| `ROADMAP.md`'s summary disagreed with its own rows | It claimed nine done for the school admin where the rows said eleven. Written by hand, never recounted — and nobody recounts ninety rows to check a header. A status document that can disagree with itself is worse than none, because it is the file you resume from. `npm run check:roadmap` now regenerates the count and fails on any drift. |
| Seven open rows named no plan | They pointed at other rows instead of saying when they close. The same check now requires every open row to name a milestone, a bug id, or "not scheduled". |
| Two commits shipped without touching `ROADMAP.md` | `05da863` and `4edbe8d`. The check would not have caught that on its own, which is why the roadmap now also carries a plain-English "what is actually left" section rather than only coloured marks. |
| Every driver looked for `dialog[open]` | Ten forms became drawers, which are portals rather than native dialogs. The drivers failed immediately, which is the behaviour you want — they now match either. |

---

## M9.3 / M9.4 — the four defects the audit found

All four were the same shape: an API that worked with no screen in front of it.
`npm run drive:journey` now reports **zero findings**, which is the first time it has.

- [x] **`B-03` Create a trip** — `CreateTripsDrawer`, one run per bus, reported per bus.
      A trip that already exists is a *skip*, not a failure: the unique index is what
      makes a duplicate morning run impossible, and calling that an error would mislead
- [x] **`B-04` Devices** — `BusDevicesDrawer` from each bus row. Scoped to the bus,
      because `tracking/ping` checks the device is registered *to that bus*. Revoking
      keeps the record: the positions it reported are part of those trips' history
- [x] **`B-02` Route deviations** — the other half of `WORKFLOWS.md §4`. The model had
      no route at all since M5
- [x] **`B-05` School settings** — `GET`/`PATCH /school`, tenant-scoped
- [x] The **horizontal top nav** from the reference
- [x] **One container per table** — toolbar, summary, heading, rows, footer, as the
      reference has it. The first pass stacked three separate boxes, which reads as three
      unrelated things; a list is one object and its controls belong to it. The create
      action moved into the toolbar for the same reason — it acts on the list
- [x] 28 new backend tests

### The deviation split is the design
`route_deviation.create` is the crew's — *why* the bus left its route — and
`route_deviation.resolve` is the office's. The crew explicitly **cannot** resolve their
own: a self-certifying record is the one thing a bus off route with children aboard must
not produce. Giving a reason moves the event to AUTHORIZED — explained, and still waiting
for somebody to agree. The reason is further restricted to the crew actually on that
trip, by `staffId` against the trip's driver and caretaker, which is the check
`trackingService` already makes.

### What a school may not do to itself
`status` and `slug` are absent from the settings schema *and* the response, so a tenant
cannot lift its own suspension by PATCHing itself — and the field never reaches a form
that could send it back. `features` is absent too: the flags are what a plan sells, and a
school switching on `advancedReports` for itself would be helping itself to it.

### Bugs caught
| Issue | Why it mattered |
|---|---|
| Every driver looked for `dialog[open]` | Ten forms became drawers, which are portals rather than native dialogs. The drivers failed immediately — the right behaviour — and now match either. |
| The new header overflowed at 390px | The school switcher needs ~250px a phone does not have. `drive:admin` caught it; the switcher now lives in the drawer there. |
| `Trip.publicId` is claimed by the service, not defaulted on the model | A test creating a Trip directly failed validation. ADR-020 moved the sequence to an atomic counter claimed *before* the transaction, so a direct create has to supply one. |
| One of my own school tests asserted nothing | It created a transport manager and then made the assertion as the *admin*. It now signs in as the manager and checks they may read and not write. |

## M9.5 — The session that would not stay signed in, and one box per list

Two things the user reported from using the product, not from reading it.

### Users were signed out while still using the site

*"User shouldn't be auto log out… sometimes I am using the site and go to another
page and come back, and it redirects to the login page."*

There is no idle timer in this product, and `JWT_REFRESH_TTL_DAYS` is 30. Both
causes turned out to be code reading an ambiguous signal as the worse of its two
meanings.

**Rotation met a browser.** Strict single-use assumes one client per token
family. A browser is not one: two tabs, or one tab waking beside a fresh one,
restore the same session from the same cookie with no ordering between them. One
wins the rotation; the other presents a token spent milliseconds earlier.
`refresh()` read that as a replay, and a replay is theft — so it revoked the
whole family and signed the user out of every tab at once. The detection was not
wrong. It simply could not tell a race from a thief, and the two differ by *when*.

So that is what the fix measures. A spent token presented inside
`REFRESH_REUSE_GRACE_SECONDS` (default 30) mints a **sibling** session in the
same family instead of revoking it. Three conditions, all required: inside the
window; the family still holds a live token; and this token has not already been
forgiven five times, claimed with an atomic `findOneAndUpdate` so a burst cannot
slip past the cap. A thief exfiltrates and replays later than the window, which
is where detection still bites — unchanged, including the whole-family revoke.

A sibling rather than a rotation of the winner's session, deliberately: rotating
the winner would spend a token its tab is still holding, and the same logout
would arrive fifteen minutes later instead of now. Requiring a *live* token in
the family is what stops the grace from undoing an explicit sign-out or an
earlier reuse revocation — after either, nothing in the family is live.

The client made it likelier: `restoreSession` posted to `/auth/refresh` directly,
stepping around the single-flight guard that already existed, so one tab could
race itself. It now goes through `refreshAccessToken()`.

**A failed connection was read as a failed session.** `restoreSession.rejected`
went to `unauthenticated` whatever the cause, so a laptop waking before its
network, an API restart or a dropped tunnel discarded a session that was probably
fine and offered a login form — on the strength of no answer at all. A transient
failure (`status: 0`) now retries with backoff and then holds the session in a
new `unreachable` state, which renders a retry rather than a login form and
recovers by itself on `online` and on a tab becoming visible.

`npm run drive:session` is the regression guard, and it is the only honest one:
two real tabs in one real cookie jar, reloaded simultaneously. It also asserts
the other half of the contract — signing out still signs out, and stays signed
out in a fresh tab.

### One box per list

*"The tabs are inside that particular white box… and the add school button is
inside the box on the right hand side."*

The tab strip floated on the page background above a separate card of rows, and
the create button floated above that. Three things stacked, when a list is one
object: it also made moving a tab look like it might replace the screen rather
than refill the list underneath it.

The bands came out of `DataTable` into `components/ui/ListShell.jsx`
(`ListCard`, `ListToolbar`, `ListSummary`) so the lists that are *not* tables can
use them without the markup drifting. `DataTable` is now built from them and
takes `tabs`/`activeTab`/`onTabChange`; `Tabs` gained an `inline` variant whose
`self-stretch` plus negative margin lands the selected tab's underline exactly on
the band's rule, as the reference has it.

Every list page now carries its create action in its own toolbar — Routes and
Platform still had theirs in the page header. Safety's emergencies and the
teacher's classes were rebuilt on `ListShell`: their stat cards became the
summary band, so they read as one box too.

### Bugs caught
| Issue | Why it mattered |
|---|---|
| Two reuse tests encoded the old behaviour | They replayed a token immediately, which is now a race. They backdate `usedAt` past the window instead — a test for theft has to look like theft. |
| The replay cap test asserted one alarm, got two | Correct: each refused replay records its own event. The test was wrong, not the code, and now asserts five tolerated then two refusals exactly. |
| The inline tab underline floated above the rule | The band centres its items, so the strip never reached the bottom border. Caught by looking at the screenshot, not by a test. |
| `drive:crew` and `drive:tracking` failed on stale data | A trip left `IN_TRANSIT` by an earlier run, and no simulator. Both drivers name their own cause in the failure, which is why this cost minutes rather than an investigation. |

---

## M9.6 — One control height, filters everywhere, and icons that mean something

Seven changes from one screenshot, applied across every list in the product.

### The toolbar was three heights pretending to be one row
A `Select` sized for a form (34px), a search box (30px) and a small button
(28px) sat side by side. Invisible to describe, obvious to look at. Everything
on a toolbar is now 32px: `Select` gained a `toolbar` variant that fixes the
shell's height and lets the control fill it, the search box is `h-8`, and the
buttons and the refresh icon use the default size rather than `sm`.

### Column headings stopped shouting
`uppercase tracking-wider` came off the table head, and off the data labels that
sit beside it — `StatCard`, `DescriptionItem`, and the `<dt>`s in the detail
panels — because sentence-case heads beside small-caps labels is worse than
either on its own. Five uppercase strings survive on purpose: the two emergency
buttons (`docs/CODING_STANDARDS.md` requires them to look unlike anything else),
the login divider, and two navigation group labels.

### Sorting, where the server allows it
Every list now passes `sort`/`onSort`, and columns carry `sortKey` only where
the repository's own `sortable` allowlist accepts the field — an unchecked sort
lets a caller order by a field they cannot read and infer its values from the
ordering, which is why that allowlist exists.

### Filters, allowlisted the same way
This needed backend work: most list endpoints took no filter at all.
`createCrudController` gained a `filterSpec` — a `parseFilters` allowlist — so a
directory declares what it may be narrowed by and nothing else gets through.
Staff filter on active and employer, classes on active and level, contractors
and routes on active, parents on `User.status`, buses on all six of `BUS_STATUS`.

Shown in the open rather than behind a funnel that has to be clicked first. A
filter you cannot see is one you forget you left on, and then the list is lying
to you. The funnel icon marks the group and turns blue when something is
applied; an × clears back to each filter's default, which is not always empty —
the error log's default is "unresolved", because clearing should not bury
today's errors in last month's closed ones.

Empty params are now stripped centrally in the API client: a cleared filter is
`''` in the control's state, axios serialises that as `?status=`, and the
server's zod enum answers 422. Clearing a filter would have broken the list.

### Row actions became icons with a colour that means something
`ActionIcon` replaces a labelled button: icon only, name kept in `aria-label`
and `title`. Colour appears on hover rather than at rest — a permanently
coloured row of icons competes with the data, while colouring the one under the
pointer answers "what will this do" at the moment the question is asked. Red
under the pointer before a delete is a free warning.

Six intents (`edit`, `delete`, `view`, `manage`, `approve`, `flag`) read from
`--color-action-*` in `styles/index.css`, so restyling every action in the
product is one edit in one file.

### Page titles came off
A heading that repeats the navigation item directly above it is a wasted band
across the top of every screen. Removed from every list and dashboard; kept
where it names a *record* (a route and its stops, a trip, a child's bus) or a
crew screen, where the bottom-placed nav and one-handed use make the top line
worth its space.

This broke four browser drivers, which proved a screen had rendered by finding
an `h1`. They now read the active navigation item — a better signal anyway,
since it proves the route resolved *and* that the chrome agrees with it.

### Bugs caught
| Issue | Why it mattered |
|---|---|
| `?isActive=false` returned active routes | `z.coerce.boolean()` reads any non-empty string as true, and `validate` replaces `req.query`, so the service never saw the original. The first filter I wired up was the one that already existed. |
| No row could create a crew login | `StaffTab` read a `loginRole` prop nobody passed, so the action never rendered and `CreateLoginDrawer` was unreachable from the staff directories. |
| `ShieldCheck` used, never imported | A blank screen at runtime, silent in both `vite build` and `eslint`. `no-undef` is now on, though it cannot see JSX identifiers without `eslint-plugin-react`. |
| "On route" counted the wrong status | The fleet summary counted `ASSIGNED`; `IN_TRANSIT` is what `StatusBadge` calls "On route". Every bus read as on route while the chip said zero. |
| The bus filter offered four of six statuses | `IN_TRANSIT` and `BREAKDOWN` were missing, so two states could not be filtered for at all. |
| Roles displayed as `SCHOOL ADMIN` | The platform overview printed the raw enum where every other screen uses `roleLabel`. |
| The replay alert described the old behaviour | It said every replay revoked a token family; since M9.5 a raced one does not. |

---

## M9.7 — The toolbar scale

M9.6 made every control on a toolbar the same height. At 32px they were the
same and still too big: a row of chunky controls above the data, competing with
it. The scale is now 28px with 12px type, matching the reference's own toolbar,
and the row sits shorter than the rows it narrows — which is the right way
round, since the list is the point.

`CONTROL` and `CONTROL_BORDER` in `ListShell.jsx` name the height, type size
and radius once. The band's padding came in with them (`py-1.5`, `gap-1.5`),
the tab strip's negative margin followed so its underline still lands on the
band's rule, and `ActionIcon` dropped to a 28px circle with a 14px glyph.

Toolbar action buttons take `size="sm"`. Where the same button is also the
empty state's call to action it is now a function of its size: on a toolbar it
is one control among several, and in an empty state it is the only thing on the
screen worth clicking, so shrinking it there would be wrong.

### Bugs caught
| Issue | Why it mattered |
|---|---|
| The toolbar `<select>` clipped its descenders | `py-0` appended to a string already holding `py-1.5` — Tailwind resolves that by stylesheet order, not string order, so the form padding won. Density is a parameter of `controlClasses` now, not an override. |
| A row card nested a button in a button | The phone card was a `<button>` even with no row click, and a *disabled* one. On the error log, whose actions are not hidden on a phone, that wrapped an enabled action in a disabled control. Caught by `drive:admin`. |

---

---

## M15 — Contractor isolation

Two haulage firms working for the same school are commercial rivals inside one
tenant, and the tenant boundary does not separate them. It turned out nothing
else did either.

`busService` scoped buses to the signed-in contractor. `trackingService` had a
second copy of the same rule. The other eight services had none. So a
contractor administrator signed into the demo tenant could list ABC Transport's
drivers *and* Sharada Travels', every device, every route, every trip in the
school, and the named children on any of them. The live map, the one place the
leak was visible as a moving dot, showed the whole fleet: the contractor branch
in `visibleBusIdsFor` sat below a `trip.view` test that a contractor passes, so
it never ran.

A guard that has to be remembered in each service is a guard that will be
forgotten in the next one. So there is one now.

`services/scopeService.js` holds the entire policy in one table — which filter
narrows each collection, which collections may be written to, and what is
stamped onto a write. `resolveTenant` resolves it once per request, beside the
tenant it already resolves, so a new router cannot be written without it.
`TenantRepository.scope` applies it exactly where `schoolId` is applied.

Two properties make it hold:

- **Default-deny.** A collection with no declared path to the principal returns
  nothing rather than everything. Adding a collection without thinking about
  contractors fails closed.
- **Writes are stamped.** A contractor creating a driver does not get to say
  whose driver it is; the stamp goes on last and overwrites the body. Without
  that, read scoping is decorative — anyone narrowed to their own rows could
  create rows belonging to someone else, or hand their own away.

Trips have no repository, so `tripService` reads the same table directly. The
policy is in one place even where its enforcement is not.

**A contractor is not given the children.** They run the vehicle. `getTrip` now
returns their trip without its manifest and `tripEvents` refuses them outright
— both were reachable on `trip.view`, which they hold. This is not expressible
as a permission check: the school administrator who *is* entitled to the
manifest reads it under `trip.view` too and holds no `manifest.view` either. The
relationship is the distinction, so the relationship is what is tested.

`CO-07` fell out of the same seam: `/dashboard/operations` counts their buses,
their trips, their deviations and their offline devices, and returns null for
both enrolment figures. How many children a school has is the school's business.

`tests/integration/contractor.test.js` — 25 tests, written as sentences someone
would say out loud, and the last four assert the regression this change could
plausibly cause: a school administrator still sees everything.

## M16 — The organisation chart

One picture of who runs what, read from whatever height the signed-in role
stands at. `GET /org-chart` takes no identifier: with no school in context a
system admin gets platform → schools, each summarised; with a school in context
anyone entitled gets school → contractors, school-owned fleet and class
teachers → buses → driver, caretaker and a headcount → classes. A contractor
gets the same endpoint rooted at their own firm, pruned by the M15 scope rather
than by anything written for this feature.

Five queries for a school, regardless of its size, grouped in memory. It never
carries a child's name: a bus node says how many children ride it, and the
manifest stays a separate permissioned read.

> **Superseded by M16.1 below.** The chart now reaches individual children,
> behind `student.view` and only inside a branch somebody opened — and it is
> where a school is built rather than only where it is read. The paragraph above
> describes what shipped in M16, not what the code does now.


The sketch this came from is a top-down fan-out, which is the nicer picture for
four buses and runs off the side of the screen at forty. It is drawn
top-to-bottom with branches stepping right instead — colour-coded by level with
the kind named in words beside every node, so it works in greyscale; real links
and buttons, so it is keyboard-navigable; collapsible; and searchable, keeping
the branch above a hit so the result still reads as a chart rather than a list.

Every node clicks through to the screen that owns that record, which makes the
chart a way of navigating the product rather than a picture of it. On the
platform tree a school is a button, not a link: opening one means acting inside
that tenant, which is a state change the school switcher owns, and a URL that
silently changed tenant would be a surprising thing to bookmark.

### Bugs caught
| Issue | Why it mattered |
|---|---|
| A contractor saw the whole fleet on the live map | `visibleBusIdsFor` tested `trip.view` before `contractorId`, and a contractor holds `trip.view`. The contractor branch below it was dead code. |
| Mounting `/org-chart` doubled every security log | The router has to be mounted at `/` and before the routers that demand a tenant, so a `router.use()` on it is middleware for the entire API. `resolveTenant` ran twice per request and wrote two `CROSS_TENANT_ATTEMPT` rows for every cross-tenant read. Caught by an existing platform test that counts them; now has a test of its own that names the cause. |

---

## M16.1 — The chart becomes the place the work happens

The chart drawn in M16 was a good picture and a dead end. Building a school
still meant eight list screens — contractors, buses, routes, classes, students,
five tabs of people — visited in turn, with the relationships held in your head:
this child is in that class, that class has this teacher, that bus belongs to
this firm, and this child rides it. Nothing on screen showed how any of it
connected, so an administrator could not see the shape of their own school and
could not tell what was missing from it.

Three things were wrong with the chart as a way of fixing that, and all three
are now closed.

**It stopped at counts.** A bus said "28 students" and a class said "32"; you
could not reach a child, a parent, a device, a stop or an administrator from it
at all. It now reaches all of them.

**Every node navigated away.** `linkFor()` sent each one to a list screen, which
made the chart a map you left rather than a place you worked — and no screen
reads the `?focus=` it was sent, so even that half-worked. Nodes still carry
their `href`, but each one now also carries the actions that belong to it, and
they open the same forms the list screens use.

**Some warnings had no answer.** The chart flagged "No driver assigned" on every
crewless bus, and `defaultDriverId` and `defaultCaretakerId` appeared *nowhere*
in `frontend/src`. The model had held them since M3 and the API had accepted
them since M3; no screen in the product could write one. The chart was reporting
a problem the product could not fix.

### What the tree holds now

```
School
├── Administrators          the accounts that run the school
├── Contractor → Bus        crew · usual route · devices · riders
├── School-owned fleet      the same, for buses no firm runs
├── Classes → Class         sections and their class teacher
│   └── Students            → their parents, and the bus they hold a seat on
├── Class teachers → Class  a leaf: the roll hangs under Classes, once
└── Routes → Route          → stops, in running order
```

The class under a teacher is deliberately a leaf. Now that `Classes` carries the
roll, letting the teachers' branch expand too would give two paths to the same
child and two copies that could disagree.

### Paying for the depth

The root tree is still a fixed number of queries whatever the school's size —
thirteen for an administrator, six for a contractor — because a branch that is
gated off is never queried rather than queried and discarded. Everything that
grows with enrolment hangs behind a `ref` and loads when somebody opens it.

The lazy boundary is at the **group**, not the record, and the response comes
back two levels deep: a child arrives with their parents and their current bus
already attached. Opening a class of thirty is one request, not thirty-one. The
browser drive asserts that count, because it is exactly the sort of thing that
regresses quietly.

`ref` is `{group, id}` rather than the node's `key`. They look interchangeable
and are not: `key` already has four shapes — one of them three segments long,
because the same class hangs under two teachers and React needs distinct keys —
and it means client identity, where `ref` means a server address. Dispatching on
the first token of a client-supplied string would also have been a dispatch on
attacker input, where a Zod enum checked before the handler runs is not.

### Naming children, which reverses a decision

M16 recorded that the chart carries no child's name: *"the chart is an
operational map, and a bus node says how many children ride it, not who they
are."* Full depth means names, so the rule is narrower now rather than quietly
broken: a name never appears in the root tree, only inside a group somebody
opened by name through a second authorization pass, and the branch is gated on
`student.view`, which no contractor, driver, caretaker or parent holds. It
carries no `select: false` field at any depth, so it is an ordinary read with
the student directory's footprint. The module docstring was rewritten to say
that, and the test `never names a child` became `never names a child in the root
tree` plus its mirror for a contractor — the absolute kept where it still holds.

### What the permission actually buys

`org_chart.view` opens a chart; it does not decide what is in one. The chart
reads eleven collections, so each branch is gated on the permission governing
its own records. A transport manager has no teachers and no administrators in
their tree because they hold neither `teacher.view` nor `user.view` — not
because anything was written for transport managers.

The part worth being careful about: `orgChartService` queried Mongoose models
directly and so never went through `TenantRepository`, which is where
`scopeService`'s default-deny lives. `Student`, `SchoolClass`, `Teacher` and
`User` are absent from `CONTRACTOR_REACH` *precisely* so a contractor gets
nothing from them — and that protection was invisible to this file, which
compensated with a single hand-written `if (!ctx.scope)`. Adding four branches
that read exactly those collections on top of a guard somebody has to remember
is the failure `scopeService`'s own docstring warns about. Every new branch
reads through a repository, so "can a contractor see a child" now has two
independent answers: the branch is never built, and the repository would return
nothing if it were.

One deliberate exception, commented as one: the riders-per-bus count names the
tenant and the firm's own buses itself, because a contractor has no path to
`TransportAssignment` and a scoped aggregate would answer zero for every
vehicle. How full their own bus is is a fact about the bus. It yields a count
and never a name, and the node that *would* name the children is pruned for them
anyway.

### Bugs caught
| Issue | Why it mattered |
|---|---|
| No screen could give a bus a driver | `defaultDriverId`/`defaultCaretakerId` existed in the model, the validator and the update service from M3, and in no component. The chart had been reporting crewless buses since M16 with nowhere to send anyone. `AssignCrewDrawer` closes it, from the fleet page as well as the chart. |
| An aggregation matched nothing, silently | The two counts that step outside the repository passed `ctx.schoolId` — a string on the principal — into a `$match` against an ObjectId field. `find()` casts and `aggregate()` does not, so every bus reported zero riders rather than failing. `TenantRepository.scope` casts for the same reason; a read that deliberately steps around it has to do its own casting. |
| "Change the crew" looked up the driver as a vehicle | The action sits on the driver node, because that is where the chart says there is no driver — but the record being edited is the bus above it. Resolving the node's own id fetched `/buses/DRV-…` and the drawer closed on a 404. Actions now resolve to the nearest ancestor of the kind they edit, which the browser drive caught and no unit test would have. |
| A second browser tab was never a second user | The contractor-isolation check in the drive script opened a tab in the signed-in context, so `/login` bounced back and every assertion below it silently checked the administrator's tree instead. It gets its own context now. |

---

## M16.2 — The chart stops being a list

M16.1 made the chart the place a school is built. It was still drawn as an
indented tree, and at full depth that stopped working: a seeded school came to
roughly six thousand pixels of vertical scroll, and the far end of it — the part
with the children in — was the part nobody could reach. A tree past about forty
rows is a document, not a picture.

So it is a canvas. React Flow draws the graph, dagre lays it out left to right,
and it **only ever grows**. It opens at the school with its branches beside it;
opening a node adds that node's children next to it and brings the new branch
into view. Nothing is replaced, so the context stays on screen — the firm is
still there when you open one of its buses, and the bus is still there when you
open its riders.

```
                  ┌──────────────┐   ┌─────────┐   ┌────────────┐
               ┌─▶│ ABC Transport│┬─▶│ BUS-001 │┬─▶│ Rahul Patil│
┌────────────┐ │  └──────────────┘│  └─────────┘│  ├────────────┤
│   School   │─┤                  │             │  │ 16 students│
└────────────┘ │  ┌──────────────┐└─▶│ BUS-002 │ └─▶└────────────┘
               └─▶│   Classes    │   └─────────┘
                  └──────────────┘
```

**It was a drill-down first, and that was wrong.** The intermediate version
re-rooted the canvas on whatever you opened and gave you a breadcrumb back. It
answers "what is inside this?" by throwing away everything around it — so
seeing a vehicle in the context of the firm that runs it took two navigations
and remembering the first one, and there was always somewhere to come back
from. Opening in place answers the same question without taking the context
away, and there is only ever one page.

**Reading and opening are separate gestures.** Clicking a node opens a drawer on
the right — what it is, where it sits, and the actions that belong to it. The
chevron opens the branch and rotates to say so. One click doing both would mean
never being able to read a node without also changing the picture you were
reading it in.

**Closing a node closes what was open inside it.** Otherwise reopening it
silently restores a tree of branches somebody shut one at a time, and closing
stops being the opposite of opening.

**A fetched group opens its children too.** The lazy branches send two levels —
a child arrives with their parents and the bus they hold a seat on — so drawing
only the first level would hide data already in the browser behind a click per
child: thirty children, thirty clicks, no requests. It applies only to a group
that was just fetched; opening a firm does not open all of its buses, or one
click would cascade the whole school.

Only what was opened is brought into view, never the whole graph. Re-fitting
everything on each expansion would shrink the canvas a little further every
time somebody opened a branch, which is the thing an in-place canvas exists to
avoid.

### Bugs caught
| Issue | Why it mattered |
|---|---|
| A whole column of nodes stacked on one spot | `setNode` keeps the value object by reference and `layout` writes the computed `x`/`y` into it, so handing every node of a depth the same `SIZE` object made them all alias one position. Thirty-one nodes rendered, three were visible, and it looked like a layout that worked on a graph that had lost most of itself. A fresh object per node fixes it; the browser drive now asserts every node has a position of its own. |
| The minimap drew nothing | React Flow measures a node after it paints, and the minimap draws rectangles rather than nodes — so it reads `width`/`height` off the node and had none, because the layout set only `style`. Setting both also makes the first framing correct instead of a guess. |
| Fitting the graph zoomed it past reading | `fitView` will shrink a wide graph until it fits, however small that is. A `minZoom` floor stops it and lets the canvas be panned instead, which is the trade the reference tools make. |
| A test that passed by looking at the wrong node | `hasText` matches a node whose *caption* contains the string, and a class captioned "17 students" is matched by a search for the "17 students" node beside it — `.first()` then picked the class, which has no chevron. Nodes are matched on their own title now. |

### What went away

`OrgNode.jsx` — the recursive indented renderer — is deleted, along with the
client-side search that went with it. Searching a tree you can see all of is
worth having; searching a canvas you have opened part of is a different feature,
and a node offers "Open the full record" to reach the list screens, which have
their own.

---

## M16.3 — Every node can be filled in from the chart

Testing the canvas against a real school found the hole in it. Open a class and
you reached its sections; open a section and it said **No class teacher** — and
there it stopped. The chart could show you the gap and could not help you close
it, which is the same failure the crewless buses had before M16.1. Worse, the
gap was not even real: all three of the school's teachers were class teachers.

### The link that was only ever written at one end

"Who takes section B" is stored twice — `SchoolClass.sections[].classTeacherId`
and a `Teacher.assignments[]` entry of `{classId, sectionId, isClassTeacher}` —
and nothing kept them in step. `setClassAssignments` wrote the teacher's end;
the chart reads the section's end; and the seed aimed its one write at a
`classTeacherId` on the **class root**, which is not a field on the schema, so
Mongoose dropped it without a word. The result was a school whose teachers were
all assigned and whose every section read as vacant.

Three fixes, and the third is the one that stops it recurring:

- `assignClassTeacher` writes **both ends in one transaction** and releases the
  previous holder, because a section has one class teacher and leaving the old
  one set would give two people the same job.
- `setClassAssignments` now keeps the section's end in step, so the teacher's
  own screen cannot reintroduce the drift.
- The chart falls back to the teachers' own assignments when a section names
  nobody, and treats a teacher assigned to a class with no section named as the
  class teacher of all of it — which is how a school that has not divided the
  job records it. Existing data reads correctly without a migration.

This is `linkParent`'s rule and B-06's, for the third time: a relationship
stored at both ends is written at both ends, or it is not written at all.

### The roll moved to where the children actually are

A class with sections now puts its roll on each **section** rather than on the
class, with a `CLASS_UNSECTIONED_STUDENTS` bucket for anyone it has not placed.
Never both: a child drawn under a section *and* under its class is a child with
two node ids, which the canvas cannot lay out, and two counts that can disagree.
A class with no sections keeps its roll where it was.

```
Class 1 ─┬─ Section A ─┬─ Mrs Meera Sharma   (class teacher)
         │             └─ 13 students        (opens to each child)
         └─ Section B ─┬─ No class teacher   [Assign]
                       └─ 9 students
```

### The gap carries its own remedy

A node flagging something missing now carries an **Assign** button, wired to
that node's own first action — so the chart never offers something the drawer
would not. "No class teacher" and "No driver assigned" are both one click from
being answered.

### A plus button, for what the chart cannot reach

The canvas grows out of what exists, which leaves a hole of its own: a section
cannot be given a class teacher by a school that has no teachers, and the node
that would offer to create one is the node that is missing. So the toolbar
carries the same list of things, off the same permissions — contractor, bus,
route, class, student, teacher, driver, caretaker, administrator. Make the
record there, then attach it from its node.

### One kind, two nodes

`TEACHER` is worn by a person in the directory *and* by the class teacher named
under a section. Same shape, same colour, almost opposite actions: one wants
"which classes do they take", the other wants "who takes this section". Actions
gained an optional `when(node)` predicate, read off the key the server built, so
one entry in the table can tell them apart — rather than inventing a second kind
for what is the same thing seen from a different branch.

### Bugs caught
| Issue | Why it mattered |
|---|---|
| Every section of every school read "No class teacher" | The link is stored at both ends and only the teacher's end was ever written. The seed's single attempt at the other end aimed at a field that does not exist on the schema, so it was dropped silently. Three teachers were class teachers and the chart showed none of them. |
| `inTransaction` had been copied into two services, and a third was due | Three copies of "how do we open a transaction" is three places to get the fallback wrong — and the fallback is the part that matters, because a single-node development server has no transactions at all. Extracted to `utils/transaction.js`. |
| A test passed by looking at the first node of a kind | `find(data, n => n.kind === 'TEACHER')` picked up a section's class-teacher node once sections started carrying one, and asserted against the wrong record. It looks under the teachers' branch now. |

---

## M16.4 — Finding things, and moving them

Two things the canvas could not do, and one bug class it kept hiding.

### Search, because a canvas cannot be scanned

The chart draws what has been opened, which makes it very good at following a
branch and useless at answering "where is Aarav Deshpande?". A client-side
filter cannot answer it either — a child lives behind a lazy group, so they are
not in the browser until somebody has already found them.

So the server answers, and a match comes back with its **path**: every node
between the school and the record, in order, the lazy ones carrying the `ref`
needed to fetch them. The client walks that path opening as it goes, which is
what a person would do by hand, and ends with the record on screen in its
context rather than on its own.

```
Aarav Deshpande              STUDENT
Shri Public School › Classes › Class 5 › Section A › The roll
ADM-2026-0001
```

The trail is the point of the result, not decoration. Two children called Aarav
are told apart by the branch they are on, and the admission number is the
tiebreak when even that matches.

**Revealing opens the record's own branch too.** Somebody who went looking for a
child wants their parents and the bus they ride; somebody who went looking for a
teacher wants the classes they take. Landing on a closed box with the right name
on it would be finding them and then making them ask again. The node is ringed
amber afterwards, because the graph may have grown by forty nodes to reach it.

Searched kinds are gated on the same permissions their branches are, so a
contractor searching for a child finds **nothing** — not a refusal, which would
itself confirm the child exists.

A record that exists but has no node — crew nobody has given a bus — still comes
back, saying why. Not being on a bus is often exactly what is being looked for.

### Drag to re-parent

The canvas draws relationships, so moving a box from one branch to another is
the most direct way of saying "this belongs over there". A closed table says
which pairs mean anything:

| Drag | onto | sets |
|---|---|---|
| Bus | Contractor · School-owned fleet | who runs it |
| Driver · Caretaker · Route | Bus | the vehicle's usual crew and run |
| Student | Section · Class | their register |
| Teacher | Section | the class teacher, at both ends |
| Student | Bus | *opens the transport form* |

Closed on purpose. Most pairs mean nothing, and the ones that look meaningful
but are not are the dangerous ones: dropping a child on a bus looks like putting
them on it, but an assignment needs a route and two stops as well, so that pair
opens the form that asks rather than guessing two of the four answers.

**Nothing is written without being confirmed.** A drag is easy to start by
accident and these change records other screens read, so each rule supplies the
sentence the confirmation asks — "Move BUS-004 to Sharada Travels?" — and what
it will *not* touch. Only kinds that can be dropped somewhere can be picked up:
a node that lifts and lands nowhere is a promise the canvas does not keep.

### Bugs caught
| Issue | Why it mattered |
|---|---|
| **A component used in JSX but never imported is silent** | B-17 recorded this and the ESLint config described the gap in a comment ending "Worth adding the plugin for." It then cost half an hour here: the drop confirmation was in the tree, the handler fired, the rule matched, and nothing appeared — because `ConfirmDialog` was never imported, and `no-undef` cannot see a JSXIdentifier. `eslint-plugin-react` is now installed for `react/jsx-no-undef` alone, and a probe file proves it fires. The whole class is gone. |
| Searching a person by their full name found nobody | `searchFilter` built one regex over the whole term and OR'd it across the allowlisted fields, so "Aarav Deshpande" matched neither `firstName` nor `lastName` — no single field holds both. It splits on whitespace now and requires every word to match something, which also makes the box narrow as you type instead of widening. Every list endpoint's `q` gets this. |
| The drop target was computed after the node snapped home | `onNodeDragStop` reset the positions before asking what the dragged node overlapped, so it asked about the place it started — which is nothing. Every drop silently did nothing. |
| `getIntersectingNodes` found nothing either | It reads the dimensions React Flow measures after paint, and these nodes are sized by the layout. The geometry is ours, so the overlap is now four comparisons of our own rectangles — and the largest overlap wins, so a node dropped across a boundary lands on the one it is mostly on. |
| A drop rule fetched a contractor from the buses endpoint | `busesApi.get(contractorPublicId)` — wrong module, right shape, so it failed at runtime rather than at build. The confirmation appeared, the write did not happen, and only checking the database afterwards showed it. |

---

## M16.5 — Getting at it: filters, hovering, and a handle to pull

Five things, and the thread through them is that the canvas knew more than it
was willing to say, and asked for gestures it never explained.

### Searching the way people actually ask

An admission number already worked — the student repository has always been
searchable by it. What did not work was everything around it.

**Recent searches.** The last few records opened, offered when the box is
focused and empty. The *record* is kept, not the term: "Aarav" is a worse thing
to hand back than the child it led to, and going somewhere twice is the common
case. In `localStorage`, keyed by school, every access wrapped — a private
window makes it throw, and a search box that cannot remember still has to work.

**Filters.** Kind chips, and a class with an optional section. Two uses: *where*
to look when you know it is a bus and not a route, and *what* to list when there
is nothing to type at all. "Every child in 7-B" is a question with no term in
it, so a filter stands in for one and the two-character minimum does not apply.
A chosen kind narrows the query rather than the results — a kind nobody asked
for is never read.

### Parents, while you are thinking about the child

A child with nobody linked is a child nobody can be told about: no live
location, no boarding notification, nothing. Making that a second job on a
different screen is how it gets forgotten, so `StudentFormModal` now carries the
parents — tick the ones that exist, or make a parent account on the spot,
stacked over the form that needed it.

Saving is the student, then the links, one call each: there is no bulk endpoint
and `linkParent` is the only thing that writes both ends in a transaction. A
link that fails must not lose the others or the child, who is already saved, so
the failures are named rather than collapsed into "something went wrong" —
which parent did not attach is the whole question.

### Hovering says the rest

A box has room for a name, a kind and one line. Resting on one shows where it
sits, the handful of fields worth knowing, and what is underneath — a child's
parents with a number to ring, a bus's registration and seats. Composed from the
tree already in the browser, so it costs no request.

It reverses one small decision: the parent nodes used to carry a name alone, on
the grounds that contact details belonged to the parents directory. They still
do — but "who do I ring about this child" is what the chart is asked in the
moment, and sending somebody to another screen for a number they can already see
the owner of is a worse answer than the boundary justifies. Same `parent.view`,
never drawn on the node itself.

### A handle to pull, instead of a box to shove

Dragging the whole box was the wrong gesture. It looks like arranging the
picture — which this canvas does not let you do — so the gesture that did
nothing and the gesture that rewrote a record looked identical, and neither
announced itself. It is a **handle** now: a dot on the right edge of any node
that can go somewhere, labelled *drag to move* on approach, and the line is
visible while it is drawn. Pulling a line out of a socket can only mean one
thing.

### Bugs caught
| Issue | Why it mattered |
|---|---|
| The hover card rendered inside its node | Its text became part of the node's own DOM, so a contractor whose card listed "BUS-001" underneath it started matching anything selecting a node by that name — the browser drive picked the firm instead of the bus and the failure read as a missing action. It was also clipped by the canvas and swallowed clicks meant for whatever was beneath. Rendered through a portal now, positioned against the viewport. |
| A pre-filled form forgot what it was opened from | React Hook Form reads `defaultValues` once, and a `<select>` cannot hold a value that is not yet among its options — so a student added from inside a section arrived in neither the class nor the section the node named. The class list is now awaited before the form is built. Two of these existed: an edit I thought I had made to `AddStudent` had silently not matched, and nothing checked. |
| A line could only be dropped on a node's left edge | `onConnect` fires near a *target* handle, so aiming at the middle of a box — which is what a box invites — landed on nothing. `connectionRadius` is half a node's width now: enough for the obvious aim, not enough to reach the neighbour above or below. |
| Searching a person by their full name found nobody | Carried over from the previous milestone and worth repeating here, because the filters inherit it: every word must match something, so the box narrows as you type instead of widening. |

---

## M16.6 — Less at once, and a better way in

Three changes, and the thread is restraint: the canvas was showing more than it
was asked for, and the way into it assumed you already knew a name.

### Opening a thing opens that thing

A fetched group arrives two levels deep, and for two milestones the canvas drew
both — a class of thirty came back as ninety boxes: every child, every parent,
every bus. The reasoning was that the data was already in the browser and a
click per child was a poor way to spend it.

That was the wrong trade. **Depth nobody asked for is noise however cheap it
was to fetch.** A child now arrives closed, keeping their chevron, and whoever
wants their parents and their bus opens them. The same applies to a search:
revealing a record opens the way *to* it and stops there — it is ringed and
framed, which is what somebody looking for a child asked for.

### Choosing instead of typing, all the way to the record

Searching by name only helps when you know the name. The commoner question is
positional — "the children in 7-B", "that firm's drivers", "the stops on the
north route" — and the answer is a list to pick from.

So the filter is a kind, and then whatever that kind is narrowed by:

| Choose | and you get |
|---|---|
| Students | Class → Section |
| Teachers | Takes class |
| Buses · Drivers · Caretakers | Employed by / Contractor |
| Stops | On route |
| Devices | On bus |

One kind at a time, not several: what narrows a thing depends on what it is, so
"students and buses at once" has no set of dropdowns that means anything.
Picking one is also the commoner intent — people arrive knowing what they are
looking for. A kind a school has few of gets no dropdown at all, because a
control to narrow a list of four is furniture.

**The cascade ends in the records themselves.** Narrowing to a class and a
section answers "which children"; the thing somebody came to do is pick one of
them. So the names are the last dropdown, below the ones that produced them —
Students → Class 8 → Section A → *Ira Kulkarni* — and choosing one opens the
way to her on the canvas and rings her. Every kind ends the same way: a route
picker, a bus picker, a teacher picker.

That needed the per-kind cap lifted. A search across eleven collections samples
eight of each, which is right for a search and wrong for a register: eight of a
class of twenty-seven is a wrong answer rather than a short one. With one kind
named it gets the whole limit, sorted for reading — people by surname, buses by
fleet number, stops in running order.

**Revealing frames the chain, not the record.** Landing zoomed in on one box
among its siblings says nothing about where it sits, which is what "find Ira
Kulkarni" is really asking. The whole path is brought into view instead, from
the school down.

It is one table, `kindFilters.js`, read by the panel — so the dropdowns offered
and the parameters sent cannot drift. Each parameter is validated server-side as
the sort of identifier it is, which is the same reason the list endpoints take
an allowlisted `filterSpec` rather than the query string.

Two of the relationships span more than one kind, because the relationship does:
a class answers with its children *and* the teachers who take it; a firm with
its buses, drivers and caretakers.

### A card you can use, not only read

Copying a parent's phone number out of a tooltip is most of why anybody hovers
a parent, so the card takes pointer events now: the pointer can travel into it,
every value has a copy button, a long list scrolls, and past eight rows it gets
its own filter box.

That makes where it sits a real decision, because a card that takes clicks sits
*over* something. Below the node is the worst place — that is where the next
sibling is, and the next sibling is what somebody is most likely to click next.
It goes to the right instead, into the gutter between a node and its children,
and flips to the left near the edge of the window.

### Families were missing from it entirely

Eleven collections were searched and parents were not one of them — so forty-two
accounts in the seeded school could not be found by name, by email, or at all.
Searching "Nisha" returned a contractor whose contact happened to share the
name, which is the worst kind of gap: it answers, so nothing looks broken.

They are searched now, by name and by the address they sign in with, and a class
narrows them too — "the families of 7-B", which is the one question that makes a
parent positional, and which has to be asked the long way round because a parent
is tied to a class only through their children.

A parent has no branch of their own: they hang under a child, so the path runs
through one. An account whose children have all left, or that was created and
never linked, comes back saying so rather than doing nothing — nobody attached
is usually a mistake.

### Bugs caught
| Issue | Why it mattered |
|---|---|
| Parents could not be searched for at all | Eleven collections were covered and the twelfth was not, so a name that belonged to a family found a contractor instead. Nothing looked broken, which is why it survived four milestones of this screen. |
| The card blocked the canvas wherever it was open | Making it interactive meant it could swallow a click aimed at whatever was beneath — and beneath was a sibling. Moving it into the gutter is most of the fix; the browser drive now parks the pointer before clicking, which is what a person does without thinking. |
| A class filter quietly stopped answering with teachers | Adding "teachers who take this class" widened what a class filter means, and two tests still asserted it answered with children only. They were asserting the old intent rather than a bug — but a test that fails for the right reason is still a test that has to be read and changed deliberately. |

---

## M16.7 — The GPS audit: a subsystem with no data source

A check of the caretaker's-phone-as-tracker path, asked for directly. The server
half is built, careful and well tested. **The device half does not exist**, and
the roadmap said it did.

### What was claimed, and what is there

`CA-09` was marked ✅ with the words "`useGeolocation` on `CrewTripPage` and
`CrewManifestPage` publishes over the tracking socket". Every clause of that is
wrong: nothing in `frontend/` calls `POST /tracking/ping`, the socket layer has
no tracking handler at all, and ingest is HTTP by design (`REALTIME.md:14`). The
only client that has ever published a fix is the seed simulator.

`useGeolocation` *is* used in three crew screens — but only to stamp a position
onto a trip start, an attendance event or an SOS. The bus moves on the map when
the crew taps something and is dark in between, which also means `gpsWatch`
escalates to STALE_CRITICAL on essentially every real trip and notifies staff
each time. The row is now ⬜ with the gap written out, and the summary recounted.

That claim is why this went unnoticed through five milestones of work on this
screen: everything downstream of the missing publisher is green, so the subsystem
looks finished from every angle except the one that matters.

### Two defects found, both fixed

**Any parent could download any bus's GPS path.**
`GET /tracking/trips/:tripId/path` gated on `live_location.view` — which a
parent holds — and filtered on `{schoolId, tripId}` alone. Proven against the
running stack: a parent whose `/tracking/fleet` correctly returned exactly their
three buses fetched BUS-008's full route, 7 points and 1.81 km. `PROGRESS.md`
records this *same* bug being fixed on `/tracking/fleet`; the fix went in there
and not here, and nothing tested the second one. The read goes through
`visibleBusIdsFor` now — one answer to "which buses may this person see", used
everywhere the question is asked — and answers 404 rather than 403, because that
a trip exists is itself what is withheld.

**No device was ever recorded as having been heard from.**
Every ping called `touchDevice(fix.deviceObjectId)`, and the ping schema has
never carried that field. The filter was `{ _id: undefined }`. Mongoose answers
that with `matchedCount: 0` rather than matching everything — so nothing was
corrupted — but `lastSeenAt` was never written, and `offlineDevices` reports
anything with a null `lastSeenAt`, so **every registered device read as offline
for ever**. The seeded school: 8 devices, 0 stamped. The right value was three
lines away, resolved by `authorizeFix` and thrown out by the destructure.

### Verifying rather than relaying

The audit reported the `touchDevice` filter as collapsing to `{}` and writing to
an arbitrary document across tenants — a critical finding. Running it showed
`matchedCount: 0`: Mongoose casts the undefined id into a query that matches
nothing. The bug is real and the consequence is serious, but it is not a
cross-tenant write, and reporting it as one would have been wrong. The test
added for it still asserts a neighbouring device is untouched, because an
undefined id is one small change away from matching everything.

### Bugs caught
| Issue | Why it mattered |
|---|---|
| `CA-09` marked done with no implementation | The headline capability of the subsystem — the thing that makes the live map have anything to show — was recorded as delivered. Everything downstream of it is genuinely built, so nothing looked wrong. |
| A parent could read any bus's full route | A child-safety product leaking thirty days of any vehicle's movements to any signed-in parent. The same bug had already been found and fixed one endpoint over. |
| `lastSeenAt` never written, so every device read as offline | Fed the Safety page's "offline devices" panel and the contractor dashboard count, both of which have been wrong since M5. |

---

### And one the drive found on the way out

`drive:journey` had been clean and came back with six console errors, all the
same: the admin shell's new notification bell polling `unread-count` and getting
`400 TENANT_REQUIRED`. The notifications router demands no tenant — the guard
belonged to `fleetRoutes`, mounted at `'/'` before it, whose `requireTenant`
Express runs for every path beneath the mount including the ones it does not
define. `routes/v1/index.js` documents that trap twice already, for `/platform`
and `/org-chart`. Notifications were the third case and were not on the list.
Recorded as B-25. Moving the mount was half the fix: a router mounted at `'/'`
runs its `router.use()` middleware for every path in the API, so the move alone
made `resolveTenant` run twice and write two cross-tenant audit rows per
request — caught immediately by `orgChart.test.js`, which exists for exactly
that. The middleware now goes on each route, the shape `orgChart.routes.js`
already uses for the same reason. Asserted at the HTTP layer, because mount
order cannot be seen from the router's own file.

---

## M13 — Announcements and the notification centre

`docs/WORKFLOWS.md §9` had nothing behind it. Every message the product could
send was generated by something a bus did; there was no way for a person to
say "tomorrow is Independence Day, children in white, at school by 07:00" —
and no way to find out who had read it.

### The audience is a rule

An announcement stores *who it is addressed to* as a rule — groups, classes,
buses — and resolves it to accounts only at the moment of publication. "Every
parent in class 5" survives a child joining that class next week; a list of
32 guardian accounts does not, and would also put a copy of the parent-child
graph in a second collection.

The rules compose. Classes reach the guardians of their children **and the
class teacher**, who has to know too. Buses reach the guardians of their
riders **and the crew**, found through their staff record rather than their
role — a driver who does not drive that bus is not in that audience. A parent
caught by two rules is one recipient, not two notifications.

The compose screen says how many people the rule reaches before anything is
sent, broken down by why each person is in it. Publishing to 300 families is
not something to discover the size of afterwards, and an audience that
resolves to nobody is refused rather than reported as a success.

### Two rows per recipient, deliberately

Publication writes a **receipt** and a **notification** per person. They look
redundant and are not: the notification is the nudge, it sits in the inbox
beside the boarding confirmations, and it is swept after ninety days like the
rest. The receipt is the record that someone was told and whether they
confirmed, and it is never swept. An office asked in March who acknowledged
February's consent notice needs an answer, and the inbox entry will be gone.

A published announcement cannot be edited, for the same reason: the
acknowledgements under it are against *that wording*. A correction is a new
announcement, which is also how it works on paper.

Publishing is deliberately not wrapped in a transaction. The fan-out is a
queue push and cannot be rolled back, so a transaction around the database
half would promise an atomicity the operation does not have. Every step is
idempotent instead — the receipt index refuses duplicates, the status guard
refuses a second publish — so a retry converges.

### The bell, and one page behind it

`useLiveNotifications` and the whole socket pipeline have existed since M6,
and exactly one place in the product rendered the result: a tab in the parent
shell. A school administrator, a transport manager, a teacher and the crew all
held `notification.view` and had nowhere to spend it.

There is now a bell in all three shells with the five most recent behind it,
and one notification centre it links into — the same screen for every role,
with category chips and a second tab for announcements. Opening the dropdown
marks nothing read: seeing that something arrived is not reading it, and a
badge that clears itself on a stray click is a badge nobody trusts.

### What is left of M13
Bulk import (`SC-20`, `SA-14`) waits on the upload seam that M19 builds. One
announcement addressed to several schools at once (`SA-13`, `SA-23`) needs
`Announcement.schoolId` to stop being required; a system admin acting inside a
school can announce to it today like any administrator.

### Bugs caught
| Issue | Why it mattered |
|---|---|
| A parent on a desktop had no navigation at all | `ParentLayout`'s note has always promised "a top bar on larger ones". There was one `TABS.map`, inside a nav marked `sm:hidden`. Above that breakpoint a parent could reach the screen they landed on and nothing else — every other route was only ever linked from the bar that had been removed. |
| `DescriptionItem` took `children`, not `value` | Four fields in the announcement panel rendered as em dashes while the data was sitting right there. Silent: an unknown prop on a component is not an error anywhere. |

---

## M17 — Timetables, events and holidays

The milestone that was already written. Models, service, routes, permissions
and twenty integration tests for timetables, events and holidays were all in
place and all passing; `CalendarPage.jsx` was in place too, importing three
drawers that did not exist. Nothing imported the page, so the build was green
and the feature was unreachable — the one failure a build cannot catch, since
dead code compiles perfectly.

So this milestone is mostly the half that was missing, plus the defects that
only showed up once the screens could be opened.

**The office's screen.** `/calendar`, three tabs because there are three
things rather than three views of one. `TimetableDrawer` edits a whole week as
rows and derives each period's number from where it sits in its own day;
`EventDrawer` carries the audience (no class ticked means the whole school) and
the transport note; `HolidayDrawer` defaults `affectsTransport` on, because
declaring a holiday usually does stop the buses and the exception is what
should have to be typed.

**The parent's screen.** `/family/calendar`, one request to `/me/calendar`
answering with the children's timetables, the holidays and only the events that
concern them. A revision is called out in words rather than left as a version
number, which is the whole reason the model keeps versions.

**The teacher** reaches the same screen as the office and sees all three tabs —
they need the holidays as much as anybody. What they do not get is the buttons.

`npm run drive:calendar` walks the round trip in a real browser: the office
declares a holiday, adds an event and publishes a week, then a parent signs in
and is shown all three. It reports zero findings.

### Bugs caught
| Issue | Why it mattered |
|---|---|
| `CalendarPage` built toasts as `{ tone, title }` | The toast reducer takes `{ message, variant }`. Every toast on the screen would have rendered empty — silent, because an unknown key is not an error, and invisible until somebody saved something. |
| `familyCalendar` returned a child's ObjectId | `.select()` omitted `publicId`, so the fallback handed a raw `_id` to a parent's browser. ADR-017 says a client never sees one. A test now asserts the public id and would have failed before the fix. |
| Cancelling an event and withdrawing a holiday took one click | Both come off every calendar they are on, including the parents'. Neither can be undone from the UI. Both now confirm. |
| The parent's timetable opened on a day with no lessons | It defaulted to today, and the day picker only offers days that have periods — so a parent opening it on a Thursday at a school that teaches Monday got "nothing timetabled" and a lone unexplained Mon button. It now falls through to the first taught day. |
| The office could not correct an event | `PATCH /events/:id` existed and nothing called it. `SC-31` says the office corrects what it oversees; there was no edit action on the row. |
| The parent's chunk pulled in the whole administration screen | `FamilyCalendarPage` imported `DateBlock` from `CalendarPage`, so a parent's phone downloaded the drawers and class lists it can never open — 28kB where 6.6kB was needed. The router splits per route precisely to avoid that. |

### What the drive script caught about itself
Two of the three "failures" in the first clean-looking run were the driver, not
the product, and both are worth writing down. Playwright matches a label by its
text, and `Field` paints a `*` into every required label — so an exact match on
`Date` finds nothing. And `TimetableGrid` renders the week twice, a list for
narrow screens and a grid for wide ones with CSS hiding one, so the first match
in document order is the copy this viewport is *not* showing: waiting for it to
become visible waits forever.

---

## M18 — Queries and complaints

`WORKFLOWS.md §8` had been a paragraph since the start and nothing underneath
it: no model, no permission, no route, no screen. This builds the whole thing.

**One collection, three audiences.** A parent, a teacher and the office all
call `GET /complaints` and are answered with different rows. The narrowing is
`complaintService.scopeFor`, which returns `null` for the office and a filter
fragment for everybody else — deliberately the same shape as
`teacherService.classScopeFor`, so there is one idiom in this codebase for
"narrowed by relationship, not by role" rather than a second one invented
here. It is merged into the query rather than applied to the results, because
a check that runs afterwards is a check a paginated read can walk past.

**The parent names who it is for** — the class teacher, the office, the
caretaker, the driver — and the server resolves that to an account where it
honestly can. For the class teacher it can, from the child's class. For the
driver it deliberately does not: which driver was on the bus depends on the
day, and guessing from the bus's default crew would address Tuesday's
complaint to whoever drives it today. It falls to the office, which is the
honest answer rather than a confident wrong one.

**The notification is the evidence.** "It said he was dropped off at 15:42 and
he was not there" is the parent's case, so the notification that said it can
be attached. The server checks it was sent to *them*, which also stops the id
being used to discover that a notification exists.

**Internal notes live on the same thread, marked.** A parent's read strips
them server-side, so no screen has a "hide this from them" branch to get
wrong. Keeping staff discussion somewhere else is how the account of what
happened ends up in two halves that disagree.

**Safety records are retained.** `CHILD_SAFETY` and `DRIVING` set `isSafety`
at creation; the schema refuses to delete such a row, and a `deleteMany` that
cannot prove it excludes them is rejected outright rather than loading them to
find out. Re-filing can add the flag and never removes it, so a complaint
about a child's safety cannot be laundered into a deletable one. Resolving one
requires a note — a retained record saying only "RESOLVED" meets the letter of
the rule and none of its point.

29 tests. `npm run drive:queries` walks the round trip in a browser: the
parent raises one, the office answers it, the parent reads the reply, and the
internal note is checked for having stayed internal.

### Bugs caught
| Issue | Why it mattered |
|---|---|
| `scopeFor` read `actor.permissions` as an array | It is a `Set` — `effectivePermissions` builds one so a denial can be removed from it. Every read 500'd. Caught only because the tests went through HTTP; a service-level test that passed a hand-made actor object would have passed and proved nothing. |
| Replying unmounted the thread being replied to | Both screens returned a full-page spinner whenever `loading` was true, including the refresh that follows every reply — so the open drawer vanished mid-conversation and took whatever had been typed with it. Only the first load blanks the screen now. |
| `POST /trips` takes `YYYY-MM-DD`, not an instant | Found while testing M17's holiday override through HTTP. The service-level tests pass a `Date` straight in, so the route's stricter rule had never been exercised. A test bug, but one that only the HTTP-level test could find. |

### The pattern, twice now
M17's screens existed and nothing imported them. M18's holiday override
existed in the service and on no route, while the refusal told the user to
"create it anyway". Both passed their tests. **A green suite is not evidence
the feature is reachable** — which is why every milestone from here gets a
driver that walks it the way a person would.

---

## M19 — Files and documents

The decision `SC-22` had been blocked on since M6: where do files live. Made
once, in `services/storage`, and invisible above it — disk in development and
tests, object storage in production, chosen at startup rather than sniffed at
the call site. `env` refuses to boot a production deployment configured for
disk, because files written to a container vanish with it and a child's
medical form is not something to discover that about later.

**Three rules sit in the seam rather than in its callers**, because a caller
that forgets one produces a quiet security problem instead of an error. Keys
are random, never the uploaded filename, which is attacker-controlled and can
carry a path or a double extension. Keys are tenant-prefixed, so a caller that
loses the `schoolId` still cannot reach another school's objects. And nothing
is stored with an extension at all — the content type travels in the database,
not in the path.

**One access rule.** `canRead(file, ctx)` answers "may this person read this
file" for all six callers: the bus drawer, the renewals list, the family's
list, the download, the signed link and the share. Four audiences with four
different answers, and spreading them across the routes that happen to serve
them is how one ends up wrong. A test exists for each refusal, including the
two that should see nothing.

**Signed links name their holder.** `<expiresAt>.<userId>.<signature>`, the
signature over all three. A forwarded link is useless to whoever receives it;
the account is re-loaded on use, so a suspension takes effect at once; and
issuing one runs the same read check, so a link can never be minted for a
file the asker could not already fetch.

**Expiry alerting** is the half of `SC-22` that makes a date worth typing.
Dates had existed on the models since M3 with nothing reading them. A daily
sweep warns a month out, a week out and on the day — once per stage, stamped
with that stage's own boundary rather than with "now", because a nightly job
that reports the same certificate thirty times is a job people switch off.

33 tests. `npm run drive:files` walks it in a browser: a document onto a bus,
into the renewals list, a circular shared with families, downloaded by a
parent — and the staff-only file checked for having stayed invisible.

### Bugs caught
| Issue | Why it mattered |
|---|---|
| The storage key was returned to the uploader | `upload()` returned the document straight from `create`, bypassing the `present()` that strips it. Every other read stripped it correctly, which is exactly how this kind of hole survives review — the rule was right everywhere it was looked for. |
| The signed link could never be used | It was declared before the blanket `authenticate` **in its own router**, which is not early enough: every router mounted at `'/'` applies its own `authenticate` to every path under the mount, so an earlier one refused the link first. Moved to its own router, hoisted in `index.js` beside `/platform`, which carries the same note for the same reason. |
| multer 2.0.2 shipped a high-severity DoS advisory | Caught by `npm audit` on install. 2.4.0 is clean. |

### The pattern, a third time
M17's screens existed and nothing imported them. M18's holiday override
existed on no route. M19's signed link existed and was unreachable behind
another router's middleware. **Three milestones, three features that were
written, tested and impossible to use.** The browser driver is not a nicety
here; it is the only thing in the project that asks whether a person can
actually reach the feature.

---

## M20 — Crew-to-parent contact

A caretaker on a bus stuck at a level crossing needs to tell thirty families
they will be twenty minutes late. Today that happens on WhatsApp, from a
personal number, to a group somebody assembled by hand. This is the approved
channel the brief asks for instead.

**There is no recipient field anywhere in the feature**, and that is the
design rather than an omission. A crew member cannot address a parent; they
address *this run's parents*, and the frozen manifest decides who that is.
`audiences` names a rule, never a person, so there is nothing to type and
nothing to get wrong. Neither side learns a phone number, and a reply comes
back as a query (`PA-09`) rather than a call.

**Only the crew on that trip**, by `staffId` against the trip's driver and
caretaker — the seam `deviationService` already uses, not a second rule. An
administrator holds `crew_message.view` and deliberately **not**
`crew_message.send`: the message says "the person with your child is telling
you something", and the office sending one would make that untrue.

**The school writes the wording.** A kind, and for lateness a delay; the crew
member's own line is appended rather than substituted. `CLAUDE.md` requires
the crew interface to minimise interaction while the vehicle is moving, so
the screen is seven tap targets and a send button — no family receives half a
sentence typed one thumb at a time on a moving bus.

**A message about one child reaches that child's guardians only**, and the
child must be on this run. Telling thirty families that somebody's child is
missing is a disclosure, not a notification.

The office reads what was said on the trip's own screen, beside the
reconciliation — that is where somebody looks when a parent rings about
Tuesday, and "we did tell you, at 07:52, and here is what we said" answers
half of those calls.

19 tests. `npm run drive:crewmsg` walks it in a browser, and checks that no
phone number appears on the parent's screen.

### Bugs caught
| Issue | Why it mattered |
|---|---|
| **Contractor-employed crew were denied their own manifest** | Pre-existing, and the most serious thing found this session. The contractor-isolation rule from M15 withholds the children on a bus from the firm that runs it — correct for a contractor administrator. But a crew member employed by a contractor carries that contractor's id, so the rule emptied the manifest for the caretaker whose entire job is marking children on and off. `CrewManifestPage` reads the same endpoint, so it was blank for them too. The rule is about the firm, not about everyone who works for it; it is now narrowed to callers who are not the crew of that trip. The demo caretaker went from 0 children to 16. |
| `reach` was a Mongoose `Map` | It survives `toObject()` as a Map, and `JSON.stringify` renders one as `{}` — so the per-audience counts stored correctly and arrived at every client empty. Named fields now. |
| The crew screen read `trip.students` | The API returns the frozen manifest as `trip.manifest`. The child picker would have been permanently empty. |

### On the driver itself
The first version of the office check read the access token out of
`localStorage`, where `api/client.js` deliberately does not keep it, and
reported a 401 that said nothing about the product. Rewritten to go through
the screen — which then found that the office had no screen for crew messages
at all, and one was added. A driver that bypasses the UI is not driving the
product.

---

## M11 — Packages, subscriptions and billing

The largest remaining block, and the one with the most ways to be quietly
wrong. Ten rows: a catalogue, a sale, a trial that ends, limits that bite,
and the paper that goes with all of it.

**Money is integer paise, everywhere.** `0.1 + 0.2 !== 0.3`, and an invoice
whose total is a paisa off the sum of its lines is one an accounts department
will refuse — correctly. `utils/money.js` is the only place a rupee figure
exists. Its tests are arithmetic rather than plumbing, including the one that
proves discounting a whole term and discounting each year separately give
different answers, so the order is a decision rather than an accident.

**A subscription is a receipt, not a pointer at the shop window.** Price,
discount, limits and features are copied onto it when it is sold, and nothing
reads back through `packageId` to decide money or access. Raising a price in
October cannot restate what a school agreed in March. Three tests exist only
to hold that line, because it is the kind of property that is true on the day
it is written and quietly stops being true the first time somebody adds a
convenient `.populate()`.

**The six dormant flags now mean something.** `School.features` had carried
`liveTracking`, `advancedReports` and four others since M2 with nothing
reading them. A package sets them, `entitlementService` reads them, and seats
are counted live against the records that exist — so retiring a bus returns
the seat. The refusal sits in the service that creates the record, not on a
route, so the bulk import `SC-20` will add meets the same rule for free.

**No subscription means unlimited.** Every school that existed before this
milestone has none, and the alternative — locking all of them out the moment
billing shipped — is the sort of migration that takes a product down. "We
have not sold them anything yet" is not a reason to stop a bus.

**Quotation → purchase order → invoice.** The PO number is captured on
acceptance, because it does not exist before then: a procurement office
raises it in response to a quotation. Carrying it onto the invoice is the
whole reason the quotation comes first, and a school that buys through
procurement will not pay without it.

**A trial is a subscription** with dates and no money on it, so it shows up
in the same list as everything else — the only way anybody notices one is
about to run out. The daily sweep warns at a month, a week and on lapse, then
expires it into grace or into read-only. Never deletion.

45 tests (13 unit, 32 integration). `npm run drive:billing` walks the
catalogue and the school's own page in a browser, and checks that the
drawer's live arithmetic — 3 × ₹1,200 less 10% = ₹3,240 — is the figure the
server actually sells at.

### Judgement calls worth recording
| Decision | Why |
|---|---|
| `SA-03` marked done without a platform-side `features` form | The flags are now set by the package a school is on, which is what they were always for. A second form that could disagree with what was sold would be a bug waiting to happen, not a feature. |
| No screen for the act of selling | The API and its tests cover it; the screen belongs on a school's own platform page, which this milestone did not build. The driver says so rather than pretending a button exists. |
| The payment gateway is still deferred (`SA-16`) | Unchanged by decision. `Subscription.provider.{name,customerRef,subscriptionRef}` is reserved so wiring one later is a service change rather than a migration across live subscriptions. |

### On the driver, again
Two of its checks were worthless on the first pass: an in-page `fetch` cannot
carry the access token, because `api/client.js` keeps it in memory by design,
so both "probes" answered 401 for everybody and proved nothing about who was
asking. Rewritten to go through the router — a school administrator typing
`/platform` now demonstrably lands on `/forbidden`. **This is the third
milestone where the first version of a check tested the harness rather than
the product.**

---

---

## M22 — The sale a school can start itself

M11 built the shop and the ledger. It did not build the conversation between
them, and that gap was larger than it looked: **the only way onto a package
was for somebody at the platform to put you there**, so a school that wanted
a second year had to send an email and wait. The other half was worse —
`Subscription.endsOn` existed, the nightly sweep noticed it, and *nothing
read either*. A school whose term ended a year ago carried on enrolling
students, because the only thing between a lapsed subscription and full use
of the product was a notification nobody had to open.

Seven steps, and the line that matters runs between the fifth and the sixth.

```
  school                            platform
  ------                            --------
  1  request a package      ->
                            <-      2  quote it, freezing the price
  3  accept, with a PO      ->
                            <-      4  raise the invoice
  5  declare the transfer   ->
                            <-      6  confirm the money arrived
                            <-      7  the term starts
```

**Steps 1, 3 and 5 are the only ones a tenant can take, and none of them
changes what the school may use.** A request is a question, an acceptance is
a promise, a declaration is a claim about a bank transfer. The price, the
invoice and the term are all ours. That is the whole security model, it is
why `subscription.request` and `payment.declare` are safe to give a school
administrator, and it is what 68 of the 112 tests are written to attack.

**Declared is not received.** `payments` is the collection `DATABASE.md`
named at M3 and nothing built. Until now an invoice carried
`amountPaidPaise` and a reference string, which answers "how much" and not
one question an accounts department actually asks: who said so, when,
against which transfer, and who checked. `DECLARED` and `CONFIRMED` are
different statuses and only `payment.confirm` — which no tenant role holds —
moves one to the other. Collapse the two and a school buys a year by typing
a number into a text box.

**An invoice's balance is summed, never incremented.** `amountPaidPaise += x`
is correct exactly once per payment and wrong every other time. Summing the
confirmed rows makes a retried confirmation idempotent by construction rather
than by remembering to guard it — and the transition itself is the lock, a
`findOneAndUpdate` filtered on `status: DECLARED`, so exactly one of two
racing operators moves it. The concurrency test found that one: the first
version read, checked and saved, and two parallel confirmations both won.

**A trial is a row in the catalogue, not a checkbox on the sale.** A school
starts it for itself, once ever — checked against the whole subscription
history rather than against what is live, because a finished trial and a
finished paid year both read `EXPIRED`. That is what `Subscription.isTrial`
is for, and the test that proves it takes a trial, expires it, sweeps it and
asks for another.

**A lapse is not a suspension, and conflating them was a real defect.** The
sweep set `School.status = SUSPENDED`, and `authService` refuses a sign-in to
any school that is not operational — so the single account able to renew, the
school administrator, was locked out of the renewal screen by the lapse
itself. The sweep now marks the subscription `EXPIRED` and leaves the tenant
alone; `accessService` reads it on every request.

**Two states, and no third.** `RESTRICTED` is reads, safety, a trip already
running, and paying us. There is no state in which a bus stops reporting, a
child cannot be marked aboard, or an emergency cannot be raised — a lapsed
invoice is an accounting problem and a bus halfway through a route with forty
children on it is not. The exemption list in `accessService` is where that is
written down; the comment above it is not the rule, the list is. What a
lapsed school loses is the ability to **grow**: no new students, buses,
routes, users or assignments.

The gate lives in `resolveTenant`, beside the tenant resolution itself and
for the same reason `attachScope` does: *a middleware of its own is one a new
router can be written without*. A route added next year is covered by a file
nobody has to remember to edit.

### Defects found on the way
| | |
|---|---|
| `Subscription`'s unique index did not say what its comment said | `{schoolId, status}` with a partial filter constrains the **pair**, so it permitted one `TRIAL` and one `ACTIVE` at once — two answers to "what may this school use". Replaced with a unique sparse index on a single field that is the school while live and absent otherwise. The old index is kept: additive, no migration. |
| `query.set(path, undefined)` does not `$unset` | It looks like it removes the field and silently drops the key instead, leaving the stale value. The expired row kept occupying the unique index and the school's **next** subscription was refused — surfacing three steps away as a confirmed payment that started no term. Both models now write `$unset` explicitly. |
| Nothing checked `Quotation.validUntil` | A school could sit on a quotation for a year and then accept last year's price. The field existed from M11 and was decoration. |
| A confirmed payment could lose its activation | Activation threw, the confirmation stood, and a retry answered "already confirmed" — so the school had paid and had no term, with no way back. Activation is now attempted inside a `try`, logged loudly, reported as `activationPending`, and repairable from the request's own row. |
| A quoted request could not be withdrawn | One open request per school is an invariant, so a school that asked for the wrong package and was quoted for it could neither withdraw it nor raise another. Withdrawal now runs up to the moment of acceptance. Found by the browser driver, not by a test. |
| A quotation outlived the request it was raised against | Rejecting or withdrawing a request left its quotation `SENT`. The school was still told "you have a quotation waiting", still shown the form, and could still accept an offer that could never become an invoice — because invoicing reads the request, not the quotation. Ending a request now declines its offer, the server refuses an acceptance whose request is not `QUOTED`, and the screen gates the form on the request rather than on the quotation. Also found by the driver, and for the same reason: every integration test builds its own school, so none of them accumulated a dead quotation. |
| `npm run check:constants` and `npm run check:roadmap` did not exist | `CLAUDE.md` and `ROADMAP.md` have both cited them since M13. Written now — and `check:roadmap` found the summary table stale on its first run, which is exactly the failure the paragraph above it claims to prevent. |
| An interrupted rotation turned the next refresh into "theft" | Found by triaging a dashboard alert rather than by a test. Retiring a refresh token and minting its replacement were two writes; the database stopped answering between them, leaving the family with a spent token and no successor. The client still held the old cookie, so its next refresh was a replay against a family with nothing live in it — and `isToleratedReplay` requires a live token, by design. A replay five seconds after the spend, inside a thirty-second window, was recorded as CRITICAL theft and signed the user out. The two writes are now one commit. `B-37`. |
| The payment form offered yesterday's date | `toISOString().slice(0, 10)` is UTC, so an Indian school after lunch was offered the wrong day as the day it paid. |

### Judgement calls worth recording
| Decision | Why |
|---|---|
| A school with no subscription stays `OPEN` | Absence of a record means nothing has been sold, not that nothing is allowed. Every school predating billing has none, and locking all of them out on deploy is the kind of migration that takes a product down. New schools are put on a package as they are created, so "no subscription" describes history rather than a hole. |
| The kind of request is derived, never accepted | A client that could name `TRIAL` for a paid package would let itself in free. It is the first thing worth trying against the endpoint, so it is the first thing the security suite tries. |
| A renewal that arrives early chains onto the current term | Starting it today would cost a school the rest of a year it had already paid for. Nobody should be punished for being punctual. |
| A paid term does **not** chain onto a trial | A school that buys during its free week starts its paid year now. Adding the rest of the week is a discount nobody agreed to. |
| Over-declaring a payment is refused, not clamped | A school typing ₹500,000 against a ₹5,000 invoice has made a mistake, and silently recording a fifth of it hides the mistake until an operator confirms a figure neither side meant. |
| `expiryAction: SUSPEND` now means "no grace" | It used to mean "also suspend the school". Now that it does not touch the school, grace is the only thing left for the two actions to differ by — and `utils/term.js` is shared by the sweep and the gate so they cannot disagree about it. |
| The platform's "mark paid" writes a payment too | An invoice settled by two different code paths has two different histories. One ledger: every paisa credited is a confirmed `Payment` row, whether a school declared it or an operator recorded a transfer they had already seen. |
| A mid-term **upgrade** chains rather than starting now | Deliberately incomplete. Starting it immediately means crediting the unused remainder, and pro-rata credit has its own arithmetic, its own rounding decisions and its own credit-note record. Chaining never takes away something already paid for, so it is the safe default until that feature exists — and the code says so rather than leaving the next reader to infer it. |

### The alert that was not what it said

The overview screen reported one CRITICAL refresh-token replay, described as
"what theft looks like". Triaging it found the opposite: a database outage
three seconds earlier had interrupted a rotation, and the honest alert was
pointing at a robustness gap in the auth path rather than at an attacker
(`B-37`). The screen was not wrong — a replay outside the grace window with no
live token in the family genuinely is indistinguishable from theft *from where
the server stands*. What was wrong was that the product could create that
state by itself.

Worth recording as a pattern: a security alert that fires on a real condition
can still be a false positive about a real defect, and "the alert is noisy" is
usually the wrong conclusion to reach first.

112 tests (44 flow, 68 attack-shaped) for the sale, plus three for the
rotation fix. `npm run drive:sale` walks all seven
steps in a real browser across four sign-ins, and checks three things the
integration suite cannot: that the price a school is shown is the price on
the invoice it receives, that declaring a payment settles nothing, and that
a school administrator cannot open the Payments tab.

### On the driver, again
It earned its keep twice. It found the withdrawal dead end above, which no
unit test would have — every test creates its own school, so none of them
ever met a school that already had an open request. And its first version
waited for a *toast* to confirm the request had been sent; a toast is shown
either way, so a refused request read as a sent one and the run failed six
steps later on a sign-out blocked by a drawer nobody had noticed was still
open. It now waits for the drawer to close, which is the thing that only
happens on success. **This is the fourth milestone where the first version
of a check tested the harness rather than the product.**

---

---

## M21 — Vehicle incidents

The last collection the specification's `docs/DATABASE.md` named and nothing
built, and the last of the nine critical workflows to close.

What made this one unusual is that **everything either side of it already
existed**. `WORKFLOWS.md §3` is eight steps; six were built. A crew member
could already put a trip into `BREAKDOWN`. `transferBusTemporarily` already
moved children onto another bus without touching their permanent assignment.
Parents were already notified. What was missing was steps 2, 3 and 4 — the
record itself, and therefore the thing that joined the other six to each
other. A breakdown was reported and a replacement bus was sent and *nothing
in the system knew those were the same event*.

The sharpest evidence was a dangling reference: `TransportAssignment.incidentId`
has declared `ref: 'VehicleIncident'` since M3, pointing at a collection that
did not exist. Three years of milestones went past it.

**An incident is not an emergency, and keeping them apart is the design.**
They look similar enough that merging them is the obvious move and the wrong
one. An emergency is a *button*: nothing about it is optional, no validation
can refuse it, everybody is told at once. An incident is a *record*: there is
time to say what happened, it is worked through rather than answered, and
what the office does about it — sending another vehicle — belongs on the same
row. Collapse them and every flat tyre becomes an emergency, and a safety
alert that fires for flat tyres is one nobody reads.

**The crew report; the office triages.** `incident.create` is held by the
crew, the contractor and the office. `incident.update` and `.resolve` are the
office's alone — including against the contractor, because an incident signed
off by whoever was standing next to the bus is self-certifying. Exactly the
split `route_deviation.resolve` already uses, for exactly the same reason.

**Reporting is the one thing that must not fail.** Three side effects hang
off it — the trip moves to `BREAKDOWN`, the vehicle comes off the road, the
office is notified — and every one is conditional and none can refuse the
report. An incident that went unrecorded because a status transition was
illegal is the worst outcome available here.

**Resolving does not put the bus back on the road.** `returnToService` is a
separate tick, off by default. An incident can be closed on paper while the
vehicle is still in the workshop, and a resolution that quietly re-enlists a
broken bus is how a trip gets scheduled onto it the next morning.

The crew screen is built to `CLAUDE.md`'s rule that the crew interface works
on a moving bus — though this one is for a bus that has stopped. Six large
targets for the kind, one sentence, one tick, one button. No bus picker: it
is the bus they are on. No location field: it comes from the device. No
status: it is always open. The tick is phrased as *"the bus cannot
continue"*, a consequence a crew member can judge, rather than as a severity
they would have to grade.

31 tests, including the one that matters most: after a replacement is sent,
the permanent assignment is the **same row, same bus**, and the temporary one
sits beside it. That rule lives in `transportAssignmentService` and the
incident path delegates to it; the test exists to prove the delegation
actually happened rather than being reimplemented here.

### Judgement calls worth recording
| Decision | Why |
|---|---|
| No severity field | `INCIDENT_TYPE` and `INCIDENT_STATUS` were already in `constants/domain.js`; a severity was not. Building to the constants that exist rather than inventing a third axis — `vehicleOutOfService` is the operationally meaningful bit, and it is a fact rather than a judgement. |
| `INCIDENT_TRANSITIONS` duplicates `COMPLAINT_TRANSITIONS` | They are the same five words today by coincidence, not by rule. A complaint and a broken-down bus have no reason to keep agreeing about this, and aliasing them would make the next divergence a refactor instead of an edit. |
| The contractor reaches incidents through `scopeService` | Default-deny meant an undeclared collection returned *nothing* to a contractor, so this had to be declared explicitly. The bus a report names is resolved through the scope's own `Bus` filter rather than by translating the incident filter — one statement of "which vehicles may this principal touch", not two that can drift. |
| Replacement lives on the incident, not on a transport screen | "We sent bus 12 instead" is the answer to "what happened to bus 7". Somebody reading the incident a month later should not have to go looking for it — and routing it this way is what gives the transfer an `incidentId` worth recording. |

---

---

## M10 — Error grouping, client-error capture, a triage screen

Three faults, and `SA-07` was right that they were one fault three times
over: **the errors users actually hit were invisible.**

**Every 4xx was dropped.** The reasoning behind the original rule was sound
as far as it went — nobody wants a row per mistyped URL — but applied to the
whole range it threw away a client build sending a field the server rejects,
a role given a button it cannot use, a mobile app retrying a transition the
state machine forbids. All 4xx, all invisible, all reported weeks later by a
school on the phone. `DROPPED` is now a short list with a reason beside each
entry: 401 is protocol traffic (every tab collects one and refreshes through
it), 404 is a stale bookmark or a scanner walking the URL space, 402 is a
lapsed subscription the billing plane already tracks, 423 is the lockout
working, and 429 never reaches here at all — listed so nobody adds it later
thinking it was an oversight.

**Nothing grouped.** One bad deploy wrote four hundred rows and buried
everything else. Occurrences now collapse onto a fingerprint of code + route
*pattern* + message with its identifiers normalised away. What is
deliberately *not* in the fingerprint matters more than what is: not the
correlation id, which is unique per request and would group nothing; not the
user, school or IP, because "every tenant is hitting this" is the finding and
splitting by tenant hides it; not the raw endpoint, because
`/students/652f…` and `/students/653a…` are one fault; and not the stack,
because a minified frontend stack changes with every build while the bug does
not.

A resolved group is never reopened. A regression after a fix is a new thing to
look at, not a counter ticking up on a row somebody has already closed.

**Frontend crashes were never captured, because there was no error boundary
at all.** A throw anywhere unmounted the entire tree: no message, no way back,
and nothing recorded. `CrashBoundary` now wraps the application, renders
something true — reload, go back to the start, and a correlation id to quote
— and posts the crash to `POST /platform/client-errors`.

Two decisions on that endpoint are worth keeping.

It is mounted **above** `requirePlatformScope`, which makes it the only route
in `platform.routes.js` that is not the platform's own. A parent will never
hold `platform.cross_tenant`, and a parent's white screen is precisely the one
nobody would otherwise hear about. A test asserts a parent can reach it, so
that if the route ever drifts below the guard something says so.

Severity is **fixed at MEDIUM inside the service**, not taken from the
payload. The platform summary alarms on unresolved HIGH and CRITICAL, and an
endpoint every signed-in account can reach must not be able to decide what
wakes an operator at night. A white screen is real and worth triaging; it is
not worth being told it is critical by the thing that crashed.

The boundary imports nothing from `components/ui`. A fallback that renders the
design system cannot be trusted when the design system is what threw — and a
fallback that crashes is worse than none, because React unmounts the tree
anyway and the person loses both the screen and the report.

27 tests.

### Judgement calls worth recording
| Decision | Why |
|---|---|
| The crash endpoint requires authentication | A crash on the sign-in screen is therefore not captured, and that is the trade taken knowingly. An unauthenticated write endpoint on a product holding children's data is a spam and poisoning vector, and an error log an anonymous caller can fill is an error log nobody reads. |
| It answers 200 "accepted", not 201 | The client is telling us something and must not wait on, or care about, what we did with it. Reporting a crash should never be able to cause a second one. |
| Reporting failures are swallowed silently | The endpoint is authenticated (401 on the login screen), rate-limited (429), and the server may be the thing that is down. None of those change what the person sees, and a second error on top of the first helps nobody. |

---

---

## M12 — Analytics, and the three data fixes it needed first

`ROADMAP.md` said this milestone *"needs three data fixes first"* and named
them. That ordering was the whole point: a chart drawn over a field nothing
writes is worse than no chart, because it looks like a measurement.

**`Trip.delayMinutes`** had been declared on the schema since M1 and written
by nothing. It is now written when a trip starts, against a
`scheduledDepartureAt` frozen at creation. *Departure, not arrival* — and
that is a limitation stated rather than papered over: a trip records only
`lastStopArrivedAt`, overwritten at every stop, so there is no per-stop
actual to compare a per-stop plan against. A delay computed from the one
timestamp that survives would be a guess wearing a unit.

**`Bus.capacity` was not historical.** It is a live field an administrator
edits — a vehicle is refitted, a row of seats comes out, somebody corrects a
typo — so measuring last March's trip against today's number means one edit
silently restates every utilisation figure the school has ever seen.
`Trip.busCapacity` is frozen at creation for the same reason the crew are
recorded on the trip rather than read from the bus: this is history, and
history does not get to change when a form is saved. Trips predating the
field are null, and readers count them as *unmeasured* rather than
substituting today's capacity and producing a number that looks like a
measurement.

**`TripStudent` had no `serviceDate`**, so any per-day attendance aggregate
had to join back to `trips`. It is stamped when the manifest is built, with
the index the aggregate needs.

A fourth thing came out of it: `utils/clock.js`. Two fields in this product
are written as "HH:mm" and mean nothing without a place —
`Route.morningStartTime` and `RouteStop.plannedArrival` — and reading "07:30"
as UTC makes every Indian school's morning run appear five and a half hours
late, forever and consistently. That is exactly the kind of error a chart
makes look like a finding.

Then `reportService` and `GET /reports/...` behind `reports.view`, which had
been held by two roles and enforced nothing. Every aggregation opens with
`schoolId` inside `$match`, never a filter applied to the result: an
aggregation that groups first and filters afterwards has already read another
school's documents, and the amount of data crossing a tenant boundary is not
a performance question.

### The screen
Four reports, each a named question rather than a query language — a generic
aggregation endpoint cannot be tenant-checked or indexed, and would have
needed a second permission model of its own. `recharts` had been installed,
chunked and imported in zero files since M9; it now draws something.

**The palette had to be rebuilt.** The obvious green/amber/red fails the
contrast rules: amber against red is ΔE 14.4 at normal vision, below the
floor, and amber against green collapses to 6.2 under protanopia — so a
colour-blind operator reading a punctuality chart would see one band where
there are two. The shipped set passes lightness, chroma, CVD separation and
contrast in both themes, with a legend and a figures-table toggle on every
card so the colour is never the only carrier.

**An unknown outcome is never reported as a known one.** `unmarked` is kept
apart from `absent`, because a rising unmarked line means the crew app is not
being used and a rising absent line means children are not travelling — and
reading the first as the second would send somebody to the wrong problem. A
window with nothing measured returns null, not a perfect score.

The on-time grace is five minutes and the early threshold three. The
asymmetry is deliberate and named in the code: late inconveniences the
school, early strands a child who arrived at the printed time.

### What is not done
`SA-12` is untouched: a school's reports are not the platform's, and a
cross-tenant view is a different `$match`, a different permission and a
different screen. `CO-05` is deliberately not granted — whether a haulage
firm is owed reporting is a product decision, not a data fix — but every
aggregation applies `ctx.scope` and a test asserts the narrowing, so the day
somebody adds one line to `roles.js` is not the day they discover four
aggregations written without a contractor in mind. That is exactly how
`CO-02` and `CO-03` happened.

---

---

## M14 — Finished

All five rows plus the `CA-09` remainder. What follows this heading is the
earlier, honest record of the milestone when only two rows had moved; it is
left in place because the shape of what was missing is worth keeping.

**A hand-written service worker**, not `vite-plugin-pwa` — whose generated
precache list would have pulled Leaflet, Recharts and React Flow, about a
megabyte, onto the crew phone that opens none of them. Navigations are
network-first with the cached shell as the offline fallback; `/api/` and
`/socket.io/` are **never** cached, because a cached `/tracking/fleet` would
put a bus on a parent's map where it was twenty minutes ago.

**The iOS half of `CA-09` is reduced, not eliminated, and the row says so.**
A service worker cannot read geolocation — `watchPosition` belongs to the
page. What actually helps is *installation*: a home-screen app is suspended
far less aggressively than a Safari tab and honours the existing wake lock.
That is why the install prompt sits above the GPS banner on the crew screen
and explains itself in those terms.

**Web push** behind VAPID keys that are optional exactly as `GOOGLE_CLIENT_ID`
is, with a cross-check that refuses half a pair at startup. Subscriptions are
accepted even while push is switched off, so turning it on later needs no
re-opt-in from parents. The client reconciles rather than tracks state —
browser permission, the browser's subscription and the server row expire
independently and nothing tells the other two — and it never prompts on load.

**A per-stop crew screen** that stamps `stopId` on every attendance event
recorded while the crew have marked themselves at a stop. The server
previously always fell back to the manifest's expected stop, so a child
collected a stop early was recorded at a kerb the bus was not standing at.

**A map on the crew trip screen**, with the bus marker taken from *this
phone's own fix* rather than the server's, so it still works in the dead spot
where publishing fails.

Two defects were found and fixed inside this work before it landed.
`pushService.sendToUsers` filtered subscriptions on `schoolId` equality — a
platform operator subscribes with no tenant selected, so their row is stamped
null while the notification carries whichever school raised it, and equality
would have silently dropped exactly the people most likely to want the alert.
A missing push is indistinguishable from a quiet week, which is what makes
that class of bug so durable. And the service worker's stale-while-revalidate
was not held open with `event.waitUntil`, so the browser could kill the worker
before the cache write landed and pin the manifest and icons to their first
version permanently.

---

### The earlier record, when two of five had moved

Recorded honestly rather than claimed. Two of the five rows moved:

**A web manifest exists**, so the application is installable. The service
worker it needs to be useful does not, which means the part of `CA-09` that
matters most is still open: iOS suspends the page when the phone locks, so
the bus stops reporting its position mid-route and the parents' map freezes.
That is a safety consequence, not a convenience one, and it is the single
highest-value thing left in this milestone.

**`/tracking/ping` now carries an idempotency key.** `CLAUDE.md` requires
idempotency for mobile and offline event submission and this endpoint had
none, which made it the one write on the crew path that a retry could
duplicate.

Not reached: VAPID configuration, a push subscription model, writing
`NOTIFICATION_CHANNEL.PUSH` (`PL-11`, `PA-07`), per-stop crew UI (`CA-05`),
and a map on the crew screen (`DR-07`).

---

## The last rows: everything that was amber or pending

What follows closed the final six rows. Three of them had sat for months
against a blocker that turned out to be the wrong diagnosis.

**`SC-20` — bulk student import — did not need file storage after all.** The
row had been waiting on `PL-27` since M13. The sheet is read in the browser
with `FileReader` and sent as text, so nothing is uploaded and nothing is
stored — which also means there is no file sitting on a server afterwards
holding four hundred children's names and dates of birth, the kind of thing
that is easy to create and very hard to remember to delete.

Two phases, and the first writes nothing: a preview returns a verdict per row
— create, skip, or the reasons it is wrong — and only then is there a button
that writes. An import that writes on the first click is one where the
registrar discovers at row four hundred that the class column was mis-mapped
and cannot tell which of the first three hundred and ninety-nine landed. Every
row is judged independently, so one pass reports everything wrong with the
file rather than turning a four-hundred-row sheet into four hundred round
trips.

Two refusals are the substance of it. **A class is resolved by name and never
created**, because an import able to invent the school's structure would split
a year group in two on one trailing space, silently and permanently. And **a
child already on file is skipped, never updated**, because overwriting is a
different operation with different consequences — a mis-mapped column would
rewrite four hundred existing children — and it should have to be asked for.

The seat limit is checked once against the whole file rather than per row.
`createStudent` enforces it per student and would have done so here too, but
row by row, so a file three over the limit would write everything up to the
limit and then start failing. Saying so before anything is written is the
difference between a refusal and a mess. It is deliberately **not one
transaction**: three hundred children written and four refused is a better
outcome than three hundred and four rolled back over one bad row, and the
admission number being the key is what makes a part-finished import safe to
repeat.

**`SA-13` and `SA-23` were both blocked on the same line** — `Announcement`
`.schoolId` is required — and the obvious fix was to make it optional. That
was the wrong one. `CLAUDE.md`'s first non-negotiable rule is that every
school-owned resource is tenant-scoped by `schoolId`, and the moment one
document in that collection has none, every query over it needs a second rule
for the exception: the office's list, the receipt join, the archive sweep, the
tenant guard in the repository. One of those would eventually be written
without it, and the failure would be one school's announcement appearing in
another's centre.

So a broadcast is a separate record on the platform plane that **fans out into
one ordinary, fully tenant-scoped announcement per school**. Each copy resolves
its own audience, writes its own receipts and is acknowledged by its own
people, because it *is* an ordinary announcement — nothing downstream of it
learns a new case. `SA-23`, a direct word to one school's administrators, is
the same mechanism with a list of one: a message to one school and a message
to forty differ only in the length of a list.

A school with nobody in the addressed group is recorded as a failed delivery
rather than stopping the other forty. That is the ordinary case, not an
exceptional one — a school with no crew enrolled yet, told something addressed
to crew — so `PARTIAL` is an outcome rather than an error, and the record
shows what happened per school. "We told everybody" is a claim somebody will
have to check.

**`SA-12` — platform analytics — is the one place in this product where not
filtering by `schoolId` is correct**, which is exactly why it is a module of
its own rather than a flag on `reportService`. Its functions take a window and
**no `ctx` at all**, so there is no tenant to pass them and no branch inside
the four aggregations whose job is to be unconditionally tenant-scoped. The
protection is structural rather than a check.

The row worth opening the screen for is "gone quiet": children on the roll and
no trips in the window. A tenant that has stopped running buses has usually
stopped using the product, and nobody finds that out from a billing report
until the renewal — by which time the conversation is about a refund rather
than about what went wrong. Revenue counts **confirmed** payments at the
amount that actually arrived, not the amount a school typed; counting
declarations would let any tenant inflate the chart by filling in a form.

**`SA-14` — bulk operations — did not need `PL-27` either.** An operator
suspending eleven schools at the end of a billing cycle is not uploading a
file, they are ticking rows in a list they are already looking at. It is
deliberately a loop rather than an `updateMany`: one query would be faster and
would route around the audit row per school, the suspension timestamp, the
reason, and the clearing of both on reinstatement. The tests check the side
effects rather than the status field, because the status field is the one
thing `updateMany` would get right. There is no "all schools" switch — a bulk
endpoint that accepts one is a keystroke away from suspending the entire
customer base.

**`CO-06` — the contractor portal — finally stopped being the admin shell
with rows removed.** The isolation underneath had been done since `PL-28` and
`CO-07` had given a firm its own landing page; what was left was that the
thing on screen still read as a school's product. There is now a navigation of
its own rather than a filter over the school's: groups named from the firm's
side, no directory containing one row, and the school's own publishing screens
absent, because announcements and the calendar are the school's channels *into*
the firm and they arrive through the notification bell. Every screen it points
at is the same component the school sees; the narrowing is `scopeService` on
the server, and nothing in the navigation is a security control.

**One row is left and it is not code.** `CO-05`, limited operational reporting
for contractors, has its surface built and every aggregation already applying
`ctx.scope` with a test asserting the narrowing — so the day somebody grants a
contractor `reports.view` is not the day they discover four aggregations
written with no contractor in mind, which is exactly how `CO-02` and `CO-03`
happened. Granting it is a commercial judgement about what a haulage firm is
owed, and it is deliberately not taken here.

### One defect found on the way

`PATCH /platform/schools/bulk-status` was first registered after
`/schools/:schoolId`, so Express matched it as that route with
`schoolId: "bulk-status"`, failed the object-id check and answered 422 — a
validation error for a request that was never invalid. It is the same class
of fault as the literal-path orderings already noted elsewhere in this file,
and it is worth recording once more because it fails as a *validation* error
rather than as a 404, which is the thing that makes it read as a client bug.

---

## Closing the partial rows

Six rows that said "the API is reachable and nothing consumes it", or "correct
by design, worth confirming". Working through them found the most serious
defect of the session.

**`PA-05` and `PA-06` — a child's journey.** A parent has held `route.view`,
`stop.view` and `child.transport.view` since M3, and both endpoints answered.
Nothing in the parent shell called either, so a guardian could see today's
live position and nothing else: *which stops does this bus make* and *did she
get on yesterday* had no screen at all. `/family/journey` now carries both,
on one page rather than two, because they are the same question at two
tenses — the route is the plan, the history is what happened, and putting
them together is what lets a parent notice the bus has stopped calling at
the stop it is supposed to. History is grouped by day, because a parent reads
it as "yesterday", not as a stream.

**And building it found `B-39`, a critical leak.**
`GET /students/:id/attendance` admitted `child.transport.view` — which every
parent holds — and `studentHistory` scoped on `schoolId` alone. Any parent
could read **any child in their school**: every boarding, every stop, every
bus, every timestamp, by walking ids. `requireOwnChild` already existed and
was applied to the student *record*; it had never been applied to the child's
*movements*, which is the more sensitive of the two.

It survived because the row was filed as a missing **screen**. "The API is
reachable; no parent screen consumes it" invites you to read it as a gap in
the UI, so nobody asked what the API would do once something did consume it.
That is worth remembering: a row that describes what is missing can hide what
is wrong.

**`TM-06` — confirmed rather than assumed.** The row said "correct by design;
worth confirming the UI hides the create actions". All three create
affordances on `PeoplePage` are gated, and a transport manager holds none of
the seven relevant create permissions. The server refuses regardless; the UI
does not offer what it would refuse.

**`PL-04`** followed `SA-07` out of amber when M10 landed.

**`CO-06` moved but is not done.** `notRoles` is a new nav mechanism and the
inverse of `roles`: `roles` narrows an item to the role it was built for, this
removes an item a role can open and has no reason to. A haulage firm holds
`contractor.view` to read its own record, and a Contractors directory
containing exactly one row — itself — is the clearest symptom of a portal
that is really the admin shell with rows filtered out. Recorded as still
amber: the shell underneath is unchanged.

---

## Vehicles with one person on them

A school asked what happens on a minivan. Sixteen seats, one driver, no
caretaker — and in this product, until now, the answer was that nothing
happened: the trip ran, the manifest sat there, and not one person aboard held
`student.board`. The children on the smallest vehicles were the ones nothing
was recorded about.

The rule it collided with is a real one and is not weakened here. A driver must
not be working a student list while the vehicle is moving. What was wrong was
expressing that as *a permission the role does not hold*, because a permission
set is built at sign-in and the question is about a vehicle.

`Bus.crewMode` is now the school's declaration, per vehicle:
`DRIVER_AND_CARETAKER` or `DRIVER_ONLY`. `DRIVER` gains `manifest.view`,
`student.board`, `student.offboard` and `student.mark_absent`, and holding them
grants nothing on its own — the same shape `crew.message.send` has had since
M20. `services/crewAuthority.js` admits a driver only when the trip's frozen
`crewMode` is `DRIVER_ONLY` **and** they are that trip's driver. A driver
signed in at the depot cannot mark a child onto somebody else's van.

**The trip holds the decision, not the bus.** `crewMode` is snapshotted onto
each trip at creation, beside `busCapacity` and `scheduledDepartureAt`, for a
stronger reason than either of those: it records who was *permitted* to mark a
child aboard. An attendance event is permanent and has to stay explicable years
later, so the authority behind it cannot be a live field somebody may flip next
term.

Three refusals fall out of it, and all three are refusals rather than silent
corrections:

- A driver-only bus cannot name a caretaker — in the model and again in
  `busService`, since `findOneAndUpdate` runs no document validators.
- A trip on a driver-only bus cannot be created without a driver. Nobody else
  can record anything on it, and the place to find that out is a form in the
  office, not a kerb at half past six.
- Naming a caretaker on a driver-only bus is rejected, not dropped. Silently
  ignoring it would leave a caretaker believing they were rostered onto a bus
  that will never show them a manifest.

**Two things that looked like code changes and were not.** The organisation
chart carried a permanent amber "No caretaker assigned" on every van — a gap
no school could ever close, which is not a gap but noise that teaches people to
ignore the colour. It is gone for driver-only vehicles. And `createMany` in the
trip drawer applied one caretaker to every bus in the batch; against a mixed
fleet the vans would have answered 409, which that helper reports as *already
exists*, so a morning's minivans would quietly not have been created. Per-bus
overrides now win over the batch.

The driver of a two-crew bus still sees the student list, read-only, with one
line at the top saying why. Hiding it was the obvious move and the wrong one:
the moment a driver needs that screen most is the moment the caretaker cannot
help — a breakdown, an evacuation — and *who is on my bus* is a safety
question. A safety answer is never worth hiding behind a role.

Seeded as `VAN-009` with `vikram.salunkhe@xyzschool.test`, so the flow is
demonstrated rather than described, and the simulator and the story seeder fall
back to the driver where there is no caretaker to borrow.

---

## M23 — Ask: a conversational layer over the CRM

**The problem was never missing information. It was the length of the path to
it.** To learn which bus a child is on, who drives it, and what that driver's
number is, an administrator opened the organisation chart, found the child,
read their assignment, navigated to the bus, then to the driver. Three screens
and a mental join, across a product with 136 delivered capabilities spread over
twenty-four frontend modules. Every one of those facts was already one API call
away from each other; nothing joined them in one question.

So: one box in the shell, Ctrl-K from anywhere, read-only.

**The constraint decided the architecture, and it was arithmetic rather than
taste.** Google cut the Gemini free tier in April 2026. A flash model now reads
at roughly ten calls a minute and a couple of hundred a *day*, set per project,
with some projects seeing far less. A conventional tool-calling assistant spends
two calls per question — one to choose the tool, one to narrate the result —
which is about 125 questions a day for the entire deployment, across every
tenant. One busy office exhausts that before lunch.

A chatbot built the obvious way would therefore have been a feature that stops
working by eleven o'clock on the day somebody discovers it. So the model is not
the engine. A deterministic resolver sits in front of it: twenty-two question
shapes matched on the sentence, each naming a tool and a template, answered in
about five milliseconds for nothing. Twenty-seven of twenty-eight real phrasings
tried during the build were answered with zero model calls. The one that was
not — *"why did the bus not come this morning and what should I tell the
parent"* — is exactly the kind that should cost something.

**Nineteen tools, and not one of them touches a collection.** Each wraps a
service that already existed, called with `contextFrom(req)`. That is the whole
safety argument: the tenant boundary, the relationship scope and every
permission are enforced in `tenantRepository.scope()` exactly where they are
enforced for a screen, because this feature added no new data access at all.
There is no query written anywhere under `services/assistant/`. The alternative
everybody reaches for first — letting the model write a MongoDB filter — steps
over `scope()` entirely, and one hallucinated clause reads another school's
children.

**The declaration set is the security boundary, not the refusal.** A tool whose
permission the asker does not hold is never described to the model. That is
strictly stronger than refusing the call afterwards: the model cannot be talked
into asking for a capability it was never told exists, which is what makes an
instruction injected into a student's notes field unable to name one. The
returned call is validated against the same list on the way back, because a
boundary enforced in one direction is one you are trusting the other side to
respect. Tested from both ends.

**No child's phone number reaches Google.** Contact fields in a tool result are
swapped for opaque tokens before the payload leaves and substituted back after
the model has written its sentence. Names are not tokenised, and that is a
decision rather than an oversight: they are load-bearing — *"which bus is Aarav
on"* cannot be answered by a model that cannot read "Aarav" — and the audience
for this milestone can already read every one of those records on a screen. The
fields that add nothing to the model's reasoning and everything to the harm of a
leak are the ones withheld.

**Two things the build found that the plan had only guessed at.**

The first was `gemini-2.5-flash`, the obvious model to name and the one every
example uses. It answers 404 to a new key: *"no longer available to new users"*.
The model name was already an environment variable rather than a constant, for
exactly this reason, so the fix was one line in `.env` instead of a redeploy —
but the default in `env.js` had been wrong, and a plan that had not anticipated
it would have shipped a feature that was broken on arrival for every new
deployment. It now carries the `curl` that lists what a key actually serves.

The second was in our own wiring. The shell mounts the trigger button three
times — the rail, the small-screen header, and a hidden one for the narrow rail
— and the first version put the Ctrl-K listener inside the button. Three
listeners, so the shortcut opened three stacked dialogs and Escape closed one of
them. The state and the shortcut now live in an `AskProvider` above all three,
which is the only place a shortcut can be registered once.

**Degrading is a 200, not an error.** With no key, or with the day's budget
spent, the endpoint still answers everything the resolver knows and says which
mode it is in. `ASSISTANT_UNAVAILABLE` and `ASSISTANT_QUOTA_EXHAUSTED` map to
200 in `ERROR_STATUS` deliberately: the assistant answered, it simply answered
without the model, and a 503 would make the one path that costs nothing look
like an outage. The budget counter **fails closed** when Redis is unreachable,
which is the opposite of what `rateLimit.js` does and deliberately so — failing
open there briefly unthrottles our own CPU, while failing open here spends a
rationed external resource with no way to stop it.

The test suite never calls Google. `tests/setup.js` deletes `GEMINI_API_KEY`
after loading `.env`, so a developer with a real key does not spend the
deployment's daily budget on every run, and the suite does not depend on a third
party being up. That also means the no-model path — the one a deployment without
a key actually runs — is the one under test.

77 tests: 44 on the resolver with no network and no database, 18 written as
attacks against the tenant and permission boundaries, and 15 on the templates —
every one of those last a sentence the first version got wrong against real
seeded data, found by running the thing rather than by reading it.

Not built, deliberately: any write tool. The assistant cannot create a trip
because no function exists that would, and that is the enforcement rather than a
convention. `ROADMAP.md` carries the rest — navigation, proactive alerts, a
parent assistant, crew voice, and confirmed writes last.

---

## Deferred to a later plan

Reports and analytics · packages, subscriptions, purchase orders and
invoices · public marketing site and SEO · SMS/WhatsApp channels · QR/OTP
pickup verification.

`ROADMAP.md` now carries all of these as numbered rows against a milestone —
nothing on this list is unscheduled any more. The data model is designed so they
drop in without reshaping the core.
