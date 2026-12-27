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
| System Admin | 24 | — | — | 2 |
| School Admin | 32 | — | — | 1 |
| Transport Manager | 9 | — | — | — |
| Contractor | 7 | — | 1 | — |
| Driver | 9 | — | — | — |
| Caretaker | 11 | — | — | — |
| Teacher | 7 | — | — | — |
| Parent | 12 | — | — | 1 |
| Platform and infrastructure | 28 | — | — | 2 |
| **Total** | **139** | **0** | **1** | **6** |

Milestones M0–M9.6 are delivered and recorded in `PROGRESS.md`. Each row below carries
the milestone that will close it.

**The counts above are generated from the rows, not typed.** `npm run check:roadmap`
recounts them and fails if they disagree — they were wrong once, by hand, which is why.
That script did not exist until M22, which made this paragraph exactly the sort of claim
it was written to prevent. It does now, and it found this table stale on its first run.

## What is actually left

In plain terms, so the status does not have to be read off coloured marks.

**The four defects the M9 audit found are closed** — all the same shape, an API that
worked with no screen in front of it: creating a trip (`SC-11`, `B-03`), registering a
device (`SC-12`, `B-04`), resolving a route deviation (`SC-16`, `CA-07`, `B-02`) and a
school settings screen (`SC-13`, `B-05`). `npm run drive:journey` reports zero findings.

**Every milestone in the table below is delivered, and every row that named one is
closed.** The numbers are names, not an order — `BUGS.md` already cites `M10` seven
times, so they stay where they are.

**One row is left, and it is not code.** `CO-05` is a decision about what a haulage firm
is owed: the surface exists, every aggregation already applies `ctx.scope`, and a test
asserts the narrowing — so the day somebody grants a contractor `reports.view` is not the
day they discover four aggregations written with no contractor in mind. Granting it is a
commercial judgement, deliberately not taken here. Everything else below is either done
or deferred by an explicit decision.

| Order | | Delivers | Rows |
|---|---|---|---|
| ~~1~~ | M15 | ~~**Contractor isolation**~~ — **delivered**. A contractor could list every rival's drivers, caretakers, devices, routes and trips, read the children on them, and see the whole fleet on the live map. One seam now, `services/scopeService.js`, applied in the repository beside `schoolId` and default-deny. 25 tests. What remains of M15 is the portal as a surface of its own (`CO-06`) | `CO-01`–`CO-05`, `CO-07`, `PL-28` |
| ~~2~~ | M16 | ~~**Organisation flowchart**~~ — **delivered, then made the place the work happens**. The chart reaches the whole school — administrators, firms, vehicles with their crew, route and devices, classes down to each child with their parents and their bus, and the routes with their stops — and every node carries the actions that belong to it, so a school is built from the tree rather than from eight list screens. The deep branches load when opened, one request each. It is now where a school administrator lands | `SA-21`, `SC-29`, `CO-08`, `PL-29` |
| ~~3~~ | M13 | ~~**Notification centre and announcements**~~ — **mostly delivered**. A bell in all three shells, one centre behind it, and announcements whose audience is a rule with a per-recipient acknowledgement. Two things remain and both wait on something else: bulk import is now delivered without that seam (`SC-20` reads the sheet in the browser and sends it as text, so nothing is uploaded), and an announcement addressed to several schools at once still needs `Announcement.schoolId` to stop being required | done: `PL-26`, `SC-17`, `SC-24`, `SC-25`, `TE-04`, `TE-06`, `DR-08`, `PA-08`, `PA-13`, `SC-20` · left: `SA-13`, `SA-23`, `SA-14` |
| ~~4~~ | M17 | ~~**Timetable, events and holidays**~~ — **delivered**. The backend was already written and already tested; what was missing was that nothing imported the screens, so a finished feature sat unreachable behind a build that passed. A teacher now publishes their own class's week and the office corrects any of them, events carry an audience and a transport note, a declared holiday stops the trip generator, and a parent reads all three in one request. `npm run drive:calendar` walks the round trip in a browser and reports zero findings | `TE-04`, `TE-05`, `SC-26`, `SC-27`, `SC-31`, `PA-11` |
| ~~5~~ | M18 | ~~**Queries and complaints**~~ — **delivered**. Built from nothing: no model, no permission, no screen existed. One collection answering three audiences, narrowed by relationship rather than by role, so a parent sees their own threads, a teacher sees what names them and the office sees the queue. Internal staff notes are stripped server-side; safety complaints are retained and cannot be re-filed out of it. 29 tests, and `npm run drive:queries` walks the round trip in a browser | `PA-09`, `SC-21`, `SC-30`, `TE-07` |
| ~~6~~ | M19 | ~~**Files and documents**~~ — **delivered**. The storage decision `SC-22` had been blocked on since M6, made once in `services/storage` and invisible above it. Documents attach to the vehicle or person they belong to, a daily sweep warns before a certificate lapses, and a file shared with families is downloadable by them and by nobody else — the read rule lives in one function, `canRead`, rather than at the six call sites that need it. 33 tests, and `npm run drive:files` walks it in a browser | `PL-27`, `SC-22`, `SC-28`, `SA-22`, `PA-12`, `CO-04` |
| ~~7~~ | M20 | ~~**Crew-to-parent contact**~~ — **delivered**. There is no recipient field anywhere in it: a crew member addresses *this run's parents*, and the frozen manifest decides who that is. The school writes the wording, the crew add a line, and three taps send it — `CLAUDE.md` requires the crew interface to work on a moving bus. Found and fixed a pre-existing bug on the way: contractor-employed crew were being denied their own manifest | `CA-08`, `CA-10`, `CA-11` |
| ~~8~~ | M11 | ~~**Packages, subscriptions and billing**~~ — **delivered**. Money is integer paise everywhere; a subscription is a receipt rather than a pointer at the catalogue, so editing a price never restates a sale; the six `School.features` flags that nothing had read since M2 are now set by the package and enforced by `entitlementService`. The two rows that had no screen got one | `SA-03`, `SA-08`–`SA-11`, `SA-15`, `SA-18`–`SA-20`, `SC-19` |
| ~~9~~ | M22 | ~~**The sale a school can start itself**~~ — **delivered**. M11 built the shop and the ledger and not the conversation between them: the only way onto a package was for somebody at the platform to put you there, and the only thing standing between a lapsed subscription and full use of the product was a notification nobody had to open. Now a school asks, we quote, they accept with a purchase order, we invoice, they record the transfer, we confirm it and the term starts — and a term that has run out stops new records without ever touching a bus, an emergency or a trip in progress. 112 tests, 68 of them written as attacks | `SA-24`, `SA-25`, `SA-26`, `SC-32` |
| ~~10~~ | M21 | ~~**Vehicle incidents**~~ — **delivered**. The half of Workflow §3 that had constants, permissions and no model. Everything either side of it existed: a crew member could already put a trip into `BREAKDOWN`, and `transferBusTemporarily` had accepted an `incidentId` since M3 — pointing at a collection that did not exist. So a breakdown was reported and a replacement bus was sent and nothing recorded that those were the same event. 31 tests | `SC-15`, `DR-06`, `TM-08` |
| ~~11~~ | M10 | ~~**Error grouping, client-error capture, a triage screen**~~ — **delivered**. Three faults that were the same fault three times: the errors users actually hit were invisible. Every 4xx dropped, nothing grouped, and a frontend crash — the white screen a person actually meets — recorded nowhere, because there was no error boundary in the application at all. 27 tests | `SA-07`, `PL-04` |
| ~~12~~ | M12 | ~~**Analytics and charts**~~ — **delivered**. Half of it was not reporting at all but the three fields the reports read: `Trip.delayMinutes` was declared in M1 and never written, so a punctuality chart over it would not have been empty — it would have drawn a confident flat line of perfect zeros; `Bus.capacity` is editable, so utilisation measured against it moved retrospectively every time somebody corrected a seat count, and `Trip.busCapacity` now freezes it; `TripStudent.serviceDate` did not exist. The screen then followed, and so did the two parent screens that had had working APIs and nothing calling them. What is left is `SA-12`, which is the platform's own cross-tenant view, and `CO-05`, which is a decision · 34 tests | `SA-12`, `SC-18`, `CO-05`, `TM-07`, `PA-05`, `PA-06` |
| ~~13~~ | M14 | ~~**Installable PWA, web push, crew navigation**~~ — **delivered**. A hand-written service worker that never caches `/api/` or `/socket.io/`, web push behind optional VAPID keys, a per-stop caretaker screen that stamps the kerb the bus actually stood at onto each attendance event, and a map on the crew trip screen drawn from the phone's own fix so it survives the dead spot. The iOS half of `CA-09` is reduced rather than eliminated — a service worker cannot read geolocation, so what helps is installation · 34 tests | `PL-10`, `PL-11`, `PA-07`, `DR-07`, `CA-05` |

