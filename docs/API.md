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

### Getting a day on the road — M4, M24
| Method | Path | Permission |
|---|---|---|
| GET | `/trips/readiness` | `trip.view` |
| POST | `/trips` | `trip.create` |
| PATCH | `/trips/:tripId/crew` | `trip.create` |
| GET | `/trips/mine` | `trip.view` |

`/trips/readiness` answers, per vehicle, whether it can run on a date and what
is missing if it cannot — route, stops, driver, caretaker, children — each
blocker carrying the screen that fixes it. Reading it also repairs trips that
were provisioned before their bus had a crew, so the answer describes the day
after that repair.

`PATCH /trips/:tripId/crew` sets or changes the crew while the trip is still
`SCHEDULED`. It is refused once the trip has started: from then on the names on
it are the record of who took the children, not a plan. A trip is never created
without a driver, nor without a caretaker on a `DRIVER_AND_CARETAKER` vehicle —
see *Getting a day on the road* in `docs/WORKFLOWS.md`.

### Addresses and where everybody is — M25
| Method | Path | Permission |
|---|---|---|
| PATCH | `/schools/me` | `school.update` |
| POST | `/routes/:routeId/school-stop` | `stop.create` |
| GET | `/stops/nearest` | `assignment.view` |
| GET | `/students/:id/nearest-stops` | `assignment.view` |
| GET | `/transport-assignments/stop-distances` | `assignment.view` |

A run is a loop from the campus and back to it, so the campus is a point
before it is anything else. `PATCH /schools/me` takes the address text and,
optionally, `location: { lat, lng }` — a pin placed by a person, which is kept
and never recomputed. Sending `location: null` removes it. With no pin and a
`GOOGLE_MAPS_SERVER_KEY` configured the server geocodes the text; with no key
the address is still stored, because an address with no point is a note a
driver can read.

`POST /routes/:routeId/school-stop` copies that campus onto a route as its one
school stop, appended last. Asking twice changes nothing, and a route is
refused a second school stop however it is added.

A student's `homeAddress` and a user's `address` take the same shape and are
both `select: false` — they are returned by the single read, never by a list.
A child created with no address of their own inherits the first linked
parent's, as a copy: changing the parent's afterwards does not rewrite the
child's.

The three read endpoints answer the same question from different ends:
`/stops/nearest` for a loose `lat`/`lng`, `/students/:id/nearest-stops` for a
child the school already has (`{ home: null, stops: [] }` when their home is
unplaced — the usual state, not an error), and `/transport-assignments/stop-distances`
for the whole school at once, naming children further than `farMeters`
(default 800) from the stop they were given, and separately those whose home
is not located at all.

### People — M3
| Method | Path | Permission |
|---|---|---|
| GET | `/students` | `student.view` |
| GET | `/me/children` | `child.view` or `student.view` |
| GET | `/students/:id` | `student.view` or `child.view` + own-child check |
| POST | `/students` | `student.create` |
| POST | `/students/import/preview` | `student.create` — writes nothing (`SC-20`) |
| POST | `/students/import` | `student.create` |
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

### Bulk student import — `SC-20`

Two endpoints, and the first writes nothing. `POST /students/import/preview`
returns a verdict per row — `CREATE`, `SKIP`, or `ERROR` with the reasons —
and `POST /students/import` judges the file again server-side before writing,
rather than trusting a plan the client sends back: between the two requests a
class may have been renamed or an admission number taken, and a client that
could hand us resolved ids could hand us somebody else's.

The sheet arrives as CSV **text in a JSON body**, not as multipart. A thousand
rows is about a tenth of `MAX_REQUEST_BODY`, the browser reads it with
`FileReader`, and nothing is written to disk — so there is no stored file
holding four hundred children's names, and no second route that serves it back
to whoever holds a link.

Both take `student.create`. The preview looks like the weaker of the two and
is not: it answers *which of these admission numbers are already in this
school*, which is a read of the roll in bulk, and it must cost the same
permission as adding to it.

Three refusals are part of the contract. A class is matched **by name and
never created**, because an import able to invent the school's structure would
split a year group on one trailing space. A child already on file is
**skipped, never updated**. And the seat limit is checked **once against the
whole file**, so a file over the limit is refused whole rather than filling
the last seats and then failing part-way.

Dates are read **day first** (`DD/MM/YYYY`), or ISO `YYYY-MM-DD`. The
ambiguity cannot be resolved from the data, so the convention is fixed and the
screen states it above the file picker.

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

### The organisation chart — M16

| Method | Path | Permission |
|---|---|---|
| GET | `/org-chart` | `org_chart.view` |
| GET | `/org-chart/nodes/:group/:id/children` | `org_chart.view` |

One tree, rooted at whatever height the caller stands at. With no school in
context it is the platform tree and only a system admin reaches it; with a
school it is that school's. Both are the same path, because it is one picture
read from a different height.

**`org_chart.view` opens the chart; it does not decide what is in it.** The
chart spans eleven collections, so each branch is gated on the permission that
governs its own records — `user.view` for the administrators, `class.view` for
the classes, `teacher.view` for the class teachers, `student.view` for a roll,
`parent.view` for a family, `assignment.view` for a child's bus. A branch the
caller cannot read is never queried, let alone sent, which is also why a
contractor's tree costs six reads where an administrator's costs thirteen.

