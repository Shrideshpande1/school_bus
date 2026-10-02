# Roadmap

Every capability the product was specified to have, grouped by the role that uses it,
with its real status. This is the file to resume from.

The source of truth for *what was promised* is the untouched specification pack at
`school-bus-management-ai-context/` — chiefly its `docs/PRODUCT.md` (scope per role) and
`docs/WORKFLOWS.md` (the nine critical flows). The source of truth for *what exists* is
`backend/src/routes/v1/`, `frontend/src/router/index.jsx` and `backend/src/models/`.

| | Meaning |
|---|---|
| ✅ | Done end to end — API, screen and tests |
| 🟡 | Partial — the row says exactly what is missing |
| ⬜ | Pending — the row names the milestone that will close it |
| ⛔ | Deferred by an explicit decision, not an oversight |

IDs are stable. `BUGS.md` rows and commit messages cite them.

## Where things stand

| Area | ✅ done | 🟡 partial | ⬜ pending | ⛔ deferred |
|---|---|---|---|---|
| System Admin | 5 | 2 | 8 | 2 |
| School Admin | 13 | 3 | 5 | 2 |
| Transport Manager | 5 | 1 | 2 | — |
| Contractor | — | 4 | 1 | 1 |
| Driver | 5 | 1 | 1 | — |
| Caretaker | 5 | 1 | 2 | — |
| Teacher | 3 | — | 1 | — |
| Parent | 4 | 2 | 3 | 1 |
| Platform and infrastructure | 13 | 1 | 2 | 2 |
| **Total** | **53** | **15** | **25** | **8** |

Milestones M0–M9.2 are delivered and recorded in `PROGRESS.md`. Each row below carries
the milestone that will close it.

**The counts above are generated from the rows, not typed.** `npm run check:roadmap`
recounts them and fails if they disagree — they were wrong once, by hand, which is why.

## What is actually left

In plain terms, so the status does not have to be read off coloured marks.

**Four defects, all the same shape — an API that works with no screen in front of it.**
These block real use today and are the next thing to do:

| | Blocked capability | Rows |
|---|---|---|
| ~~1~~ | ~~Create a trip from the UI~~ — **fixed M9.3** | `SC-11` · `B-03` |
| ~~2~~ | ~~Register and revoke a device~~ — **fixed M9.3** | `SC-12` · `B-04` |
| 3 | Route deviations cannot be **seen or resolved** | `SC-16`, `CA-07` · `B-02` |
| 4 | A school has **no settings screen** | `SC-13`, `SA-03` · `B-05` |

**Five milestones of new work**, in the order planned:

| | Delivers | Rows |
|---|---|---|
| M10 | Error grouping, client-error capture, a triage screen | `SA-07` |
| M11 | Plans, trials, entitlements, invoices, billing | `SA-08`–`SA-11`, `SA-15`, `SC-19` |
| M12 | Analytics and charts — **needs three data fixes first**: `Trip.delayMinutes` is declared and never written, `Bus.capacity` is not historical, `TripStudent` has no `serviceDate` | `SA-12`, `SC-18`, `CO-05` |
| M13 | Announcements and bulk import | `SA-13`, `SA-14`, `SC-17`, `SC-20`, `TE-04`, `PA-08` |
| M14 | Installable PWA, web push, crew navigation | `PL-10`, `PL-11`, `PA-07`, `DR-07`, `CA-05` |

**Not scheduled, and not forgotten** — real gaps with no milestone yet: vehicle incidents
(`SC-15`, half of Workflow §3), complaints (`SC-21`, Workflow §8), the contractor portal
(`CO-01`–`CO-06`), document upload (`SC-22`), caretaker-to-parent contact (`CA-08`), and
a parent screen for transport history and stops (`PA-05`, `PA-06`).

**Deferred by an explicit decision**, not oversight: the payment gateway (`SA-16`),
infinite scroll (`PL-16`), QR/OTP pickup (`SC-23`), SMS and WhatsApp (`PA-10`), the
marketing site (`PL-12`), and support/ticketing (`SA-17`).

---

## System Admin

Spec: *Manage schools · Plans/subscriptions · Payments · Platform analytics ·
Error/security/audit logs · System settings · Support*