Nothing is "not scheduled" any more. Everything open names a milestone.

**Deferred by an explicit decision**, not oversight: the payment gateway (`SA-16`),
infinite scroll (`PL-16`), QR/OTP pickup (`SC-23`), SMS and WhatsApp (`PA-10`), the
marketing site (`PL-12`), and support/ticketing (`SA-17`).

One row left that lists because it was asked for directly rather than inferred: the
contractor portal (`CO-06`). Document upload (`SC-22`) is delivered.

---

## System Admin

Spec: *Manage schools · Plans/subscriptions · Payments · Platform analytics ·
Error/security/audit logs · System settings · Support*

| # | Capability | Status | Where / why |
|---|---|---|---|
| SA-01 | Create a school, with its first administrator | ✅ | `POST /platform/schools` · Platform → Schools → Add school · M8 |
| SA-02 | List schools with usage counts | ✅ | `GET /platform/schools` · M7 |
| SA-03 | Edit a school's profile, settings and features | ✅ | A school owns its settings (`SC-13`); its `features` are now set by the package it is on, which is what they were always for — so there is no platform-side form that could disagree with what was sold · M11 |
| SA-04 | Suspend / reinstate a school, with a reason | ✅ | `PATCH /platform/schools/:schoolId/status` · M7 |
| SA-05 | Act inside any tenant, audited | ✅ | `x-school-id` + `SchoolSwitcher` · every use writes a `CROSS_TENANT_ATTEMPT` row · M7. Self-heals when the stored school is gone (`B-15`) |
| SA-06 | Platform summary counts | ✅ | `GET /platform/summary` · M7 |
| SA-07 | Read error, security and audit logs | ✅ | All three faults closed. `shouldPersist` now keeps the 4xx that mean something (400, 403, 409, 415, 422) and drops only the ones the original rule was really written for — 401 is protocol traffic, 404 is a stale bookmark, 402 is a lapsed subscription the billing plane already tracks. Occurrences group on a fingerprint of code + route *pattern* + message with its identifiers normalised away, carrying `count`, `firstSeenAt` and `lastSeenAt`, so one bad deploy is one row rather than four hundred. A resolved group is never reopened — a regression after a fix is a new thing to look at. And a frontend crash is captured: `CrashBoundary` posts to `POST /platform/client-errors`, mounted **above** the platform guard because a parent's white screen is the one nobody would otherwise hear about · 27 tests · M10 |
| SA-08 | **Subscription plans** | ✅ | `Subscription` + `/platform/billing/subscriptions` · Platform → Billing · One live subscription per school, enforced by a partial unique index; expired and cancelled terms pile up behind it as history · 32 tests · M11 |
| SA-09 | **Free trial that expires** | ✅ | A trial is a subscription with dates and no money on it, so it appears in the same list as everything else. A daily sweep warns at a month, a week and on lapse, then expires it — into grace or read-only, never deletion · M11 |
| SA-10 | **Entitlements — seat and feature limits** | ✅ | `entitlementService` is the thing that reads the six flags that nothing read. Seats are counted live, refused in the service so every path meets the rule, and absence of a subscription means unlimited rather than zero · M11 |
| SA-11 | **Invoices** | ✅ | Issued, part-paid, paid, voided — never deleted. Sequential year-scoped numbers through the same atomic counter trips use, because an accounts department quotes the number on a transfer · M11 |
| SA-12 | **Cross-school analytics and charts** | ✅ | `services/platformAnalyticsService.js`, and the point of it being a file of its own is that **its functions take a window and no `ctx` at all** — so there is no tenant to pass them and no branch inside `reportService`, whose four aggregations all open with `schoolId`, that a school could ever reach. Five endpoints behind `requirePlatformScope` and `platform.analytics.view`: growth with the pre-window schools carried into the running total, trips and boardings added across every tenant, revenue from **confirmed** payments at the amount that actually arrived, the schools ranked, and faults over time counted by occurrence rather than by grouped row. The screen reuses the reports chart kit rather than bringing a second palette, so the colour-vision work and the figures-table toggle still hold. The row worth opening it for is “gone quiet”: children on the roll, no trips in the window. 22 tests · M12 |
| SA-13 | **Announce to schools** | ✅ | Not by making `Announcement.schoolId` optional, which was the obvious fix and the wrong one — one document in that collection without a tenant and every query over it needs a second rule for the exception. A `PlatformBroadcast` lives on the platform plane and **fans out into one ordinary, fully tenant-scoped announcement per school**, so receipts, acknowledgement, the school's own archive and the notification fan-out all work unchanged because it *is* an ordinary announcement. One school with nobody in the addressed group is recorded as a failed delivery rather than stopping the other forty. 33 tests · M13 |
| SA-14 | **Bulk operations** | ✅ | `PATCH /platform/schools/bulk-status`. It did not need `PL-27` either: an operator suspending eleven schools at the end of a billing cycle is not uploading a file, they are ticking rows in a list they are already looking at. Deliberately **a loop, not an `updateMany`** — one query would be faster and would route around the audit row per school, the suspension timestamp, the reason, and the clearing of both on reinstatement, so each school goes through the same `setSchoolStatus` the single-school button uses. One school's failure is recorded and the rest proceed; there is no “all schools” switch, because a bulk endpoint that accepts one is a keystroke from suspending the whole customer base. 14 tests · M13 |
| SA-15 | Platform-wide system settings | ✅ | `PlatformSettings`, a singleton that creates itself on first read · Platform → Billing · Billing identity, document defaults and platform flags; a partial update merges rather than replacing · M11 |
| SA-16 | Payment gateway | ⛔ | Deferred by decision. M11 reserves `provider.{name,customerRef}` as the seam |
| SA-17 | Support / ticketing | ⛔ | No model, route, screen or permission. Not scheduled |
| SA-18 | **Package catalogue — terms and discounts** | ✅ | `Package` · Platform → Billing → Catalogue · The discount belongs to the term, not to the sale. Money is integer paise throughout, and the drawer's live arithmetic is the server's · M11 |
| SA-19 | **Onboard a school onto a package** | ✅ | `SellDrawer` from a school's row, and the package picker on **Add a school**, so a tenant now normally arrives on something rather than on nothing. The sale copies price, limits and features onto the subscription, so a catalogue edit never restates it · `npm run drive:billing` · M11, screens M22 |
| SA-20 | **Purchase orders and quotations** | ✅ | Raised from the sell drawer or, now, from the school's own request. The PO number is captured on acceptance — **by the buyer**, which is who actually accepts an offer — and carried onto the invoice · M11, school-side acceptance M22 |
| SA-24 | **The school asks, we quote, they pay, it starts** | ✅ | `SubscriptionRequest` + `saleService` · Platform → Billing → **Requests** · The seven-step sale, of which a tenant can take exactly three steps and none of them grants anything: asking is a question, accepting is a promise, declaring a transfer is a claim. The offer is frozen onto the request when we quote, so a school quoted in March and paying in April pays March's price · 40 tests · M22 |
| SA-25 | **Payments — declared, then confirmed** | ✅ | `Payment` — the collection `DATABASE.md` named and nothing built · Platform → Billing → **Payments** · `DECLARED` is a claim and `CONFIRMED` is a fact, they are different statuses, and only `payment.confirm` moves one to the other. An invoice's balance is **summed** from confirmed rows rather than incremented, so a retried confirmation cannot credit a school twice · M22 |
| SA-26 | **A lapsed subscription actually bites** | ✅ | `accessService`, applied in `resolveTenant` beside the tenant itself so no router can be written without it. Two states and no third: reads, safety and a trip already running are never blocked, and neither is paying us. Replaces the old behaviour, which set `School.status = SUSPENDED` and locked the administrator out of the screen where they would have renewed · M22 |
| SA-21 | Organisation flowchart, platform-wide | ✅ | `GET /org-chart` with no school in context → platform → schools, each summarised and each one click from its own tree. Platform → Org chart · M16 |
| SA-22 | **Send files to a school** | ✅ | A system admin acting inside a school uploads against the school itself, like any administrator — the same seam, audited as a cross-tenant action · M19 |
| SA-23 | **Message a school's administrators directly** | ✅ | The same mechanism as `SA-13` with a list of one school and the audience set to `STAFF`, rather than a second feature: a message to one school and a message to forty differ only in the length of a list · M13 |