The root is a fixed number of queries whatever the school's size. Everything
that grows with enrolment hangs behind a `ref`.

#### Node shape

```json
{
  "kind": "BUS", "key": "BUS:BUS-7F3K9Q", "label": "BUS-001",
  "caption": "MH-24-AB-1001 · 16 of 42 seats",
  "count": 16, "status": "AVAILABLE", "href": "/buses?focus=BUS-7F3K9Q",
  "actOn": null,
  "ref": null, "total": null, "hasChildren": true, "loaded": true,
  "children": []
}
```

`kind` is a contract, not a label: the UI colours and routes by it, so renaming
one is a breaking change. Adding one is not.

`count` and `total` are different numbers. `count` is the headline badge,
whatever that kind decides it is — a contractor's is its buses, a bus's is its
*riders*, which is not its number of children at all. `total` means only "how
many children exist behind `ref`", and is null on every node that is not a lazy
group.

Four states, from `hasChildren`, `loaded` and `ref`:

| `hasChildren` | `loaded` | `ref` | Meaning |
|---|---|---|---|
| `false` | `true` | `null` | A leaf — a driver, a stop, a parent |
| `true` | `true` | `null` | Sent whole — contractors, buses, the root tree |
| `true` | `false` | `{group, id}` | Fetch it; `total` says how many |
| `true` | `false` | `null` | A school in the platform tree — opened by switching tenant via `actOn`, not by fetching |

#### Opening a branch

`ref` is an object, `{group, id}`, and not the node's `key`. They are different
things: `key` is the client's identity for a row — it has four shapes, one of
them three segments long, because the same class hangs under two teachers — and
`ref` is a server address. Dispatching on the first token of a client-supplied
string would also be a dispatch on attacker input, where an enum checked before
the handler runs is not.

Six groups: `CLASS_STUDENTS`, `SECTION_STUDENTS`, `CLASS_UNSECTIONED_STUDENTS`,
`BUS_STUDENTS`, `ROUTE_STOPS`, `BUS_DEVICES`.

The roll belongs to whichever of a class or its sections actually holds the
children, never both — a child drawn in two places has two node ids and two
counts that can disagree. A class with no sections uses `CLASS_STUDENTS`; one
with sections puts the roll on each `SECTION_STUDENTS`, and keeps
`CLASS_UNSECTIONED_STUDENTS` for anyone it has not placed, who would otherwise
be in the chart nowhere at all. A section is addressed by its own `_id`: it is a
subdocument, so the class that owns it is found *by* the section, which is also
what makes one from another school answer "not found".

A group answers **two levels deep** — a child arrives with their parents and
their current bus already attached — so opening a class of thirty is one
request rather than thirty-one. Paged with the standard envelope, so
`meta.hasMore` says whether to offer more; `limit` caps at 100.

Three refusals, meaning three different things:

| Status | When |
|---|---|
| `422` | The group is not one that exists, or the id is not an id. Rejected before any read, and **not** a security event |
| `403` | This role cannot read that *kind* at all. Checked before the lookup, so a probe learns nothing about which ids exist |
| `404` | The id is not in this school. A `403` here would confirm the record exists |

#### On naming children

The chart used to carry no child's name at all. It now reaches individual
children, because an administrator building a school needs to see that a class
has a roll, that a child has somebody who can be telephoned, and that they have
a seat on a bus — three facts that otherwise live on three screens. Two things
bound it: a name never appears in the root tree, only inside a group somebody
opened by name through a second authorization pass; and the branch is gated on
`student.view`, which no contractor, driver, caretaker or parent holds.

It carries no `select: false` field at any depth — no medical note, no date of
birth, no photograph — so it is an ordinary read with the same footprint as the
student directory, and needs none of the audit `GET /students/:id?includeSensitive=true`
carries.

### Finding a record — M16

| Method | Path | Permission |
|---|---|---|
| GET | `/org-chart/search?q=…&limit=…` | `org_chart.view` |

The canvas draws only what has been opened, so filtering what is on screen
cannot find a child: they live behind a branch nobody has opened yet. Each match
therefore comes back with the **path** from the school down to it — every node
between, in order, with the lazy ones carrying the `ref` needed to fetch them —
so the client can open its way there rather than guessing.

```json
{ "kind": "STUDENT", "label": "Aarav Deshpande", "caption": "ADM-2026-0001",
  "key": "STUDENT:STU-8M2XT4",
  "trail": ["Shri Public School", "Classes", "Class 5", "Section A", "The roll"],
  "path": [ … ], "reachable": true, "hint": null }
```

`trail` is the one line shown under a name in the result list, and it is the
point of the result rather than decoration: two children called Aarav are told
apart by `Classes › Class 5 › Section A`, not by their names.

**What is searched**, each gated on the same permission its branch is:

| Kind | Found by |
|---|---|
| Student | name, admission number |
| Parent | name, email |
| Teacher · Driver · Caretaker | name, email, phone, employee code |
| Administrator | name, email |
| Bus | fleet number, registration, make, model |
| Contractor | name, contact, email |
| Class | name |
| Route | name, code, area |
| Stop | name, landmark |
| Device | label, device id |

A contractor searching for a child finds **nothing** — not a refusal, which
would itself confirm that a child of that name exists.

