# Demo Accounts

Sixty seeded accounts covering all eight roles. Every one in this file has been
signed in through the real login endpoint — `npm run verify:logins` re-checks
them and fails if any drifts.

> **Development only.** These are fixed, published credentials for a seeded demo
> tenant. They exist so the product can be walked through without setting up
> data by hand. Never seed them into an environment that holds real children's
> records — `npm run seed` refuses to run when `NODE_ENV=production`, and that
> guard is the only thing standing between this file and a live school.

## The password

```
Demo-Password-2026
```

The same for every account below. Set by the seeder; change it with
`DEMO_PASSWORD=... npm run seed -- --fresh`.

Sign in at **http://localhost:5173**

---

## One per role

Start here. Each lands on the part of the product that role is built for.

| Role | Email | Permissions | Lands on |
|---|---|---|---|
| System admin | `ops@platform.test` | 73 | `/platform` — cross-tenant |
| School admin | `admin@xyzschool.test` | 64 | `/dashboard` — fleet, people, routes |
| Transport manager | `transport@xyzschool.test` | 41 | `/dashboard` — ops without user admin |
| Contractor admin | `admin@abctransport.test` | 19 | `/dashboard` — their own 4 buses only |
| Driver | `rahul.patil@xyzschool.test` | 17 | `/crew` — vehicle check, start trip |
| Driver, solo | `vikram.salunkhe@xyzschool.test` | 17 | `/crew` — VAN-009, no caretaker aboard |
| Caretaker | `sneha.jadhav@xyzschool.test` | 16 | `/crew` — student manifest |
| Teacher | `sharma@xyzschool.test` | 4 | `/dashboard` — own classes |
| Parent | `deshpande@example.test` | 6 | `/family` — three children |

### What to notice

**The driver cannot record attendance — unless nobody else can.**
`rahul.patil@` drives BUS-001, which carries a caretaker, so the student list
opens read-only: a driver working a manifest is a driver not watching the road.
Sign in as the caretaker for that.

`vikram.salunkhe@` drives VAN-009, a sixteen-seat minivan with nobody else
aboard. The bus is marked `DRIVER_ONLY`, so the same role on the same screen
gets the full manifest, because the alternative is a vehicle on which no child
is recorded at all. Both drivers hold the same four attendance permissions; the
bus decides which of them may use them.

**The contractor admin sees four buses, not nine.** `admin@abctransport.test`
is narrowed by `contractorId`, not by the permission set. Sign in as
`admin@sharadatransport.test` to see a different two.

**The parent sees three buses out of nine — while those trips are running.**
The Deshpande family has three children on three different routes, so with the
whole fleet out they see BUS-001, BUS-002 and BUS-003. Between trips they see
none: a guardian may watch the bus their child is actually travelling on today,
not the vehicle assigned to them in the abstract.

Open the network tab on `/family/track` — the other five buses are not filtered
out of the payload, they are never in it.

---

## Platform

| Email | Name |
|---|---|
| `ops@platform.test` | System Admin |

Not attached to any school. Must name one with the `x-school-id` header to act
inside a tenant, and every such access is written to `securityLogs`.

## School staff — XYZ Public School

| Email | Name | Role |
|---|---|---|
| `admin@xyzschool.test` | Priya Kulkarni | School admin |
| `transport@xyzschool.test` | Sunil Rathod | Transport manager |

## Contractors

| Email | Name | Contractor | Fleet |
|---|---|---|---|
| `admin@abctransport.test` | Vikram Shinde | ABC Transport | 4 buses |
| `admin@sharadatransport.test` | Manisha Kale | Sharada Travels | 2 buses |

The remaining three vehicles are school-owned, so neither contractor can see
them — BUS-007, BUS-008 and the VAN-009 minivan.

## Drivers

| Email | Name | Bus |
|---|---|---|
| `rahul.patil@xyzschool.test` | Rahul Patil | BUS-001 |
| `sachin.jadhav@xyzschool.test` | Sachin Jadhav | BUS-002 |
| `imran.shaikh@xyzschool.test` | Imran Shaikh | BUS-003 |
| `ganesh.more@xyzschool.test` | Ganesh More | BUS-004 |
| `dattatray.kamble@xyzschool.test` | Dattatray Kamble | BUS-005 |
| `nitin.chavan@xyzschool.test` | Nitin Chavan | BUS-006 |
| `santosh.gaikwad@xyzschool.test` | Santosh Gaikwad | BUS-007 |
| `prakash.sutar@xyzschool.test` | Prakash Sutar | BUS-008 |
| `vikram.salunkhe@xyzschool.test` | Vikram Salunkhe | VAN-009 — driver only, owns the manifest |

