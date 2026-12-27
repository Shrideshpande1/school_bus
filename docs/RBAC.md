# RBAC / Permissions

Authorization is permission-based, never role-based at the call site. A route
declares the permission it needs; `authorize()` checks it against the
authenticated principal. There is no `if (user.role === 'admin')` anywhere in the
codebase, and a test asserts the role boundaries below.

Implementation:
- `backend/src/constants/permissions.js` — the permission vocabulary
- `backend/src/constants/roles.js` — role to permission mapping (source of the matrix below)
- `backend/src/middleware/authorize.js` — enforcement and relationship guards
- `backend/src/middleware/authenticate.js` — `effectivePermissions()`

## Roles

| Role | Scope | Notes |
|---|---|---|
| `SYSTEM_ADMIN` | Platform-wide | Holds `platform.cross_tenant`. Not attached to any school; must name one per request. Every cross-tenant access is logged. |
| `SCHOOL_ADMIN` | One school | Full operational and administrative control of their own school. |
| `TRANSPORT_MANAGER` | One school | Operations without school-wide user administration. |
| `CONTRACTOR_ADMIN` | One contractor | Narrowed further by `contractorId`, not by role alone. |
| `DRIVER` | Active trip | Operates the vehicle. Records attendance **only** on a bus declared `DRIVER_ONLY`. |
| `CARETAKER` | Active trip | Owns the student manifest on a bus that carries one. |
| `TEACHER` | Own classes | Read-only view of their class's transport status. |
| `PARENT` | Own children | Narrowed by `childStudentIds`, not by role alone. |

## Three layers of access control

A permission is necessary but never sufficient. Every protected request passes
through all three:

1. **Permission** — does this role hold the capability at all?
2. **Tenant** — `resolveTenant` derives `schoolId` from the principal. A
   `schoolId` in a header, body, query or route parameter is ignored, and a
   mismatch raises `TENANT_MISMATCH` plus a HIGH security event.
3. **Relationship** — `requireOwnChild`, `requireOwnContractor`,
   `teacherService.classScopeFor`, and active-trip checks. A parent holds `child.view`;
   that does not make every child viewable. A teacher holds `student.view`; that does not
   make every student in the school viewable.

### When the driver may mark attendance

The rule is a safety rule, not an org-chart detail: a driver must not be working
a manifest while the vehicle is moving. The exception is the vehicle where there
is nobody else to work it.

`Bus.crewMode` is the school's declaration, per vehicle:

| `crewMode` | Who owns the manifest |
|---|---|
| `DRIVER_AND_CARETAKER` (default) | The caretaker. The driver reads the list and cannot change it. |
| `DRIVER_ONLY` | The driver. A minivan or small bus with no second crew member. |

`DRIVER` holds `manifest.view`, `student.board`, `student.offboard` and
`student.mark_absent`, and holding them grants nothing on its own — the same
shape as `crew.message.send`. Each trip freezes the bus's `crewMode` at
creation, and `services/crewAuthority.js` admits a driver only when that frozen
value is `DRIVER_ONLY` **and** they are the trip's own driver. Every other
driver, on every other trip, is refused by the service.

Three consequences worth stating:

- A driver-only bus cannot name a caretaker. The model and `busService` both
  refuse the combination, because two owners of one list is the ambiguity the
  rule exists to prevent.
- A trip on a driver-only bus must have a driver. Without one there is nobody
  on board who can record anything, so trip creation refuses it.
- The decision is read from the **trip**, never from the bus as it stands now.
  An attendance event is permanent; the authority behind it has to be too.

Asserted in `backend/tests/integration/crewMode.test.js` and
`backend/tests/unit/tenancy.test.js`.

### Per-user grants and denials

`user.extraPermissions` adds to the role's set; `user.deniedPermissions` removes
from it. **Denials win**, including over an explicit grant of the same
permission, so revoking a capability from one person cannot be undone elsewhere.

## Permission matrix

● granted · not granted ◐ held, but usable only on a trip the service admits