A **parent** has no branch of their own: they hang under a child, so the path to
a family runs through one of them. One whose children have all left, or who was
created and never linked, comes back `reachable: false` saying why — an account
attached to nobody is usually a mistake, and worth finding.

`reachable: false` means the record exists but has no node: crew appear only as
a vehicle's default crew, so somebody nobody has given a bus is worth finding —
often precisely because of it — and the `hint` says why rather than the row
silently doing nothing.

**Filters.** `kinds` is a comma-separated list of node kinds. Alongside it,
each relationship a kind is narrowed by has its own parameter — `classId` with
an optional `sectionId`, `contractorId`, `routeId`, `busId` — validated as the
sort of identifier it is, so a caller cannot invent a field to filter on. That
is the same reasoning as the allowlisted `filterSpec` on the list endpoints.

A chosen kind narrows the *query*, not the results: a kind nobody asked for is
never read, which makes a filtered search cheaper rather than merely shorter.

**One kind gets the whole limit.** A search across eleven collections samples a
handful of each, which is right for a search and wrong for a register — "every
child in 7-B" answered with eight of twenty-seven is a wrong answer rather than
a short one. With exactly one kind named, the caller's `limit` (up to 100)
applies to it, and results come back sorted for reading: people by surname,
buses by fleet number, stops in running order.

A relationship filter answers with the kinds that relationship is *about*, and
no others — a bus whose name happened to match the term coming back beside a
class's children would read as the filter having been ignored. Two of them span
more than one kind, because the relationship does:

| Filter | Answers with |
|---|---|
| `classId` (+ `sectionId`) | the children on the register, the teachers who take it, and the families behind them |
| `contractorId` | the firm's buses, drivers and caretakers |
| `routeId` | the stops on it |
| `busId` | the devices on it |

Either a term or a filter is required, and a term on its own is at least two
characters: one matches most of a school, and the answer is both useless to read
and expensive to build. **With a filter there is no minimum**, because "every
child in 7-B" is a question worth asking with no term at all.

**Multi-word terms match word by word**, each against any searchable field, all
of them required. A single regex over the whole term only ever matched one
field, so searching a person by the name you would actually say — "Aarav
Deshpande" — found nothing, because the first name and the surname live in
different fields. This applies to every list endpoint's `q`, not only here.

### The class teacher of a section — M16

| Method | Path | Permission |
|---|---|---|
| PUT | `/classes/:id/class-teacher` | `class.update` **and** `teacher.update` |

```json
{ "sectionId": "...", "teacherId": "..." }
```

Its own route rather than part of the class `PATCH`, for the reason a teacher's
own assignments are separate too: this is a relationship between two
directories, and sending the class back would mean sending its other sections
with it, where a stale copy could overwrite somebody else's edit.

**The link is stored at both ends and written at both ends**, in one
transaction — `SchoolClass.sections[].classTeacherId` and the matching
`Teacher.assignments[]` entry. Only the teacher's end was ever written before,
so a seeded school with three class teachers showed "No class teacher" under
every section; the chart reads the section's end. `PUT /teachers/:id/assignments`
now keeps the section's end in step for the same reason. This is `linkParent`'s
rule and B-06's: both ends together, or neither.

Assigning **releases the previous holder** — a section has one class teacher,
and leaving the old one set would give two people the same job. A `null`
`teacherId` clears the post, which is a thing that happens and should not
require editing the class to do.

A teacher assigned to a class with **no section named** is treated as the class
teacher of all of its sections, which is how a school that has not divided the
job records it.

### The calendar — M17

| Method | Path | Permission |
|---|---|---|
| GET | `/me/calendar` | `event.view` |
| GET | `/timetables` | `timetable.view` |
| GET | `/timetables/class/:classId` | `timetable.view` |
| GET | `/timetables/class/:classId/history` | `timetable.view` |
| POST | `/timetables` | `timetable.publish` |
| GET | `/events` | `event.view` |
| POST | `/events` | `event.manage` |
| PATCH | `/events/:id` | `event.manage` |
| POST | `/events/:id/cancel` | `event.manage` |
| GET | `/holidays` | `event.view` |
| POST | `/holidays` | `holiday.manage` |
| POST | `/holidays/:id/withdraw` | `holiday.manage` |

**There is no `PATCH /timetables/:id`, and that is the design.** Publishing a
class's week supersedes the current one rather than editing it, so a parent
who learns on Tuesday that games moved can be shown that it *moved* — the old
version is kept and `supersededAt` marks it. A partial index on
`supersededAt: null` keeps exactly one current timetable per class and section
while letting the history pile up underneath it.

`timetable.publish` is narrowed by relationship, not by role. `classScopeFor`
returns a teacher's own classes and `null` for everyone else, so a teacher
publishing for a class they do not teach is refused and an administrator
correcting any of them is not (`SC-31`).

`/me/calendar` takes no identifier, for the same reason `/me/children` does
not: there is nowhere to name another family. It answers with this family's
children, their classes' current timetables, the declared holidays and the
events that concern them — one round trip rather than three, and events
addressed to other classes are filtered out rather than sent and hidden.

Holidays and events are withdrawn and cancelled rather than deleted. Trips
were — or were not — generated on the strength of a holiday, so the decision
leaves a trace.