---

## School Admin

Spec: *School setup · Contractors · Buses · Drivers/caretakers · Students/parents ·
Classes/sections · Routes/stops · Trips · Live fleet · Announcements · Complaints ·
Incidents/emergencies · Reports · Documents*

| # | Capability | Status | Where / why |
|---|---|---|---|
| SC-01 | Contractors | ✅ | `/contractors` · `ContractorsPage` · M3 |
| SC-02 | Buses, with the ownership rule | ✅ | `/buses` · `BusesPage` + `BusFormModal`. A bus's usual crew is set in `AssignCrewDrawer`, from the fleet page or from the chart — `defaultDriverId` and `defaultCaretakerId` had been in the model and the API since M3 with no screen able to write them, so the chart flagged crewless buses the product could not crew · M3, crew M16 |
| SC-03 | Routes and stops, reorderable | ✅ | `/routes`, `/stops` · `RoutesPage` · M3 |
| SC-04 | Classes and sections | ✅ | `/classes` · People → Classes. A section carries its class teacher and its own roll on the organisation chart, and the class teacher link is written at both ends — `sections[].classTeacherId` and the teacher's own assignments — through `PUT /classes/:id/class-teacher` · M7, sections on the chart M16 |
| SC-05 | Students | ✅ | `/students` · `StudentsPage`. Parents are attached on the student's own form — ticked from the existing accounts or created there and then — so a child is never saved with nobody who can be notified about them · M3, parents on the form M16 |
| SC-06 | Transport assignments, effective-dated | ✅ | `/transport-assignments` · ADR-005 · M3 |
| SC-07 | Drivers, caretakers, teachers | ✅ | People → tabs, with compliance expiry flagged · M7 |
| SC-08 | Parent accounts, linked to children | ✅ | `POST /users` · People → Parents · M8 |
| SC-09 | Crew logins for staff | ✅ | "Login" on a staff row · M8. Both sides of the staff↔account link are written together since M9 (`B-06`) |
| SC-10 | Live fleet map | ✅ | `GET /tracking/fleet` · `LiveFleetPage` · M5 |
| SC-11 | Trips — view, manifest, timeline, reconciliation | ✅ | Reads plus `CreateTripsDrawer` — one run per bus, reported per bus · M9.3 |
| SC-12 | Devices | ✅ | `BusDevicesDrawer` from each bus row — register, revoke, last reported · M9.3 |
| SC-13 | School setup — own settings | ✅ | `GET`/`PATCH /school`, tenant-scoped · `SettingsPage` · M9.4 |
| SC-14 | Emergencies | ✅ | `/emergencies` · `SafetyPage` + crew SOS · M6 |
| SC-15 | **Vehicle incidents** | ✅ | `VehicleIncident` + `/incidents` · Safety → Incidents · The last collection the spec named and nothing built. A crew member reports from the bus, the trip goes to `BREAKDOWN`, the vehicle comes off the road, the manifest is frozen, and the office sends a replacement **through the incident** — so `transport-assignments/transfer` finally receives an `incidentId` that resolves to something. 31 tests · M21 |
| SC-16 | Route-deviation review and resolution | ✅ | `/route-deviations` · Safety → Route deviations · the crew explains, the office signs off · M9.4 |
| SC-17 | Announcements | ✅ | `WORKFLOWS.md §9`. `Announcement` + `AnnouncementReceipt`, five permissions, `/announcements` and `/me/announcements`, Operations → Announcements · M13 |
| SC-18 | **Reports and analytics** | ✅ | `GET /reports/{overview,attendance,punctuality,utilisation}` behind `reports.view` · Reports · Four named questions rather than a query language, because a generic aggregation endpoint cannot be tenant-checked or indexed. The three data fixes it needed came first: `delayMinutes` written on start against a frozen `scheduledDepartureAt`, `busCapacity` frozen so a refit cannot restate last March, `TripStudent.serviceDate` stamped so a daily aggregate needs no join. **An unknown outcome is never reported as a known one** — `unmarked` is kept apart from `absent`, and a window with nothing measured returns null rather than a perfect score · ~29 tests · M12 |
| SC-19 | **Billing — plan, usage, invoices** | ✅ | `GET /billing` · Billing · Read-only: what we are on, what we are using against the limits, and what we owe. Selling is the platform's act · M11 |
| SC-20 | **Bulk student import** | ✅ | Two endpoints and the first writes nothing: `POST /students/import/preview` returns a verdict per row — create, skip, or the reasons it is wrong — and `POST /students/import` judges the file again server-side rather than trusting what came back. Headings are matched loosely (`Admission No`, `admission_number`, `Roll No` are one column); a class is resolved **by name and never created**, because an import able to invent structure would split a year group on one trailing space; a child already on file is skipped, never overwritten. The seat limit is checked once against the whole file, so a file three over the package is refused whole instead of filling the last seats and then failing. Not transactional on purpose — the admission number is the key, so a part-finished import is safe to repeat. It did not need `PL-27` in the end: the sheet is read in the browser and sent as text, so nothing is uploaded or stored. 43 tests · M13 |
| SC-21 | **Complaints** | ✅ | `Complaint` + `/complaints` · Queries · `WORKFLOWS.md §8` end to end: raised, routed, assigned, answered, resolved, closed. 29 tests · M18 |
| SC-22 | **Document upload and expiry alerting** | ✅ | Attached from the bus or staff member it belongs to · Documents → Renewals, lapsed first · A daily sweep warns a month, a week and the day it lapses, once per stage rather than once per night · M19 |
| SC-23 | QR / OTP pickup verification | ⛔ | On the deferred list since M6 |
| SC-24 | Notification centre — one page listing everything | ✅ | `/notifications` in the desk and crew shells, `/family/notifications` for parents — the same screen. Category chips with unread counts, grouped by day, and a second tab for announcements, which outlive the ninety-day inbox · M13 |
| SC-25 | Announcements that require acknowledgement | ✅ | The audience is a rule — groups, classes, buses — resolved to accounts only at publication, so it stays true as children move. One receipt per recipient carries *why* they were included and whether they confirmed. The compose screen says how many people the rule reaches before anything is sent · M13 |
| SC-26 | **Events and programmes** | ✅ | `SchoolEvent` + `/events` · Calendar → Events · An audience of classes, none meaning the whole school; `affectsTransport` and its note are what a parent actually opens the screen for · M17 |
| SC-27 | **Holiday calendar** | ✅ | `Holiday` + `/holidays` · Calendar → Holidays · Single days and vacations. `isTransportHoliday` is read by `createTrip`, so a declared holiday stops the generator unless the exception is asked for · 9 tests · M17 |
| SC-28 | **Share files and invoices with parents and staff** | ✅ | Documents → Shared with families · Visibility is staff-only until someone deliberately widens it; the fan-out reuses `resolveAudience` rather than a second copy of who counts as a parent · M19 |
| SC-29 | School organisation chart | ✅ | The same endpoint with a school in context: school → administrators, contractors, school-owned fleet, classes, class teachers and routes → buses → crew, usual route, devices and riders → classes → sections and each child → their parents and the bus they hold a seat on. Drawn as a canvas rather than a list — branches open in place, beside what is already there — and every node carries its own actions, so the whole school is built and edited from it; the deep branches load on demand through `GET /org-chart/nodes/:group/:id/children`, two levels at a time. The administrator's landing page · M16 |
| SC-30 | **Query and complaint inbox** | ✅ | Queries · Routed by the recipient the parent named, assignable, answerable, closable, oldest-open-first. The SLA clock is frozen at `dueAt` when the parent pressed send. Safety ones are retained — the schema refuses to delete them and re-filing cannot lift the flag · M18 |
| SC-32 | **Buy, renew and pay from our own screen** | ✅ | Billing is no longer a statement with nothing to press · Four tabs: the plan, the catalogue priced by the server, where each request has got to, and what we owe with a form to record the transfer against it. The trial starts itself — one per school, ever, checked against the whole history rather than against what is live · `npm run drive:sale` · M22 |
| SC-33 | **Ask, instead of navigating to it** | ✅ | One box in the shell, Ctrl-K from anywhere, answering about students, buses, crew, routes, trips, attendance, safety and billing. Nineteen tools, each wrapping a service that already existed, so no new data access was written for it and the tenant boundary is `tenantRepository.scope()` as it is everywhere else. A deterministic resolver answers most questions with **no model call at all** — Google's free tier is a couple of hundred a day for the whole deployment, so a conventional two-call assistant would be exhausted by one office before lunch. Read-only: there is no write tool in the catalogue, which is the enforcement rather than a convention · 77 tests · M23 |
| SC-31 | **Timetable oversight** | ✅ | The office publishes or corrects any class's week from the same screen the teacher uses; `classScopeFor` returns null for an administrator, so the narrowing that binds a teacher does not bind them · 3 tests · M17 |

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
| TM-06 | People — read and update, no account creation | ✅ | Confirmed. All three create affordances on `PeoplePage` are gated — `can(permissions.create)`, `can(P.CLASS_CREATE)`, `can(P.USER_CREATE)` — and a transport manager holds none of `user.create`, `student.create`, `parent.create`, `class.create`, `driver.create`, `caretaker.create` or `teacher.create`. The server refuses regardless; the UI simply does not offer what it would refuse · M9, verified M12 |
| TM-07 | Reports | ✅ | The same screen, same permission. A transport manager opens the product for today's trips; this is where last month's go · M12 (`SC-18`) |
| TM-08 | Incidents and deviations | ✅ | Both halves enforced now. The four `incident.*` permissions were in four role bundles since M1 and referenced by no route; `/incidents` reads all four, and the split is honoured — the crew report, the office triages, and nobody signs off their own · M21 |
| TM-09 | **The assistant, on the transport desk** | ✅ | Same box, narrowed by the same permissions — a transport manager holds no `audit.view`, so the tools behind it are declared to the model without the ones they could not run. A tool the asker cannot use is never described to the model at all, rather than refused afterwards · M23 |