The one ◐ in this table is the driver's: they hold the attendance permissions
so that a one-person vehicle works at all, and `crewAuthority.js` admits them
only on a trip whose frozen `crewMode` is `DRIVER_ONLY`. See *When the driver
may mark attendance* above.

| Permission | SYS | ADM | TRM | CON | DRV | CRT | TCH | PAR |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| **platform** | | | | | | | | |
| `platform.cross_tenant` | ● | · | · | · | · | · | · | · |
| `platform.analytics.view` | ● | · | · | · | · | · | · | · |
| `platform.broadcast` | ● | · | · | · | · | · | · | · |
| **system_settings** | | | | | | | | |
| `system_settings.manage` | ● | · | · | · | · | · | · | · |
| **error_logs** | | | | | | | | |
| `error_logs.view` | ● | · | · | · | · | · | · | · |
| **security_logs** | | | | | | | | |
| `security_logs.view` | ● | · | · | · | · | · | · | · |
| **school** | | | | | | | | |
| `school.view` | ● | ● | ● | · | · | · | · | · |
| `school.create` | ● | · | · | · | · | · | · | · |
| `school.update` | ● | ● | · | · | · | · | · | · |
| `school.suspend` | ● | · | · | · | · | · | · | · |
| **user** | | | | | | | | |
| `user.view` | ● | ● | · | · | · | · | · | · |
| `user.create` | ● | ● | · | · | · | · | · | · |
| `user.update` | ● | ● | · | · | · | · | · | · |
| `user.deactivate` | ● | ● | · | · | · | · | · | · |
| **contractor** | | | | | | | | |
| `contractor.view` | ● | ● | ● | ● | · | · | · | · |
| `contractor.create` | ● | ● | · | · | · | · | · | · |
| `contractor.update` | ● | ● | · | · | · | · | · | · |
| **bus** | | | | | | | | |
| `bus.view` | ● | ● | ● | ● | ● | ● | · | · |
| `bus.create` | ● | ● | · | · | · | · | · | · |
| `bus.update` | ● | ● | ● | ● | · | · | · | · |
| `bus.assign` | ● | ● | ● | · | · | · | · | · |
| **device** | | | | | | | | |
| `device.view` | ● | ● | ● | ● | · | · | · | · |
| `device.register` | ● | ● | ● | ● | · | · | · | · |
| `device.revoke` | ● | ● | ● | ● | · | · | · | · |
| **driver** | | | | | | | | |
| `driver.view` | ● | ● | ● | ● | · | · | · | · |
| `driver.create` | ● | ● | · | ● | · | · | · | · |
| `driver.update` | ● | ● | ● | ● | · | · | · | · |
| **caretaker** | | | | | | | | |
| `caretaker.view` | ● | ● | ● | ● | · | · | · | · |
| `caretaker.create` | ● | ● | · | ● | · | · | · | · |
| `caretaker.update` | ● | ● | ● | ● | · | · | · | · |
| **teacher** | | | | | | | | |
| `teacher.view` | ● | ● | · | · | · | · | · | · |
| `teacher.create` | ● | ● | · | · | · | · | · | · |
| `teacher.update` | ● | ● | · | · | · | · | · | · |
| **class** | | | | | | | | |
| `class.view` | ● | ● | ● | · | · | · | ● | · |
| `class.create` | ● | ● | · | · | · | · | · | · |
| `class.update` | ● | ● | · | · | · | · | · | · |
| **student** | | | | | | | | |
| `student.view` | ● | ● | ● | · | · | · | ● | · |
| `student.create` | ● | ● | · | · | · | · | · | · |
| `student.update` | ● | ● | · | · | · | · | · | · |
| `student.board` | ● | ● | · | · | ◐ | ● | · | · |
| `student.offboard` | ● | ● | · | · | ◐ | ● | · | · |
| `student.mark_absent` | · | · | · | · | ◐ | ● | · | · |
| **parent** | | | | | | | | |
| `parent.view` | ● | ● | ● | · | · | · | · | · |
| `parent.create` | ● | ● | · | · | · | · | · | · |
| `parent.update` | ● | ● | · | · | · | · | · | · |
| **child** | | | | | | | | |
| `child.view` | · | · | · | · | · | · | · | ● |
| `child.transport.view` | · | · | · | · | · | · | · | ● |
| **assignment** | | | | | | | | |
| `assignment.view` | ● | ● | ● | · | · | · | · | · |
| `assignment.create` | ● | ● | ● | · | · | · | · | · |
| `assignment.update` | ● | ● | ● | · | · | · | · | · |
| **route** | | | | | | | | |
| `route.view` | ● | ● | ● | ● | ● | ● | · | ● |
| `route.create` | ● | ● | ● | · | · | · | · | · |
| `route.update` | ● | ● | ● | · | · | · | · | · |
| **stop** | | | | | | | | |
| `stop.view` | ● | ● | ● | ● | ● | ● | · | ● |
| `stop.create` | ● | ● | ● | · | · | · | · | · |
| `stop.update` | ● | ● | ● | · | · | · | · | · |
| **trip** | | | | | | | | |
| `trip.view` | ● | ● | ● | ● | ● | ● | · | · |
| `trip.create` | ● | ● | ● | · | · | · | · | · |
| `trip.start` | ● | ● | ● | · | ● | ● | · | · |
| `trip.end` | ● | ● | ● | · | ● | ● | · | · |
| `trip.override_reconciliation` | ● | ● | ● | · | · | · | · | · |
| **checklist** | | | | | | | | |
| `checklist.submit` | · | · | · | · | ● | · | · | · |
| **manifest** | | | | | | | | |
| `manifest.view` | · | · | · | · | ● | ● | ● | · |
| **tracking** | | | | | | | | |
| `tracking.publish` | · | · | · | · | ● | ● | · | · |
| `tracking.ingest.view` | ● | ● | ● | · | · | · | · | · |
| **live_location** | | | | | | | | |
| `live_location.view` | ● | ● | ● | ● | ● | ● | · | ● |
| **route_deviation** | | | | | | | | |
| `route_deviation.view` | ● | ● | ● | · | · | · | · | · |
| `route_deviation.create` | · | · | · | · | ● | ● | · | · |
| `route_deviation.resolve` | ● | ● | ● | · | · | · | · | · |
| **incident** | | | | | | | | |
| `incident.view` | ● | ● | ● | ● | · | · | · | · |
| `incident.create` | ● | ● | ● | ● | ● | ● | · | · |
| `incident.update` | ● | ● | ● | · | · | · | · | · |
| `incident.resolve` | ● | ● | ● | · | · | · | · | · |
| **emergency** | | | | | | | | |
| `emergency.view` | ● | ● | ● | · | · | · | · | · |
| `emergency.create` | ● | ● | · | · | ● | ● | · | · |
| `emergency.resolve` | ● | ● | ● | · | · | · | · | · |
| **notification** | | | | | | | | |
| `notification.view` | ● | ● | ● | ● | ● | ● | ● | ● |
| **calendar** | | | | | | | | |
| `timetable.view` | ● | ● | ● | · | · | · | ● | ● |
| `timetable.publish` | ● | ● | · | · | · | · | ● | · |
| `event.view` | ● | ● | ● | ● | ● | ● | ● | ● |
| `event.manage` | ● | ● | · | · | · | · | · | · |
| `holiday.manage` | ● | ● | ● | · | · | · | · | · |
| **complaint** | | | | | | | | |
| `complaint.view` | ● | ● | ● | · | · | · | ● | ● |
| `complaint.create` | · | · | · | · | · | · | · | ● |
| `complaint.respond` | ● | ● | ● | · | · | · | ● | · |
| `complaint.manage` | ● | ● | · | · | · | · | · | · |
| **file** | | | | | | | | |
| `file.view` | ● | ● | ● | ● | · | · | ● | ● |
| `file.upload` | ● | ● | ● | ● | · | · | · | · |
| `file.manage` | ● | ● | · | · | · | · | · | · |
| **crew message** | | | | | | | | |
| `crew_message.send` | · | · | · | · | ● | ● | · | · |
| `crew_message.view` | ● | ● | ● | · | ● | ● | · | · |
| **org chart** | | | | | | | | |
| `org_chart.view` | ● | ● | ● | ● | · | · | · | · |
| **assistant** | | | | | | | | |
| `assistant.use` | ● | ● | ● | · | · | · | · | · |
| **reports** | | | | | | | | |
| `reports.view` | ● | ● | ● | · | · | · | · | · |
| **audit** | | | | | | | | |
| `audit.view` | ● | ● | · | · | · | · | · | · |
| **subscription** | | | | | | | | |
| `subscription.view` | ● | ● | · | · | · | · | · | · |
| `subscription.manage` | ● | · | · | · | · | · | · | · |
| `subscription.request` | ● | ● | · | · | · | · | · | · |
| **payment** | | | | | | | | |
| `payment.view` | ● | ● | · | · | · | · | · | · |
| `payment.declare` | ● | ● | · | · | · | · | · | · |
| `payment.confirm` | ● | · | · | · | · | · | · | · |