**The operational half.** `isTransportHoliday` is read by `createTrip`, so a
declared holiday with `affectsTransport` refuses trip creation for that service
date. Before it, a holiday produced a full morning of trips and a
reconciliation alert for every child who did not board a bus that never ran.
`allowOnHoliday` is the deliberate override for the exception.

### Queries and complaints — M18

| Method | Path | Permission |
|---|---|---|
| GET | `/complaints` | `complaint.view` |
| GET | `/complaints/summary` | `complaint.view` |
| GET | `/complaints/:id` | `complaint.view` |
| POST | `/complaints` | `complaint.create` |
| POST | `/complaints/:id/reply` | `complaint.view` |
| POST | `/complaints/:id/assign` | `complaint.manage` |
| POST | `/complaints/:id/status` | `complaint.manage` |
| POST | `/complaints/:id/category` | `complaint.manage` |

**One collection, three audiences.** A parent, a teacher and the office all
call `GET /complaints` and are answered with their own rows — the narrowing is
`complaintService.scopeFor`, merged into the query rather than applied after
it, so a caller cannot page past their own into somebody else's. A parent sees
what they raised; a teacher sees what was addressed to them by name
(`TE-07`); the office sees the queue (`SC-30`). Anything out of scope answers
404, not 403, for the same reason every other record id does.

**Replying is gated on `complaint.view`, not `complaint.respond`.** A parent
replying on their own thread is not exercising a staff permission. The service
refuses an internal note from anybody who is not staff, and the scope refuses
a thread that is not theirs.

**Internal notes never leave the office.** Staff discuss a complaint on the
same thread the parent reads, marked `isInternal`; a non-staff read strips
them server-side, so there is no client-side "hide this" to get wrong.

**A staff reply acknowledges it.** Answering *is* acknowledging, so the status
moves itself rather than waiting for a second button that would drift out of
step with reality. A parent's reply does not.

**Status follows `WORKFLOWS.md §8`** — OPEN, ACKNOWLEDGED, INVESTIGATING,
RESOLVED, CLOSED — through `COMPLAINT_TRANSITIONS`, which reuses
`INCIDENT_STATUS` rather than declaring a second enum with the same five
words. CLOSED is the end; RESOLVED can go back to INVESTIGATING, because
reopening is real and a closed thread being reopened is a new complaint.

**Safety records are retained.** `CHILD_SAFETY` and `DRIVING` set `isSafety`
at creation and the schema refuses to delete such a row — `deleteMany` must
prove it excludes them with `isSafety: false` or it is rejected outright.
Re-filing the category can *add* the flag and never removes it, so a complaint
about a child's safety cannot be laundered into a deletable one. Resolving one
requires a note: a retained record that says only "RESOLVED" meets the letter
of the rule and none of its point.

**The SLA clock starts when the parent pressed send.** `dueAt` is frozen onto
the record from `school.settings.complaintResponseHours` (48 by default), not
computed on read, so shortening the window does not retrospectively make last
week's queue look late.

### Files and documents — M19

| Method | Path | Permission |
|---|---|---|
| GET | `/me/files` | `file.view` |
| GET | `/files/expiring` | `file.view` |
| GET | `/files` | `file.view` |
| GET | `/files/:id` | `file.view` |
| GET | `/files/:id/download` | `file.view`, **or** a signed token |
| POST | `/files/:id/link` | `file.view` |
| POST | `/files` | `file.upload` |
| PATCH | `/files/:id` | `file.manage` |
| DELETE | `/files/:id` | `file.manage` |

**One access rule, in one function.** `fileService.canRead(file, ctx)` answers
"may this person read this file" for all six callers. A medical form on a
child, a driver's licence, a contractor's fitness certificate and a circular
sent to every parent have four different answers, and spreading those across
the routes that happen to serve them is how one of them ends up wrong. It is
a function rather than a query filter because the guardian case needs a
lookup, and a filter that silently omitted rows would make a forbidden read
look like an empty list.

**The storage key never leaves the server.** Keys are random, tenant-prefixed
and carry no extension — `<schoolId>/<yyyy>/<mm>/<uuid>` — so nothing can be
served by path and a key cannot be guessed from a filename. Every read strips
it; returning it would make the bucket the access boundary instead of this
service.

**Type is checked twice.** The declared MIME against an allowlist, and the
filename's extension against that type. `docs/SECURITY.md` asks for both,
because either alone is defeated by renaming. Downloads are always
`Content-Disposition: attachment` with `nosniff`: an inline PDF or SVG renders
in this API's own origin, and an uploaded document is not something to run
scripts from.

**Signed links name their holder.** `POST /files/:id/link` returns
`<expiresAt>.<userId>.<signature>`, where the signature covers all three. A
forwarded link is useless to whoever receives it, the account is re-loaded and
re-checked on use so a suspension takes effect immediately, and `canRead` runs
exactly as it does for a header request. Issuing a link runs the same read
check, so one can never be minted for a file the asker could not already
fetch.

That route is mounted **before** the routers at `'/'` in `routes/v1/index.js`,
for the same reason `/platform` is: each of those applies `authenticate` at
its own router level, which in Express runs for every path under the mount
including ones it does not define — so a link carrying its credential in the
query string would be refused before it was ever read.

**Deletion is soft.** The bytes go, the row stays marked with who removed it
and when. A school will eventually need to answer "who deleted the insurance
certificate".