| # | Capability | Status | Where / why |
|---|---|---|---|
| SA-01 | Create a school, with its first administrator | ✅ | `POST /platform/schools` · Platform → Schools → Add school · M8 |
| SA-02 | List schools with usage counts | ✅ | `GET /platform/schools` · M7 |
| SA-03 | Edit a school's profile, settings and features | 🟡 | `PATCH /platform/schools/:schoolId` exists; `SchoolFormModal` has **no controls for `settings` or `features`**, so twelve fields are unreachable · M11 |
| SA-04 | Suspend / reinstate a school, with a reason | ✅ | `PATCH /platform/schools/:schoolId/status` · M7 |
| SA-05 | Act inside any tenant, audited | ✅ | `x-school-id` + `SchoolSwitcher` · every use writes a `CROSS_TENANT_ATTEMPT` row · M7. Self-heals when the stored school is gone (`B-15`) |
| SA-06 | Platform summary counts | ✅ | `GET /platform/summary` · M7 |
| SA-07 | Read error, security and audit logs | 🟡 | All three exist. **Every 4xx is dropped** by `errorLogService.shouldPersist`, so the errors users actually hit are invisible; no grouping, so one bad deploy buries everything; frontend crashes are never captured at all · M10 |
| SA-08 | **Subscription plans** | ⬜ | No model, route or screen. `subscription.view`/`subscription.manage` exist and enforce nothing · M11 |
| SA-09 | **Free trial that expires** | ⬜ | `School.status` defaults to `TRIAL`; nothing stores an end date, so it never ends · M11 |
| SA-10 | **Entitlements — seat and feature limits** | ⬜ | `School.features` has six flags **read by nothing** · M11 |
| SA-11 | **Invoices** | ⬜ | Issue, mark paid by hand, void · M11 |
| SA-12 | **Cross-school analytics and charts** | ⬜ | `recharts` is installed and chunked and imported in zero files · M12 |
| SA-13 | **Announce to schools** | ⬜ | `NOTIFICATION_EVENT.ANNOUNCEMENT` exists and the fan-out would carry it today; no publication record · M13 |
| SA-14 | **Bulk operations** | ⬜ | One batch endpoint exists to copy: `POST /trips/attendance/sync` · M13 |
| SA-15 | Platform-wide system settings | ⬜ | `system_settings.manage` enforces nothing. Per-school settings exist; platform-wide ones do not · M11 |
| SA-16 | Payment gateway | ⛔ | Deferred by decision. M11 reserves `provider.{name,customerRef}` as the seam |
| SA-17 | Support / ticketing | ⛔ | No model, route, screen or permission. Not scheduled |

---

## School Admin

Spec: *School setup · Contractors · Buses · Drivers/caretakers · Students/parents ·
Classes/sections · Routes/stops · Trips · Live fleet · Announcements · Complaints ·
Incidents/emergencies · Reports · Documents*