---

## Contractor

Spec: *Own buses · Own drivers/caretakers · Vehicle documents · Assigned routes/trips ·
Limited operational reporting*

| # | Capability | Status | Where / why |
|---|---|---|---|
| CO-01 | See only their own buses | ✅ | Scoped in the repository now, not in `busService` alone (`PL-28`) · M15 |
| CO-02 | Own drivers and caretakers | ✅ | **Was a leak**: `/drivers`, `/caretakers` and `/contractors` applied `filterSpec` and nothing else, so a contractor listed every rival's crew. Closed by `PL-28`, with 25 tests in `contractor.test.js` · M15 |
| CO-03 | Assigned routes and trips | ✅ | **Was a leak**: `tripService` and `routeService` contained the string `contractor` zero times. A contractor now reads the routes their buses serve and the trips their buses ran, and no others. Their trips arrive without the manifest — they run the vehicle, not the children · M15 |
| CO-04 | Vehicle documents | ✅ | The same drawer, narrowed by the contractor scope: a contractor reaches only their own vehicles' papers, and `canRead` checks the bus's owner rather than trusting the permission · M19 |
| CO-05 | Limited operational reporting | ⬜ | The surface exists now and every aggregation already applies `ctx.scope`, with a test asserting the narrowing — so the day somebody grants a contractor `reports.view` is not the day they discover four aggregations written without a contractor in mind, which is exactly how `CO-02` and `CO-03` happened. Granting it is a decision about what a haulage firm is owed, deliberately not taken here. Check the overview's enrolment block against `CO-07` before shipping it · M12 |
| CO-06 | **Self-service portal** | ✅ | The isolation underneath was done at `PL-28` and `CO-07` gave a firm its own landing page; what was left was that the shell still read as a school's admin screens with the rows removed. There is now a `contractorNavigation` of its own — not a filter over the school's — chosen by `layouts/DeskLayout.jsx`: groups named from the firm's side (“My work”, “My fleet”), no directory-of-one, and the school's own publishing screens (announcements, calendar, queries) absent, because those are the school's channels *into* the firm and they arrive through the notification bell. Every screen it points at is the same component the school sees; the narrowing is `scopeService` on the server and nothing in the navigation is a security control · M15 |
| CO-07 | A dashboard of their own fleet | ✅ | `/dashboard/operations` counts their buses, their trips, their deviations and their offline devices. Enrolment totals come back null: how many children a school has is the school's business · M15 |
| CO-08 | Own organisation chart | ✅ | The chart rooted at their own firm — no sibling contractors, no school-owned fleet, no teachers, no classes, no children and no parents. They keep the seat count on their own vehicles, which is a fact about the vehicle rather than about anyone riding it · M16 |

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
| DR-05 | Records attendance only where nobody else can | ✅ | The safety rule is unchanged — a driver must not be working a manifest while the vehicle is moving — but it is no longer expressed as a missing permission, because that left the smallest vehicles with no one able to record a child at all. A driver holds the four attendance permissions; `Bus.crewMode` decides which trips they may use them on, frozen onto each trip at creation, and `services/crewAuthority.js` admits them only on a `DRIVER_ONLY` run that is their own. On every other trip the manifest opens read-only and the screen says why. Tested · M4, revised |
| DR-06 | Report a vehicle issue | ✅ | "Report a problem" on the crew trip screen · One kind, one sentence, one tick, built for one hand on a bus that has stopped. The tick is "the bus cannot continue", which is a consequence a crew member can judge rather than a severity they have to grade · M21 |
| DR-07 | Navigation | ✅ | `MapView` on the crew trip screen while the trip is running: route polyline, numbered stops, and the bus marker taken from **this phone's own fix rather than the server's**, so the map still works in the dead spot where publishing fails. The route path is fetched from `GET /routes/:id` rather than widening the trip populate, which would have put a several-hundred-point polyline into every trip response in the product · M14 |
| DR-08 | Announcements and notifications on the crew shell | ✅ | A bell in the crew header and `/crew/notifications` behind it · M13 |
| DR-09 | **One-person vehicles** | ✅ | A minivan runs with a driver and nobody else, and until now the product could not say so: the trip ran, the manifest sat there, and the org chart carried a permanent "No caretaker assigned" warning that no school could ever clear. `Bus.crewMode` is the declaration, set on the vehicle form and in the crew drawer. A driver-only bus refuses a caretaker, a trip on one refuses to be created without a driver, and the van's driver gets the manifest that nobody else was ever going to work. Seeded as `VAN-009` so the flow is demonstrated rather than described |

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
| CA-05 | Stop workflow | ✅ | A stop picker (“Which stop are you at?”, one tap, outstanding counts, route order), an at-stop header, and a one-tap advance to the next stop that still needs something — offered only once the current kerb is clear. Grouped by `pickupStopId` in the morning and `dropStopId` in the afternoon. The arrival confirmation **stamps `stopId` on every attendance event** recorded while it is set; the server previously always fell back to the manifest's expected stop, so a child collected a stop early was recorded at a kerb the bus was not standing at. A server-side `STOP_ARRIVED` timeline entry is a follow-up in `tripService.js` · M14 |
| CA-06 | Emergency | ✅ | M6 |
| CA-07 | Pick a reason for a route deviation | ✅ | `POST /route-deviations/:id/reason`, restricted to the crew on that trip · M9.4 |
| CA-08 | Contact a parent through approved channels | ✅ | `CrewMessage` + `POST /trips/:id/messages` · Crew → Tell · There is no recipient field: the audience is the manifest. Neither side learns a number, and a reply returns as a query (`PA-09`). The office reads what was said on the trip's own screen · 19 tests · M20 |
| CA-09 | The caretaker's phone is the bus's location source | ✅ | `hooks/useTrackingPublisher.js` posts to `POST /tracking/ping` every `GPS_PING_INTERVAL_SECONDS` while the trip runs, `modules/crew/device.js` provisions the device id that `CrewManifestPage` had always read and nothing wrote, and `deviceService.enrolForTrip` lets the crew bind their own phone to the bus on their trip — without which `authorizeFix` refused every fix and no bus could report at all (`B-38`). A screen wake lock keeps `watchPosition` alive when the phone is pocketed, and the ping now carries an idempotency key, so a retry over a bad connection cannot walk the bus backwards. **The residual limit is the operating system's, not a missing deliverable**: a service worker cannot read geolocation, so what reduces iOS suspension is *installation* — a home-screen app is suspended far less aggressively than a Safari tab and honours the wake lock, which is why `InstallPrompt` sits above the GPS banner on the crew screen and says so in those terms · `BUGS.md` B-22, B-38 |
| CA-10 | **Tell this trip's parents something** | ✅ | Audience derived from the frozen manifest, never typed. The school writes the wording from a kind and a delay; the crew member's own line is appended, not substituted · M20 |
| CA-11 | **Message the office and the class teachers** | ✅ | The same send, addressed upward: the transport desk by permission rather than by role, and the class teachers of the children on that run. A message about one child reaches that child's guardians only · M20 |