**Expiry.** `expiresOn` is on the file because the thing that expires is the
certificate, and the certificate is the file. A daily sweep
(`jobs/documentExpiry.js`) warns at a month, a week and on lapse — once per
stage, stamped with that stage's own boundary rather than with "now", so a
nightly job does not report the same document thirty times.

### Crew-to-parent contact — M20

| Method | Path | Permission |
|---|---|---|
| GET | `/crew-messages` | `crew_message.view` |
| GET | `/trips/:tripId/messages` | `crew_message.view` |
| POST | `/trips/:tripId/messages` | `crew_message.send` |

**There is no recipient field, and that is the feature.** A crew member
cannot address a parent; they address *this run's parents*, and the frozen
manifest decides who that is. `audiences` names a rule — `TRIP_PARENTS`,
`OFFICE`, `CLASS_TEACHERS` — never a person. Neither side learns a phone
number, which is what `CA-08` means by an approved channel; a reply comes back
as a query (`PA-09`), not as a call.

**Only the crew on that trip.** Membership is `staffId` against the trip's
driver and caretaker — the seam `deviationService` and `trackingService`
already use. An administrator holds `crew_message.view` and **not**
`crew_message.send`: the message says "the person with your child is telling
you something", and the office sending one would make that untrue. The
office's instrument is an announcement.

**The school writes the wording.** A kind and, for lateness, a delay; the
crew member's own line is appended rather than substituted. `CLAUDE.md`
requires the crew interface to minimise interaction while the vehicle is
moving, and a caretaker composing a sentence one thumb at a time on a bus is
what this replaces — so no family receives half a sentence.

**A message about one child goes to that child's guardians**, never to the
whole run, and the child must be on this run's manifest. Telling thirty
families that somebody's child is missing is a disclosure, not a
notification.

Messages are retained: this is the account of what a school told a family
about a journey their child was on.

### Vehicle incidents — M21

`WORKFLOWS.md §3`. The four `incident.*` permissions were in four role
bundles from M1 and referenced by no route; these are the routes that read
them.

| Method | Path | Permission |
|---|---|---|
| GET | `/incidents` | `incident.view` |
| GET | `/incidents/:id` | `incident.view` |
| POST | `/incidents` | `incident.create` |
| GET | `/trips/:tripId/incidents` | `incident.create` |
| PATCH | `/incidents/:id/status` | `incident.update` |
| POST | `/incidents/:id/notes` | `incident.update` |
| POST | `/incidents/:id/resolve` | **`incident.resolve`** |
| POST | `/incidents/:id/replacement` | `incident.update` |

**The crew report; the office triages.** `incident.create` is held by the
crew, the contractor and the office. `incident.update` and `.resolve` are the
office's alone — a contractor signing off an incident on their own vehicle is
the self-certification `route_deviation.resolve` exists to prevent.

**An incident is not an emergency.** A flat tyre and a child in danger are
different sizes of thing. `emergencyService` keeps the button — no required
description, no validation that can refuse, immediate fan-out to staff and to
the parents of the children aboard. An incident has a required description,
a status that is worked through, and a replacement vehicle recorded against
it. Collapsing the two would make every flat tyre an emergency, and a safety
alert that fires for flat tyres is one nobody reads.

**The manifest is frozen** at report time, exactly as an emergency freezes
it: "who was on that bus when it broke down" cannot be reconstructed
afterwards from attendance events.

**Reporting a breakdown has three side effects**, each conditional on
something real: the trip moves to `BREAKDOWN` if the transition is legal, the
bus comes off the road if the reporter says it cannot continue, and the
office is notified. None of them can fail the report — an incident that was
not recorded because a status update was refused is the worst outcome
available.

**`/incidents/:id/replacement` is steps 4 and 5.** It delegates to
`transportAssignmentService.transferBusTemporarily`, which owns the rule that
matters: a temporary reassignment never overwrites a student's permanent one
(ADR-005). This is also what finally gives `TransportAssignment.incidentId` —
`ref: 'VehicleIncident'` since M3 — something to point at.

**Resolving does not return the bus to service.** `returnToService` is a
separate flag, off by default: an incident can be closed on paper while the
vehicle is still in the workshop, and a resolution that quietly re-enlists a
broken bus is how a trip gets scheduled onto it the next morning.

### Packages, subscriptions and billing — M11

| Method | Path | Permission |
|---|---|---|
| GET/PATCH | `/platform/billing/settings` | `system_settings.manage` |
| GET | `/platform/billing/packages` | `subscription.view` |
| POST/PATCH | `/platform/billing/packages[/:id]` | `subscription.manage` |
| GET | `/platform/billing/packages/:id/quote` | `subscription.view` |
| GET | `/platform/billing/subscriptions` | `subscription.view` |
| GET/POST | `/platform/billing/schools/:schoolId/subscription` | `subscription.view` / `manage` |
| POST | `/platform/billing/subscriptions/:id/cancel` | `subscription.manage` |
| GET/POST | `/platform/billing/.../quotations` | `subscription.view` / `manage` |
| POST | `/platform/billing/quotations/:id/accept` | `subscription.manage` |
| GET/POST | `/platform/billing/.../invoices` | `subscription.view` / `manage` |
| POST | `/platform/billing/invoices/:id/pay` · `/void` | `subscription.manage` |
| GET | `/billing` · `/billing/usage` | `subscription.view` · `school.view` |