## Rules

- Authorization is enforced server-side. UI visibility is never security (ADR-009).
- **`complaint.view` and `timetable.publish` are narrowed by relationship, not
  by role.** Holding the permission is where the check starts, not where it
  ends: a teacher publishes only their own class's timetable and sees only the
  complaints addressed to them, and a parent sees only the threads they
  raised. `complaintService.scopeFor` and `teacherService.classScopeFor` both
  return `null` for the office, meaning "no narrowing", and a filter fragment
  for everybody else — merged into the query rather than checked afterwards.
- **`complaint.create` is the parent's alone.** Staff raising a complaint on a
  parent's behalf would make the record say something untrue about who raised
  it; that is what an internal note on the thread is for.
- **`complaint.respond` without `complaint.manage`** is the transport desk and
  the class teacher: they may answer, and they may not assign, re-file or
  close.
- **`subscription.view` is held by a school administrator and
  `subscription.manage` is not.** A school sees what it is on, what it is
  using and what it owes; selling is the platform's act, and a tenant that
  could edit its own limits would not have limits.
- **The three billing verbs a tenant does hold change nothing** (`SA-24`,
  `SA-25`). `subscription.request` raises a question, the same permission
  accepts a quotation — which is a promise to pay — and `payment.declare`
  records a claim about a bank transfer. The three things that actually move
  are the price, the invoice and the term, and all three are the platform's.
  That is the whole reason it is safe to give a school administrator a
  billing verb at all.