---

## Teacher

Spec: *Own class · Relevant student transport status · School announcements*

| # | Capability | Status | Where / why |
|---|---|---|---|
| TE-01 | Sign in and land somewhere useful | ✅ | `/my-classes` · `MyClassesPage` · M9. `/dashboard` is now permission-gated too, so no role can be sent to a screen it cannot read |
| TE-02 | See own classes only | ✅ | `teacherService.classScopeFor()` narrows students and classes by relationship, not role · 14 tests · M9 |
| TE-03 | Transport status for their class | ✅ | `GET /me/classes` returns each child's bus, route and whether the assignment is temporary · M9 |
| TE-04 | School announcements | ✅ | A teacher is an audience like any other, and a class's own teacher is included automatically when that class is addressed · M13 |
| TE-05 | **Publish a class timetable** | ✅ | `POST /timetables` · Calendar → Timetables · A revision supersedes rather than edits, so a parent is shown that it changed. Period numbers are derived from the row's place in its day, never typed · M17 |
| TE-06 | Acknowledge an announcement | ✅ | The staff half of `SC-25`, through the same screen · M13 |
| TE-07 | **Answer a query addressed to them** | ✅ | The same screen as the office, narrowed by `scopeFor` to what names them. Holds `complaint.respond` and not `complaint.manage`, so they answer but do not assign or close · M18 |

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
| PA-05 | Route and stops | ✅ | `/family/journey` · The stops on the child's route in order, their own marked, with the printed timetable beside each. Reads the *effective* assignment, so a replacement bus after a breakdown shows that route rather than the permanent one · M12 |
| PA-06 | Transport history | ✅ | The same screen, below the route: got on, got off, marked absent — grouped by day, because a parent reads this as "yesterday", not as a stream. Building it found `B-39`: the endpoint had no `requireOwnChild`, so any parent could read any child in the school · M12 |
| PA-07 | Push notifications | ✅ | The client reconciles rather than tracks state — browser permission, the browser's subscription and the server row expire independently and nothing tells the other two — and it **never prompts on load**: the opt-in is a card on the notification centre, and reconciliation runs from `NotificationBell`, guarded on permission already being granted so it costs nothing for anyone who never opted in. Subscriptions are accepted even while VAPID is unset, so switching push on later needs no re-opt-in · M14 |
| PA-08 | Announcements | ✅ | Updates → From the school. Kept rather than swept, because an acknowledgement has to outlive the inbox entry that carried it · M13 |
| PA-09 | **Raise a query or complaint** | ✅ | `POST /complaints` · `/family/queries` · Against a named recipient, about anything, with the notification that prompted it attachable as evidence — the server checks it was sent to them. Internal staff notes on the thread are stripped server-side · M18 |
| PA-10 | Email / SMS / WhatsApp delivery | ⛔ | Channels are in the enum; adapters deferred by `CLAUDE.md` |
| PA-11 | **Timetable and calendar** | ✅ | `GET /me/calendar` · `/family/calendar` · One request, three tabs: the week by day, the events that concern this family, the holidays. A revision is called out rather than left as a version number · M17 |
| PA-12 | **Files shared with me** | ✅ | `GET /me/files` · `/family/files` · Takes no identifier, so another family cannot be asked for. Downloads fetch through the API into a blob, never a URL into storage · M19 |
| PA-13 | Acknowledge an announcement | ✅ | One tap, recorded against the receipt, visible to the office as a count and a list of who has not · M13 |