### The sale a school can start itself — M22

The platform's half: a queue of what schools have asked for, and the tab
where money becomes real.

| Method | Path | Permission |
|---|---|---|
| GET | `/platform/billing/requests` | `subscription.view` |
| POST | `/platform/billing/requests/:id/quote` | `subscription.manage` |
| POST | `/platform/billing/requests/:id/reject` | `subscription.manage` |
| POST | `/platform/billing/requests/:id/invoice` | `subscription.manage` |
| POST | `/platform/billing/requests/:id/activate` | `subscription.manage` |
| GET | `/platform/billing/payments` | `payment.view` |
| POST | `/platform/billing/payments/:id/confirm` | **`payment.confirm`** |
| POST | `/platform/billing/payments/:id/reject` | **`payment.confirm`** |

The school's half. Tenant-scoped like every other school route, and these
are the **only** three billing verbs a tenant holds:

| Method | Path | Permission |
|---|---|---|
| GET | `/billing/access` | `school.view` |
| GET | `/billing/packages` | `subscription.view` |
| GET | `/billing/requests` · `/billing/quotations` · `/billing/payments` | `subscription.view` · `payment.view` |
| POST | `/billing/requests` | `subscription.request` |
| POST | `/billing/requests/:id/withdraw` | `subscription.request` |
| POST | `/billing/quotations/:id/accept` | `subscription.request` |
| POST | `/billing/invoices/:id/payments` | `payment.declare` |

**The three steps a tenant can take change nothing.** Asking for a package
raises a question, accepting a quotation promises to pay, and declaring a
transfer records a claim. The three things that actually move — the price,
the invoice and the term — are all the platform's. That is why
`subscription.request` and `payment.declare` are safe to hand a school
administrator when `subscription.manage` and `payment.confirm` are not, and
it is the property `tests/integration/saleSecurity.test.js` is written
against.

**`POST /billing/requests` carries no money and no kind.** Not a price, not
a discount, not a status, not a school. The package and term are re-priced
server-side; the kind (`TRIAL`, `NEW`, `RENEWAL`, `CHANGE`) is **derived**
from what the school is already on, because a client that could name it
could name `TRIAL` for a paid package and let itself in free.

**Declared is not received.** `Payment.status` is `DECLARED` until somebody
holding `payment.confirm` has seen the money. An invoice's balance is
**summed** from its confirmed payments rather than incremented, so a retried
confirmation cannot credit a school twice, and the transition itself is the
lock — `findOneAndUpdate` filtered on `status: DECLARED`, so exactly one
writer of two racing ones moves it.

**One open request per school**, and **one trial per school, ever** — the
first by a unique sparse index on a field that is the school while the
request is open and absent afterwards, the second by `Subscription.isTrial`
queried across the whole history, because a finished trial and a finished
paid year both read `EXPIRED`.

**A term starts when the money is confirmed**, and a renewal that arrives
early starts the day after the current term ends. Nobody should lose the
rest of March by paying on time.

**`GET /billing/access`** answers what the school may do right now, so a
screen can warn before a save is refused rather than after.

### What a lapsed subscription actually does — M22, `SA-26`

`accessService` decides, and `resolveTenant` applies it — beside the tenant
itself, so a router added next year is covered by a file nobody has to
remember to edit. A refusal is **402** with `SUBSCRIPTION_INACTIVE`.

Two states and deliberately no third:

| | |
|---|---|
| `OPEN` | Everything the role allows. |
| `RESTRICTED` | Reads, safety, a trip already running, and paying us. No new records. |

**There is no state in which a bus stops reporting, a child cannot be marked
aboard, or an emergency cannot be raised.** A lapsed invoice is an accounting
problem; a bus halfway through a route with forty children on it is not, and
the two must never become the same incident. The exemption list in
`accessService` is where that is actually written down — `/emergencies`,
`/tracking`, the attendance sync, a running trip's own routes, crew
messages, complaints, `/notifications`, `/me`, and all of `/billing`,
because the whole point of the restriction is that the school can lift it.

Not exempt, and this is the commercial lever: students, buses, routes,
stops, classes, users, assignments, contractors, devices, announcements,
events, holidays, timetables and files. A lapsed school stops **growing**.

**A system admin acting inside a school is never gated.** They are the person
who fixes a school that cannot operate, and every one of their requests is
already audited as a cross-tenant action.

**A lapse is not a suspension.** The expiry sweep used to set
`School.status = SUSPENDED`, and `authService` refuses a sign-in to any
school that is not operational — so the one account able to renew was locked
out of the renewal screen by the lapse itself. The sweep now marks the
subscription `EXPIRED` and leaves the tenant alone; suspending a school
stays a deliberate act by a platform operator, with a reason on it.

**Money is integer paise, everywhere.** `0.1 + 0.2 !== 0.3`, and an invoice
whose total disagrees with the sum of its lines by one paisa is an invoice an
accounts department will refuse — correctly, because it does not add up.
`utils/money.js` is the only place a rupee figure exists, and it converts at
the edge.

**A subscription is a receipt, not a pointer at the shop window.** Price,
discount, limits and features are all copied onto it at the moment of sale.
Nothing reads back through `packageId` to decide money or access, so editing
the catalogue in October cannot restate what a school agreed in March. That
single decision is what most of this subsystem exists to protect, and it is
the first thing the tests assert.