- **`reports.view` enforced nothing until M12**, and the four `incident.*`
  nothing until M21. A permission granted to a role and referenced by no
  route is not a permission, it is a string — and it reads on a matrix like a
  capability that exists. `npm run check:constants` now fails when a
  permission belongs to no role at all; the other half, that a permission is
  referenced by *some* route, stays manual, because one may legitimately
  exist ahead of the milestone that uses it. `ROADMAP.md` tracks those.
- **`POST /platform/client-errors` is gated on authentication alone**, not on
  any permission, and it is the only route under `/platform` that is. A
  parent will never hold `platform.cross_tenant`, and a parent's white screen
  is exactly the crash nobody would otherwise hear about. What stops it being
  abused is not a permission but the shape of the write: severity is fixed in
  the service, the payload cannot choose its own code, and `writeLimiter`
  caps one account's rate.
- **`payment.confirm` is the single most sensitive permission in this
  table.** It is the one that turns a sentence typed into a form into a year
  of service: confirming a payment settles the invoice and starts the term.
  No tenant role holds it, it is in `ESCALATING_PERMISSIONS` so no account
  can mint another that has it, and a test asserts both of those rather than
  trusting this paragraph.
- **A school administrator can still sign in when the subscription has
  lapsed.** They are the person who renews it. The expiry sweep used to
  suspend the tenant, which locked them out of the screen where they would
  have paid — a lapse now restricts *writes* through `accessService` and
  leaves sign-in, every read, all safety actions and any trip already running
  untouched.