---

## Platform and infrastructure

| # | Capability | Status | Where / why |
|---|---|---|---|
| PL-01 | Multi-tenancy by `schoolId`, derived from the principal | ✅ | Three layers: middleware, repository, relationship guards · M1 |
| PL-02 | Permission-based RBAC, 80 permissions, no role checks at call sites | ✅ | M1 |
| PL-03 | Rotating refresh tokens with reuse detection | ✅ | M1 · a bounded grace window reads two tabs racing the same cookie as a race rather than a theft, so the family survives it (`B-16`) · M9.4 |
| PL-19 | A session that only an explicit sign-out ends | ✅ | Single-flight restore, and a connection failure holds the session instead of discarding it · `npm run drive:session` · M9.4 |
| PL-04 | Audit, security and error logs | ✅ | See `SA-07`, closed in M10: the 4xx that matter are kept, occurrences group on a fingerprint with a count, and a frontend crash reaches the log through `CrashBoundary` · M10 |
| PL-05 | Live GPS in Redis, sampled history in Mongo | ✅ | M5 |
| PL-06 | Route-deviation detection behind three gates | ✅ | Detection only; see SC-16 for the handling |
| PL-07 | Stale-GPS escalation | ✅ | 30s / 2min / 5min, one notice per level · M5 |
| PL-08 | Notification fan-out on a queue | ✅ | M6 |
| PL-13 | Shared design language, light and dark | ✅ | Follows `soft-tracker`'s `UI_GUIDELINES.md` · `docs/UI.md` records the three departures · M9.1 |
| PL-14 | Right-side drawers for forms and detail panels | ✅ | `components/ui/Drawer.jsx` · ten forms migrated; confirmations stay modal · M9.2 |
| PL-15 | Table search, sorting, refresh, tooltips | ✅ | Three-state server-side sorting against the repositories' allowlist · M9.2 |
| PL-17 | Horizontal top navigation | ✅ | Matches the reference's shell; scrolls sideways with chevrons, drawer below `lg` · M9.3 |
| PL-18 | Table summary chips and "showing X of Y" | ✅ | The totals that answer "what is in here" before a row is read · M9.3 |
| PL-20 | Tabs, controls, totals and rows in one container | ✅ | A list is one object: the tab strip and the create button sit on the table's own toolbar, not floating above it · `components/ui/ListShell.jsx` · M9.4 |
| PL-21 | One control height across every toolbar | ✅ | Search, filters, buttons and the refresh icon are all 32px · `Select`'s `toolbar` variant · M9.6 |
| PL-22 | Filters on every list | ✅ | Allowlisted server-side through `filterSpec`; shown in the open rather than behind a funnel · M9.6 |
| PL-23 | Sortable column headings, in sentence case | ✅ | Three-state, against the repositories' own allowlist · M9.6 |
| PL-24 | Row actions as tinted icons | ✅ | Intent colours are `--color-action-*` theme tokens, so restyling every action is one edit · M9.6 |
| PL-25 | No page title repeating the navigation | ✅ | Removed from every list screen; kept where it names a record or a crew screen · M9.6 |
| PL-16 | Infinite scroll on tables | ⛔ | Deferred by decision — the look is adopted, the mechanism is not. `docs/UI.md` |
| PL-09 | Nine Playwright browser drivers | ✅ | M6–M9, including `drive:journey`, which builds a school from nothing and writes a defect list rather than stopping at the first failure, and `drive:session`, which races two real tabs |
| PL-10 | **Installable PWA + offline shell** | ✅ | A hand-written `public/sw.js`, not `vite-plugin-pwa`, whose generated precache list would have pulled Leaflet, Recharts and React Flow — about 1 MB — onto the crew phone that opens none of them. Navigations are network-first with the cached shell as the offline fallback, content-hashed `/assets/*` are cache-first, other same-origin GETs are stale-while-revalidate held open with `waitUntil`. **`/api/` and `/socket.io/` are never cached**, because a cached `/tracking/fleet` would put a bus on a parent's map where it was twenty minutes ago. No `skipWaiting()`: taking over from a worker whose pages are still open and deleting its caches strands a running tab on a chunk-load error mid-trip. Registered on `load`, production builds only · M14 |
| PL-11 | **Web push** | ✅ | `web-push` with VAPID keys optional exactly as `GOOGLE_CLIENT_ID` is — unset and the app boots with push reporting itself unavailable; half a pair is refused at startup. One `PushSubscription` row per installation (unique endpoint, nullable `schoolId` as `Session` has, no TTL index — a subscription dies when a push service answers 404/410, not on a clock). `notificationService.deliver` writes a PUSH channel row per recipient after the in-app rows and the socket nudge, never instead of them. Endpoints and payloads are never logged. 17 tests · M14 |
| PL-12 | Public marketing site and SEO | ⛔ | On the deferred list |
| PL-26 | A notification bell, in every shell | ✅ | `components/layout/NotificationBell.jsx` — the five most recent, dismissed on Escape or a click outside, linking into `SC-24`. Opening it marks nothing read; a badge that clears on a stray click is a badge nobody trusts · M13 |
| PL-27 | **File storage and upload** | ✅ | `services/storage` · disk in development, object storage in production, chosen at startup — the app refuses to boot on disk in production. Random tenant-prefixed keys with no extension, MIME **and** extension allowlisted, 15MB cap, a scan state that gates serving, and signed links that name their holder. The key never reaches a client · 33 tests · M19 |
| PL-28 | Relationship scoping as one seam, not per service | ✅ | `services/scopeService.js` declares the whole policy in one table; `resolveTenant` resolves it once per request and `TenantRepository.scope` applies it beside `schoolId`. **Default-deny**: a collection with no declared path to the principal returns nothing. Writes are stamped, so read scoping cannot be escaped by creating · M15 |
| PL-29 | A graph component | ✅ | `modules/orgchart/` — a React Flow canvas, lazy-loaded into its own chunk and laid out left to right by dagre. It opens at the school and only ever grows: opening a node adds its children beside it and frames the new branch, so the context stays on screen and there is nothing to come back from. Clicking a node opens a right-hand drawer carrying its details and a permission-filtered action list (`nodeActions.js`, a sibling of `nodeStyles.js`) that opens the same forms the list screens use. A search box finds any record — a child by name or admission number, a family by either parent's name or email, a bus, a teacher, a route, a stop, a device — and opens the way to it, showing the chain to each result, with recent searches, and a filter that cascades: a kind, then whatever narrows it — class and section for a child, the firm for a bus or a driver, the route for a stop — then the records themselves, so picking a name out of a register opens the chain to it and rings it. Resting on a node shows where it sits, its own fields and what is underneath, contact numbers included, in a card that can be reached, scrolled, filtered and copied from. A line pulled from a node's handle onto another re-parents it, against a closed table of pairs and never without confirming · M16 |
| PL-30 | **A language model behind an optional key** | ✅ | `services/llm/geminiClient.js` is the only file that talks to Google — no SDK, two `fetch` calls, key in `x-goog-api-key` rather than the query string so it cannot reach a proxy log. Optional on the same terms as Google sign-in and VAPID: with no key the application boots and the resolver still answers. A Redis budget counts model calls per day and per school and **fails closed** when Redis is unreachable, which is the opposite of `rateLimit.js` and deliberately so — failing open there briefly unthrottles our own CPU, failing open here spends a rationed external resource with no way to stop it. Contact details are tokenised out of every payload before it leaves and substituted back after, so no phone number for a child, parent or crew member is ever sent · M23 |