**A discount belongs to the term, not to the sale.** The catalogue prices
one-, two- and three-year terms; the gross is multiplied first and the
discount applied once, because "10% off a three-year term" and "10% off each
of three years" differ by a paisa on odd amounts and the agreement says the
first.

**Entitlements bite.** `School.features` carried six flags from M2 that
nothing read. `entitlementService` is what reads them, and what counts seats
— live, against the records that exist now, so retiring a bus returns the
seat. The refusal lives in the service that creates the record rather than on
a route, so every path meets the same rule. **No subscription means
unlimited**, not zero: the alternative is every existing school locked out
the moment billing ships.

**Quotation, then purchase order, then invoice.** The PO number is captured
on acceptance because it does not exist before then — a procurement office
raises it *in response to* a quotation — and it is carried onto the invoice,
which is the whole reason the quotation comes first. A quotation becomes
exactly one invoice.

**An issued invoice is voided, never deleted.** "We never sent that" and "we
sent it and withdrew it" are different facts, and an accounts department will
eventually need the second. A paid invoice cannot be voided at all.

**A trial is a subscription**, with dates and no money on it, so it appears in
the same list as everything else — which is the only way anybody notices one
is about to run out. The daily sweep warns at a month, a week and on lapse,
then expires it into grace or into read-only. Never deletion: a school that
lapses may come back, and the children on a bus are not an accounting
problem.

### The assistant — M23

Mounted at `/assistant`. One question in, one answer out.

| Method | Path | Permission |
|---|---|---|
| POST | `/assistant/ask` | `assistant.use` |
| GET | `/assistant/status` | `assistant.use` |
| GET | `/assistant/history` | `assistant.use` |

```http
POST /api/v1/assistant/ask
{ "question": "who drives VAN-009" }

200 OK
{
  "success": true,
  "data": {
    "answer": "VAN-009 is driven by Sunil Pawar (+91…) and carries no caretaker — it is a driver-only vehicle.",
    "path": "RESOLVER",
    "intent": "WHO_DRIVES",
    "tool": "get_bus",
    "modelCalls": 0,
    "links": [{ "label": "VAN-009", "to": "/buses/BUS-7F3K9Q" }],
    "data": { "...": "the shaped tool result, for a card" }
  }
}
```

**Three layers, and the first one is the product.** A question meets a
deterministic resolver before it meets anything else: about twenty-five
question shapes matched on the sentence, each naming a tool and a template.
`path: "RESOLVER"` and `modelCalls: 0` is the common case and the intended
one.

The reason is arithmetic rather than taste. Google's free tier for the flash
models is set per project and currently reads at a couple of hundred calls a
*day* for the whole deployment. A conventional tool-calling assistant spends
two of those per question — one to choose the tool, one to narrate the result
— which is around 125 questions a day across every tenant. An office exhausts
that before lunch. So the model answers only what the resolver could not, and
narration is dropped first when the day's budget runs short.

**No tool reaches a collection.** Each of the nineteen wraps a service that
already exists, called with `contextFrom(req)` — so the tenant boundary, the
relationship scope and every permission are enforced in
`tenantRepository.scope()` exactly as they are for a screen. There is no query
written anywhere under `services/assistant/`, and no write tool in the
catalogue at all: the assistant cannot create a trip because no function
exists that would.

**The declaration set is the security boundary.** A tool whose permission the
caller does not hold is never described to the model. That is stronger than
refusing the call afterwards — the model cannot be talked into asking for a
capability it was never told exists, which is what makes an injected
instruction in a student's notes field unable to name one. The returned call
is validated against the same list on the way back.

**Contact details never reach Google.** Phone numbers, email addresses and
home addresses in a tool result are swapped for opaque tokens (`«c1»`) before
the payload leaves, and the real values are substituted back after the model
has written its sentence. Names are not tokenised: they are load-bearing —
"which bus is Aarav on" cannot be answered by a model that cannot read
"Aarav" — and the audience for M23 can already read every one of these
records on a screen. See `tokeniseContacts` in `utils/redact.js`.

**Degrading is a 200, not an error.** With no `GEMINI_API_KEY`, or with the
day's budget spent, the endpoint still answers everything the resolver knows
and returns `degraded: "ASSISTANT_UNAVAILABLE"` or
`"ASSISTANT_QUOTA_EXHAUSTED"` with suggestions. Those two codes map to 200 in
`ERROR_STATUS` deliberately: the assistant answered, it simply answered
without the model, and a 503 would make the one path that costs nothing look
like an outage.

**`requireTenant` on all three routes.** A system administrator may use the
assistant, but only inside a school they have named — there is no
cross-tenant question here, and the tools assume one tenant.

