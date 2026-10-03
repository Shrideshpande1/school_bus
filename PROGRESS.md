# Build Progress

Living tracker for the School Bus Management SaaS build. Updated at every milestone
boundary. See `CLAUDE.md` for the coding contract and `docs/` for domain detail.

**Scope delivered:** the vertical slice from authentication through live GPS
tracking (context-pack Phases 1–4), complete and verified in a browser.
Deferred work is listed at the bottom.

**358 tests** — 332 backend, 26 frontend — plus eight Playwright drivers that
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

---

## Deferred to a later plan

Contractor self-service portal · vehicle and driver document expiry · complaints ·
announcements · reports and analytics · subscriptions, plans, payments and feature
flags · public marketing site and SEO · SMS/WhatsApp channels · QR/OTP pickup
verification.

The data model is designed so these drop in without reshaping the core.
