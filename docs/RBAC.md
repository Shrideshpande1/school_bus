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
| `DRIVER` | Active trip | Operates the vehicle. Deliberately **cannot** record student attendance. |
| `CARETAKER` | Active trip | Owns the student manifest. |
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

### Why the driver cannot mark attendance

`student.board` and `student.offboard` are granted to `CARETAKER` and withheld
from `DRIVER`. This is a safety rule, not an org-chart detail: the driver must
not be working a manifest while the vehicle is moving. It is asserted in
`backend/tests/unit/tenancy.test.js`.

### Per-user grants and denials

`user.extraPermissions` adds to the role's set; `user.deniedPermissions` removes
from it. **Denials win**, including over an explicit grant of the same
permission, so revoking a capability from one person cannot be undone elsewhere.

## Permission matrix

● granted · not granted

| Permission | SYS | ADM | TRM | CON | DRV | CRT | TCH | PAR |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| **platform** | | | | | | | | |
| `platform.cross_tenant` | ● | · | · | · | · | · | · | · |
| `platform.analytics.view` | ● | · | · | · | · | · | · | · |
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
| `student.board` | ● | ● | · | · | · | ● | · | · |
| `student.offboard` | ● | ● | · | · | · | ● | · | · |
| `student.mark_absent` | · | · | · | · | · | ● | · | · |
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
| `manifest.view` | · | · | · | · | · | ● | ● | · |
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
| **reports** | | | | | | | | |
| `reports.view` | ● | ● | ● | · | · | · | · | · |
| **audit** | | | | | | | | |
| `audit.view` | ● | ● | · | · | · | · | · | · |
| **subscription** | | | | | | | | |
| `subscription.view` | ● | · | · | · | · | · | · | · |
| `subscription.manage` | ● | · | · | · | · | · | · | · |

## Rules

- Authorization is enforced server-side. UI visibility is never security (ADR-009).
- Permissions are resolved per request from the role matrix, **not** carried in
  the access token — so revoking one takes effect immediately rather than
  whenever the user's current token happens to expire.
- A denial is recorded as a `PERMISSION_DENIED` security event; a relationship
  failure as `RELATIONSHIP_DENIED`.
- Error messages never name the missing permission: that is itself a hint.
- `SYSTEM_ADMIN` access is permitted but never silent.

## Escalation

`user.create` without a guard is every permission in the product: create a
SCHOOL_ADMIN, sign in as them, do anything. `constants/permissions.js` therefore
exports `ESCALATING_PERMISSIONS` — the ones that confer power over accounts,
tenants or the platform — and `userService.assertCanGrantRole` refuses to create
a role carrying any of them the caller does not hold.

It has to be that explicit set rather than a subset comparison across whole
roles, because **roles are not a hierarchy**. A PARENT holds `child.view`, a
DRIVER holds `tracking.publish`, a CARETAKER holds `manifest.view` — a
SCHOOL_ADMIN has none of those and should not, yet creating all three is the
ordinary case. Comparing full permission sets would refuse it.

`SYSTEM_ADMIN` is not creatable through any tenant-scoped route at all: the role
is absent from the request schema and the service refuses it again.