`GET /assistant/status` reports `modelEnabled` so a screen can say "reduced
mode" honestly rather than leaving a user to work out why their phrasing
suddenly matters. `GET /assistant/history` returns the caller's own recent
questions, tenant-scoped and TTL-expired after
`ASSISTANT_THREAD_RETENTION_DAYS`.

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
| PATCH | `/platform/schools/bulk-status` | `school.suspend` — `SA-14` |
| GET | `/platform/analytics/growth` | `platform.analytics.view` — `SA-12` |
| GET | `/platform/analytics/operations` | `platform.analytics.view` |
| GET | `/platform/analytics/revenue` | `platform.analytics.view` |
| GET | `/platform/analytics/tenants` | `platform.analytics.view` |
| GET | `/platform/analytics/health` | `platform.analytics.view` |
| GET | `/platform/broadcasts` | `platform.broadcast` — `SA-13` |
| POST | `/platform/broadcasts` | `platform.broadcast` |
| POST | `/platform/broadcasts/targets` | `platform.broadcast` |
| GET | `/platform/broadcasts/:id` | `platform.broadcast` |
| PATCH | `/platform/broadcasts/:id` | `platform.broadcast` |
| DELETE | `/platform/broadcasts/:id` | `platform.broadcast` |
| POST | `/platform/broadcasts/:id/send` | `platform.broadcast` |
| GET | `/platform/error-logs` | `error_logs.view` |
| GET | `/platform/error-logs/:errorId` | `error_logs.view` |
| POST | `/platform/error-logs/:errorId/resolve` | `error_logs.view` |
| POST | `/platform/client-errors` | **authenticated only** — see below |

**Error logs are groups, not occurrences (M10, `SA-07`).** A row carries a
`fingerprint`, a `count`, `firstSeenAt`, `lastSeenAt` and the most recent
sample. The fingerprint is code + route *pattern* + the message with
identifiers normalised away — deliberately **not** the correlation id (unique
per request, so it would group nothing), not the user or school ("every
tenant is hitting this" is the finding), not the raw endpoint
(`/students/652f…` and `/students/653a…` are one fault), and not the stack (a
minified frontend stack changes with every build while the bug does not).
Resolving a group closes it; a later occurrence opens a **new** one, because
a regression after a fix is a new thing to look at.

**Not every 4xx is kept, and not every 4xx is dropped.** Kept: 400, 403, 409,
415, 422 and every 5xx — the errors users actually hit. Dropped: 401
(protocol traffic; every tab collects one and refreshes through it), 402 (a
lapsed subscription, which the billing plane tracks), 404 (a stale bookmark
or a scanner walking the URL space), 423 (the lockout working, and
`SecurityLog` holds the attempts). 429 never reaches here — the rate limiter
answers from its own handler.

**`POST /platform/client-errors` is the only route under `/platform` that is
not the platform's own.** It is mounted above `requirePlatformScope`, because
a parent will never hold `platform.cross_tenant` and a parent's white screen
is exactly the one nobody would otherwise hear about. It is authenticated —
so a crash on the sign-in screen is not captured, which is a trade taken
knowingly: an unauthenticated write endpoint on a product holding children's
data is a spam and poisoning vector. Severity is **fixed at MEDIUM inside the
service**, never read from the payload, because the platform summary alarms
on unresolved HIGH and CRITICAL and an endpoint this open must not decide
what wakes an operator at night.

### Reports — M12

| Method | Path | Permission |
|---|---|---|
| GET | `/reports/overview` | `reports.view` |
| GET | `/reports/attendance` | `reports.view` |
| GET | `/reports/punctuality` | `reports.view` |
| GET | `/reports/utilisation` | `reports.view` |

All four take the same optional `from`/`to` window, default to the last four
weeks and are capped at a year. **Four named questions rather than a query
language**: a generic aggregation endpoint is impossible to tenant-check,
impossible to index for and impossible to change later.

**No entitlement gate.** Every one of these is a read, and `CLAUDE.md` is
explicit that a lapsed subscription restricts writes and never blocks a read —
hiding a school's own operating history behind an unpaid invoice would be a
hostage-taking rather than a dunning notice.

`reports.view` was held by SCHOOL_ADMIN and TRANSPORT_MANAGER and enforced
nothing until M12. Three data fixes had to land before any of it could be
honest:

- **`Trip.delayMinutes`** is written when a trip starts, against a
  `scheduledDepartureAt` frozen at creation. Departure, not arrival: a trip
  records only `lastStopArrivedAt`, overwritten at every stop, so there is no
  per-stop actual to compare a per-stop plan against, and a delay computed
  from the one surviving timestamp would be a guess wearing a unit.
- **`Trip.busCapacity`** is frozen at creation. `Bus.capacity` is a live
  field an administrator edits, and measuring last March's trip against
  today's number means one edit silently restates every utilisation figure
  the school has ever seen. Trips predating this are null and readers count
  them as *unmeasured* rather than substituting today's capacity.
- **`TripStudent.serviceDate`** is stamped when the manifest is built, so a
  per-day attendance aggregate is one indexed match with no join.

Every aggregation opens with `schoolId` inside `$match`, not a filter applied
to the result: an aggregation that groups first and filters afterwards has
already read another school's documents.

Where a number cannot be measured the response says so rather than returning a
zero. A trip whose route publishes no timetable is excluded from punctuality and
counted in `unmeasuredTrips`; a trip with no capacity snapshot contributes its
boardings but neither half of the utilisation ratio. `overview.punctuality` is
`null`, not a perfect score, when nothing in the window carried a timetable.

**`CO-05` remains open.** `reports.view` is not in the contractor bundle, so no
contractor can reach these paths. Every aggregation nevertheless applies
`ctx.scope`, and that is asserted by a test: the day somebody grants the
permission is not the day to discover four aggregations were written without a
contractor in mind.

The screen is **Operations → Reports** (`frontend/src/modules/reports/`), gated
on `reports.view`.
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