| # | Capability | Status | Where / why |
|---|---|---|---|
| SC-01 | Contractors | ✅ | `/contractors` · `ContractorsPage` · M3 |
| SC-02 | Buses, with the ownership rule | ✅ | `/buses` · `BusesPage` + `BusFormModal` · M3 |
| SC-03 | Routes and stops, reorderable | ✅ | `/routes`, `/stops` · `RoutesPage` · M3 |
| SC-04 | Classes and sections | ✅ | `/classes` · People → Classes · M7 |
| SC-05 | Students | ✅ | `/students` · `StudentsPage` · M3 |
| SC-06 | Transport assignments, effective-dated | ✅ | `/transport-assignments` · ADR-005 · M3 |
| SC-07 | Drivers, caretakers, teachers | ✅ | People → tabs, with compliance expiry flagged · M7 |
| SC-08 | Parent accounts, linked to children | ✅ | `POST /users` · People → Parents · M8 |
| SC-09 | Crew logins for staff | ✅ | "Login" on a staff row · M8. Both sides of the staff↔account link are written together since M9 (`B-06`) |
| SC-10 | Live fleet map | ✅ | `GET /tracking/fleet` · `LiveFleetPage` · M5 |
| SC-11 | Trips — view, manifest, timeline, reconciliation | ✅ | Reads plus `CreateTripsDrawer` — one run per bus, reported per bus · M9.3 |
| SC-12 | Devices | ✅ | `BusDevicesDrawer` from each bus row — register, revoke, last reported · M9.3 |
| SC-13 | School setup — own settings | 🟡 | Only reachable through the platform plane, which needs `platform.cross_tenant`. A school admin holds `school.update` and has **no settings screen** · M11 |
| SC-14 | Emergencies | ✅ | `/emergencies` · `SafetyPage` + crew SOS · M6 |
| SC-15 | **Vehicle incidents** | 🟡 | `INCIDENT_TYPE`/`INCIDENT_STATUS` and four `incident.*` permissions exist; **no model, no router, no screen**. A crew member can set a trip to `BREAKDOWN`, and `transport-assignments/transfer` accepts an `incidentId` nothing can produce · not scheduled |
| SC-16 | **Route-deviation review and resolution** | 🟡 | `RouteDeviationEvent` is written by `geofenceService` and **has no route at all** — counted on the dashboard, never listable or resolvable · M9 (`B-02`) |
| SC-17 | **Announcements** | ⬜ | `WORKFLOWS.md §9`. No model, route, screen or permission · M13 |
| SC-18 | **Reports and analytics** | ⬜ | `reports.view` exists and enforces nothing · M12 |
| SC-19 | **Billing — plan, usage, invoices** | ⬜ | M11 |
| SC-20 | **Bulk student import** | ⬜ | M13 |
| SC-21 | **Complaints** | ⬜ | `WORKFLOWS.md §8`. Nothing exists · not scheduled |
| SC-22 | Document upload and expiry alerting | ⛔ | `Bus.documents` and staff expiry dates exist; no upload route, no storage decision · not scheduled |
| SC-23 | QR / OTP pickup verification | ⛔ | On the deferred list since M6 |

---

## Transport Manager

No section in `PRODUCT.md` — scope is defined by its permission bundle in
`backend/src/constants/roles.js` (41 permissions).

| # | Capability | Status | Where / why |
|---|---|---|---|
| TM-01 | Operations dashboard | ✅ | `/dashboard` · M7 |
| TM-02 | Fleet, routes, assignments | ✅ | Same screens as the school admin, same permissions |
| TM-03 | Trips, including reconciliation override | ✅ | `trip.override_reconciliation` · M4 |
| TM-04 | Live tracking | ✅ | M5 |
| TM-05 | Emergencies | ✅ | M6 |
| TM-06 | People — read and update, no account creation | 🟡 | Correct by design; worth confirming the UI hides the create actions · M9 |
| TM-07 | Reports | ⬜ | Holds `reports.view`, which enforces nothing · M12 |
| TM-08 | Incidents and deviations | ⬜ | Holds all four `incident.*` and `route_deviation.view/resolve`; none is enforced anywhere · deviations next (`B-02`), incidents not scheduled (`SC-15`) |

---

## Contractor

Spec: *Own buses · Own drivers/caretakers · Vehicle documents · Assigned routes/trips ·
Limited operational reporting*

| # | Capability | Status | Where / why |
|---|---|---|---|
| CO-01 | See only their own buses | 🟡 | **Enforced server-side** by `contractorScope()` in `busService` and `requireOwnContractor` — correct and tested. Reached through the shared admin screen; there is no contractor portal · not scheduled |
| CO-02 | Own drivers and caretakers | 🟡 | Holds create/update; served by the shared People screen with **no contractor-scoped filter** in `people.routes.js` · not scheduled |
| CO-03 | Assigned routes and trips | 🟡 | Shared screens, no contractor-specific view · not scheduled, with the rest of the contractor portal |
| CO-04 | Vehicle documents | 🟡 | See `SC-22` — not scheduled |
| CO-05 | Limited operational reporting | ⬜ | Does not hold `reports.view`, and no reports surface exists · M12 at the earliest |
| CO-06 | Self-service portal | ⛔ | On the deferred list. `School.features.contractorPortal` exists and gates nothing |

---

## Driver

Spec: *Assigned trip · Navigation · Vehicle checklist · Start/end trip · Vehicle issue ·
Emergency*