---

## Workflow coverage

`docs/WORKFLOWS.md` defines nine critical flows. **All nine are complete.** §4 closed
with `SC-16` in M9.4, §8 with M18 and §9 with M13 — and this table had not been updated
to say so for any of them. §3 was the last, and closed with M21.

| § | Workflow | Status |
|---|---|---|
| 1 | Morning boarding | ✅ all 8 steps |
| 2 | Drop-off | ✅ all 6 steps |
| 3 | Bus breakdown | ✅ all 8 steps — steps 2–4 closed by `VehicleIncident` in M21 |
| 4 | Route deviation | ✅ all 6 steps — detection M5, reason and sign-off M9.4 (SC-16, CA-07) |
| 5 | Emergency | ✅ all 6 steps |
| 6 | End-trip reconciliation | ✅ blocks, with an audited override |
| 7 | Student changes bus | ✅ effective-dated, history preserved |
| 8 | Parent complaint | ✅ raised, routed, assigned, answered, resolved, closed (M18) |
| 9 | Announcement | ✅ audience as a rule, per-recipient acknowledgement (M13) |

---

## Permissions that enforce nothing

The clearest signal of an unbuilt feature: a permission granted to a role that no route
references.

| Permission | Feature | Row |
|---|---|---|
| `reports.view` | Reports and analytics | SC-18 · M12 |
| `parent.create` | — | Parent accounts are created under `user.create`; this one is redundant and should be either used or removed |
| `tracking.ingest.view` | — | `GET /tracking/devices/offline` is gated on `device.view` instead |