- **The four `incident.*` permissions enforced nothing until M21.** They were
  in four role bundles from M1 and referenced by no route, which is the
  clearest signal of an unbuilt feature there is: a permission nobody checks
  is not a permission, it is a string. `npm run check:constants` now fails on
  a permission that belongs to *no role*; the complementary check — that a
  permission is referenced by a route — stays manual, because one may
  legitimately exist for a milestone that has not landed.
- **`incident.create` is wide and `incident.resolve` is narrow.** The crew,
  the contractor and the office can all say what happened; only the office
  decides it is dealt with. Same shape as route deviations, same reason: an
  incident signed off by whoever was standing next to the bus is
  self-certifying.
- **`crew_message.send` is the crew's alone**, and the only permission in
  this table that an administrator deliberately does not hold. A message from
  the bus says "the person with your child is telling you something"; the
  office sending one would make that untrue, and the office already has
  announcements.
- **`file.view` grants nothing by itself.** Every read goes through
  `fileService.canRead`, which asks what the file is attached to and who the
  caller is: a parent sees a file shared with the guardians of their own
  child and not another family's, a contractor sees papers on their own
  vehicles and not the school's, and a staff-only file is seen by neither.
- Permissions are resolved per request from the role matrix, **not** carried in
  the access token — so revoking one takes effect immediately rather than
  whenever the user's current token happens to expire.
- A denial is recorded as a `PERMISSION_DENIED` security event; a relationship
  failure as `RELATIONSHIP_DENIED`.
- Error messages never name the missing permission: that is itself a hint.
- `SYSTEM_ADMIN` access is permitted but never silent.
- **A permission that opens a screen does not decide what is on it.**
  `org_chart.view` is the clearest case: the chart spans eleven collections, so
  `authorize()` on the route can only ask whether this person may open one at
  all. Each branch is then gated on the permission that governs its own records
  — `user.view` for the administrators, `class.view` for the classes,
  `student.view` for a roll, `parent.view` for a family — and a branch the
  caller cannot read is never queried. That is why a transport manager's chart
  has no teachers in it and a contractor's has no children, without either of
  them being a special case in the code.

### The assistant is a door, not a key — M23

`assistant.use` grants the right to *ask*, and decides nothing about what the
answer may contain. Every tool behind the assistant declares its own
permission, and a tool the asker does not hold is never described to the model
at all — so a caller with `assistant.use` and nothing else can ask questions
and be told nothing.

That is the same default-deny shape as `scopeService.filterFor()`, and it is
why the permission is withheld from a contractor administrator even though
they hold `org_chart.view`. The narrowing would work — `ctx.scope` applies in
the repository under every tool — but a relationship-scoped role asking free
text of a model is a surface worth opening deliberately rather than by
inheritance, and nothing in M23 was built or tested for it.

It is its own permission rather than a reuse of `org_chart.view` because the
two are withdrawn for different reasons. The chart is a way of reading the
school. The assistant is a way of reading the school *through a third party's
model*, and a school that decides it does not want questions leaving its own
infrastructure should be able to say so without also losing the chart.

## Escalation

`user.create` without a guard is every permission in the product: create a
SCHOOL_ADMIN, sign in as them, do anything. `constants/permissions.js` therefore
exports `ESCALATING_PERMISSIONS` — the ones that confer power over accounts,
tenants or the platform — and `userService.assertCanGrantRole` refuses to create
a role carrying any of them the caller does not hold.

`platform.broadcast` is in that set, which is worth saying because it does not
look like account power. It writes an announcement into **every tenant at
once** and puts a notification in front of everyone in the addressed group,
with no way to recall it — so an account able to grant it can reach every
school's people through somebody else's credentials. That is platform power
whatever it is called.

It has to be that explicit set rather than a subset comparison across whole
roles, because **roles are not a hierarchy**. A PARENT holds `child.view`, a
DRIVER holds `tracking.publish`, a CARETAKER holds `manifest.view` — a
SCHOOL_ADMIN has none of those and should not, yet creating all three is the
ordinary case. Comparing full permission sets would refuse it.

`SYSTEM_ADMIN` is not creatable through any tenant-scoped route at all: the role
is absent from the request schema and the service refuses it again.