| # | Capability | Status | Where / why |
|---|---|---|---|
| DR-01 | Today's assigned trip | ✅ | `GET /trips/mine` · `CrewTripPage` · M4 |
| DR-02 | Vehicle checklist, gating trip start | ✅ | `POST /trips/:tripId/checklist` · M4 |
| DR-03 | Start and end a trip | ✅ | M4 |
| DR-04 | Emergency SOS, always visible | ✅ | `CrewEmergencyPage` + `CrewLayout` · M6 |
| DR-05 | Deliberately **cannot** record attendance | ✅ | Holds `trip.start`, not `student.board`. Tested · M4 |
| DR-06 | Report a vehicle issue | 🟡 | Only as a trip-state change to `BREAKDOWN`. No incident record is created · see `SC-15`, not scheduled |
| DR-07 | Navigation | ⬜ | No map in `modules/crew/` — `MapView` is used only by the fleet and parent screens · M14 |

---

## Caretaker

Spec: *Student manifest · Boarding/offboarding · Absence · Stop workflow ·
Incident/emergency · Parent contact through approved channels*

| # | Capability | Status | Where / why |
|---|---|---|---|
| CA-01 | Student manifest | ✅ | `CrewManifestPage` · M4 |
| CA-02 | Board and offboard, idempotent | ✅ | `clientEventId` + unique index · M4 |
| CA-03 | Mark absent | ✅ | M4 |
| CA-04 | Works offline, drains on reconnect | ✅ | IndexedDB outbox → `POST /trips/attendance/sync` · M4 |
| CA-05 | Stop workflow | 🟡 | Geofence events fire server-side and drive notifications; **no per-stop UI** — no arrival confirm, no per-stop grouping of children · M14 |
| CA-06 | Emergency | ✅ | M6 |
| CA-07 | Pick a reason for a route deviation | ⬜ | `DEVIATION_REASON` constants exist, `route_deviation.create` is held — no route, no screen · `WORKFLOWS.md §4 step 4` · M9 (`B-02`) |
| CA-08 | Contact a parent through approved channels | ⬜ | Nothing exists; the caretaker holds no parent-facing permission · not scheduled |

---

## Teacher

Spec: *Own class · Relevant student transport status · School announcements*

| # | Capability | Status | Where / why |
|---|---|---|---|
| TE-01 | Sign in and land somewhere useful | ✅ | `/my-classes` · `MyClassesPage` · M9. `/dashboard` is now permission-gated too, so no role can be sent to a screen it cannot read |
| TE-02 | See own classes only | ✅ | `teacherService.classScopeFor()` narrows students and classes by relationship, not role · 14 tests · M9 |
| TE-03 | Transport status for their class | ✅ | `GET /me/classes` returns each child's bus, route and whether the assignment is temporary · M9 |
| TE-04 | School announcements | ⬜ | See SC-17 · M13 |

---

## Parent

Spec: *Own children · Live bus · Route/stops · Boarding/offboarding notifications ·
Announcements · Complaints · Contact · Transport history*

| # | Capability | Status | Where / why |
|---|---|---|---|
| PA-01 | Own children, and nobody else's | ✅ | `GET /me/children` takes no identifier by design; `requireOwnChild` elsewhere · M3 |
| PA-02 | Live bus, scoped to their own children | ✅ | Scoped **inside the service**, not the UI — the fix for the M5 leak, ADR-022 |
| PA-03 | Boarding / offboarding notifications | ✅ | In-app inbox + live socket · M6 |
| PA-04 | Must choose their own password on first sign-in | ✅ | M8 |
| PA-05 | Route and stops | 🟡 | Holds `route.view`/`stop.view` and the API is reachable; **no parent screen consumes it** · M12 |
| PA-06 | Transport history | 🟡 | `GET /students/:id/attendance` is reachable with `child.transport.view`; **no parent screen consumes it** · M12 |
| PA-07 | Push notifications | ⬜ | `NOTIFICATION_CHANNEL.PUSH` is in the enum; only `IN_APP` is ever written · M14 |
| PA-08 | Announcements | ⬜ | See SC-17 · M13 |
| PA-09 | Complaints | ⬜ | See SC-21 · not scheduled |
| PA-10 | Email / SMS / WhatsApp delivery | ⛔ | Channels are in the enum; adapters deferred by `CLAUDE.md` |

---

## Platform and infrastructure