`route_deviation.view` / `.create` / `.resolve` left this list in M9.4;
`subscription.view` / `.manage` and `system_settings.manage` left it in M11; and all
four `incident.*` left it in M21.

**This list can no longer grow by accident.** `npm run check:constants` fails
when a permission belongs to no role at all, which is the hole the twelve
entries above fell through — a permission nobody holds cannot refuse anything,
and nothing was asserting otherwise. The complementary check, that every
permission is *referenced by a route*, is not automated: a permission can
legitimately exist for a milestone that has not landed, and the rows above are
how those are tracked.

Permissions the specification named that were never created as constants, plus the ones
the milestones above now require:

| Permission | Introduced by |
|---|---|
| `announcement.create` / `.update` / `.publish` / `.acknowledge` | SC-17, SC-25 · M13 |
| `complaint.create` / `.view` / `.manage` / `.assign` | SC-21, SC-30, PA-09 · M18 |
| `documents.view` / `.manage` / `.share` | SC-22, SC-28, PL-27 · M19 |
| `timetable.view` / `.publish` | TE-05, SC-31, PA-11 · M17 |
| `event.view` / `.manage` · `holiday.manage` | SC-26, SC-27 · M17 |
| `crew_message.send` | CA-08, CA-10, CA-11 · M20 |
| `org_chart.view` | SA-21, SC-29, CO-08 · M16 |
| `subscription.request` · `payment.view` / `.declare` / `.confirm` | SA-24, SA-25 · M22 |
| `reports.export` | SC-18 · M12 |

Each has to be added to `backend/src/constants/permissions.js`, to the frontend copy —
`npm run check:constants` fails if the two disagree — and to a role bundle in the same
change. That script was cited here from M13 and **did not exist until M22**; it does now,
and it carries the role assertion this paragraph used to ask for.

---

## Collections specified but not built

**None left.** `subscriptionPlans` and `schoolSubscriptions` shipped as `packages` and
`subscriptions` in M11, `payments` in M22, `announcements` in M13, `complaints` and
`complaintComments` in M18, `vehicleDocuments` / `driverDocuments` as one `storedFiles`
collection in M19, and `vehicleIncidents` in M21.

And the collections the milestones above add, which the spec did not name:

| Collection | Row | Milestone |
|---|---|---|
| `packages` · `packageTerms` | SA-18 | M11 |
| `purchaseOrders` · `invoices` | SA-20, SA-11 | M11 |
| `announcementReceipts` — one per recipient, like `notifications` | SC-25 | M13 |
| `timetables` | TE-05 | M17 |
| `schoolEvents` · `holidays` | SC-26, SC-27 | M17 |
| `sharedFiles` — the share, separate from the stored object | SC-28 | M19 |
| `crewMessages` | CA-10 | M20 |
| `subscriptionRequests` — the school's half of the sale, with the offer frozen onto it | SA-24 | M22 |
| `payments` — a row per claimed transfer, declared and then confirmed | SA-25 | M22 |
| `vehicleIncidents` | SC-15 | M21 |

`announcementReceipts` is the one to get right: an announcement that 300 parents must
acknowledge is one `announcements` row and 300 receipts, for the same reason
`notifications` is a row per recipient and not a row per event — "has this parent
acknowledged it" has nowhere else to live.

Deliberate design substitutions, **not** gaps: `sections` → embedded in `SchoolClass` ·
`parents` → `User` with role `PARENT` · `boardingEvents`/`offboardingEvents` → one
`AttendanceEvent` collection · `liveLocations` → Redis, not MongoDB.