## Caretakers

| Email | Name | Bus |
|---|---|---|
| `sneha.jadhav@xyzschool.test` | Sneha Jadhav | BUS-001 |
| `kavita.deshmukh@xyzschool.test` | Kavita Deshmukh | BUS-002 |
| `rekha.pawar@xyzschool.test` | Rekha Pawar | BUS-003 |
| `sunita.bhosale@xyzschool.test` | Sunita Bhosale | BUS-004 |
| `mangala.salunke@xyzschool.test` | Mangala Salunke | BUS-005 |
| `archana.jagtap@xyzschool.test` | Archana Jagtap | BUS-006 |
| `vaishali.lokhande@xyzschool.test` | Vaishali Lokhande | BUS-007 |
| `shobha.waghmare@xyzschool.test` | Shobha Waghmare | BUS-008 |

Every crew member has a login because tracking ingest checks that the reporter
is crew on the trip. An unlinked caretaker cannot report a position, and their
bus never appears on the map.

## Teachers

| Email | Name |
|---|---|
| `sharma@xyzschool.test` | Meera Sharma |
| `kulkarni@xyzschool.test` | Anil Kulkarni |
| `rane@xyzschool.test` | Pooja Rane |

## Parents

**`deshpande@example.test`** — Anil Deshpande, the family from the brief:

| Child | Class | Bus | Pickup stop |
|---|---|---|---|
| Aarav Deshpande | 5 | BUS-001 | Latur Market |
| Anaya Deshpande | 2 | BUS-003 | MIDC Gate |
| Ishaan Deshpande | Nursery | BUS-002 | Nanded Road |

Plus **35 single-child parents** at `parent1@example.test` through
`parent35@example.test` — same password. Useful for checking that a parent with
one child sees exactly one bus: `parent10@example.test` sees BUS-004 and
nothing else.

---

## Seeing it live

```bash
docker compose up -d
npm run seed                    # if you have not already
npm run seed:trip -- --start    # today's trip for every bus
npm run simulate -- --speed 4   # drive them along their routes
```

Then sign in as `admin@xyzschool.test` and open **Live fleet**. Eight buses move
across a map of Latur and stop arrivals appear as they happen.

Sign in as `deshpande@example.test` in a second browser to see the same moment
from a parent's side — three buses, not nine. Run `seed:trip` without
`--start` and they see none, because no trip is running.

### Suggested walkthrough

1. **Driver** `rahul.patil@` → complete the nine-item vehicle check on BUS-001.
   Note the submit button stays disabled until every item is answered.
2. **Caretaker** `sneha.jadhav@` → start the trip, open the student list, mark a
   few children aboard. Turn off your network and keep marking: the rows update
   immediately and the queue drains when you reconnect.
3. **Caretaker** → try to end the trip. It is refused, names the children still
   aboard, and tells you to call the office — crews hold `trip.end` but not
   `trip.override_reconciliation`.
4. **School admin** → end it with an override and a reason. Both are kept
   permanently on the trip and in the audit log.
5. **Driver** `vikram.salunkhe@` → the same crew app on VAN-009, with no
   caretaker. The student list is his: mark children aboard, drop them off and
   end the trip without anyone else signing in.

## Checking these are current

```bash
npm run verify:logins
```

Signs in as one account per role through the real endpoint and reports the role
and permission count each actually receives. It fails if any account is missing,
if a password does not work, or if a role in the permission matrix has nobody
able to sign in as it — which is how the missing contractor-admin account was
found.

---

## Accounts created in the application

Everything above is seeded, and seeded accounts are `ACTIVE` with a known
password. Accounts created through the product behave differently, and should:

- A system admin creates a school from **Platform → Schools → Add school**, which
  creates its first administrator at the same time.
- A school admin creates parents from **People → Parents → Add parent**, and crew
  logins from the **Login** action on a driver, caretaker or teacher row.
- Either way the server generates a 14-character temporary password and shows it
  **once**. It is not stored in readable form and cannot be looked up again — if
  you lose it before handing it over, use **Reset** to issue a new one.
- The new account is `PENDING_INVITE` and can do nothing until the person signs
  in and chooses their own password. Changing it signs them out, as it does
  anywhere else in the product, and they sign back in with what they chose.