| # | Capability | Status | Where / why |
|---|---|---|---|
| PL-01 | Multi-tenancy by `schoolId`, derived from the principal | ✅ | Three layers: middleware, repository, relationship guards · M1 |
| PL-02 | Permission-based RBAC, 80 permissions, no role checks at call sites | ✅ | M1 |
| PL-03 | Rotating refresh tokens with reuse detection | ✅ | M1 |
| PL-04 | Audit, security and error logs | 🟡 | See `SA-07` · M10 |
| PL-05 | Live GPS in Redis, sampled history in Mongo | ✅ | M5 |
| PL-06 | Route-deviation detection behind three gates | ✅ | Detection only; see SC-16 for the handling |
| PL-07 | Stale-GPS escalation | ✅ | 30s / 2min / 5min, one notice per level · M5 |
| PL-08 | Notification fan-out on a queue | ✅ | M6 |
| PL-13 | Shared design language, light and dark | ✅ | Follows `soft-tracker`'s `UI_GUIDELINES.md` · `docs/UI.md` records the three departures · M9.1 |
| PL-14 | Right-side drawers for forms and detail panels | ✅ | `components/ui/Drawer.jsx` · ten forms migrated; confirmations stay modal · M9.2 |
| PL-15 | Table search, sorting, refresh, tooltips | ✅ | Three-state server-side sorting against the repositories' allowlist · M9.2 |
| PL-17 | Horizontal top navigation | ✅ | Matches the reference's shell; scrolls sideways with chevrons, drawer below `lg` · M9.3 |
| PL-18 | Table summary chips and "showing X of Y" | ✅ | The totals that answer "what is in here" before a row is read · M9.3 |
| PL-16 | Infinite scroll on tables | ⛔ | Deferred by decision — the look is adopted, the mechanism is not. `docs/UI.md` |
| PL-09 | Eight Playwright browser drivers | ✅ | M6–M9, including `drive:journey`, which builds a school from nothing and writes a defect list rather than stopping at the first failure |
| PL-10 | **Installable PWA + offline shell** | ⬜ | `frontend/public/` holds one file. The outbox protects writes, not the app shell · M14 |
| PL-11 | **Web push** | ⬜ | No `web-push`, no VAPID keys, no subscription model · M14 |
| PL-12 | Public marketing site and SEO | ⛔ | On the deferred list |

---

## Workflow coverage

`docs/WORKFLOWS.md` defines nine critical flows. Six are complete.

| § | Workflow | Status |
|---|---|---|
| 1 | Morning boarding | ✅ all 8 steps |
| 2 | Drop-off | ✅ all 6 steps |
| 3 | Bus breakdown | 🟡 steps 1 and 4–8; **steps 2–3 need an incident record** (SC-15) |
| 4 | Route deviation | 🟡 steps 1–3 detect correctly; **steps 4 and 6 have no route and no screen** (SC-16) |
| 5 | Emergency | ✅ all 6 steps |
| 6 | End-trip reconciliation | ✅ blocks, with an audited override |
| 7 | Student changes bus | ✅ effective-dated, history preserved |
| 8 | Parent complaint | ⬜ nothing (SC-21) |
| 9 | Announcement | ⬜ nothing (SC-17) |

---

## Permissions that enforce nothing

The clearest signal of an unbuilt feature: a permission granted to a role that no route
references. Twelve of them, and they map onto six features.

| Permission | Feature | Row |
|---|---|---|
| `incident.view` / `.update` / `.resolve` | Vehicle incidents | SC-15 |
| `route_deviation.view` / `.create` / `.resolve` | Deviation handling | SC-16 |
| `subscription.view` / `.manage` | Plans | SA-08 |
| `system_settings.manage` | Platform settings | SA-15 |
| `reports.view` | Reports and analytics | SC-18 |
| `parent.create` | — | Parent accounts are created under `user.create`; this one is redundant and should be either used or removed |
| `tracking.ingest.view` | — | `GET /tracking/devices/offline` is gated on `device.view` instead |

Permissions the specification named that were never even created as constants:
`announcement.create/update/publish`, `complaint.create/view/manage`,
`documents.view/manage`, `reports.export`.

---

## Collections specified but not built

From the spec's `docs/DATABASE.md`: `subscriptionPlans`, `schoolSubscriptions`,
`payments`, `announcements`, `complaints`, `complaintComments`, `vehicleDocuments`,
`driverDocuments`, `vehicleIncidents`.

Deliberate design substitutions, **not** gaps: `sections` → embedded in `SchoolClass` ·
`parents` → `User` with role `PARENT` · `boardingEvents`/`offboardingEvents` → one
`AttendanceEvent` collection · `liveLocations` → Redis, not MongoDB.
