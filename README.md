# School Bus Management SaaS

A multi-tenant school transport management platform — not a bus-tracking website.
One deployment serves many schools; each school runs its own fleet (owned or
contracted), routes, students, crews and parent community in complete isolation
from every other school.

```
School → Contractor (optional) → Bus → Device → Trip → Route → Stops
School → Classes/Sections → Students → Parents
Student → TransportAssignment → Bus/Route/Stops
Trip → TripStudents → Boarding / Offboarding / Incident events
```

## Portals

| Portal | Who | Core job |
|---|---|---|
| System Admin | Runs the platform | Schools, subscriptions, platform health, logs |
| School Admin | School staff | Fleet, people, routes, live operations, safety |
| Contractor | Transport vendor | Only their own buses and crew |
| Driver | Bus driver | Checklist, start/end trip, navigation, emergency |
| Caretaker | Bus attendant | Student manifest, boarding/offboarding, incidents |
| Teacher | Class teacher | Transport status for their own class |
| Parent | Guardian | Their children, live bus, notifications, history |

No student login.

## Stack

JavaScript everywhere — no TypeScript.

- **Frontend** React 19 · Vite · Tailwind CSS v4 · Redux Toolkit · React Router
- **Backend** Node.js 22 · Express · Mongoose
- **Realtime** Socket.IO over scoped rooms
- **Live state** Redis (current GPS) — MongoDB stores sampled history only
- **Jobs** BullMQ
- **Maps** Google Maps Platform, with a Leaflet/OpenStreetMap fallback when no key is set
- **Auth** Email/password (scrypt) + Google Identity Services, short-lived JWT with a
  rotating refresh cookie

## Getting started

Requires Node.js 22+ and Docker.

```bash
# 1. Infrastructure — MongoDB (replica set) + Redis + mongo-express
docker compose up -d

# 2. Backend
cd backend
cp .env.example .env
npm install
npm run seed      # XYZ Public School: 8 buses, 4 routes, 120 students
npm run dev       # http://localhost:5000

# 3. Frontend (new terminal)
cd frontend
cp .env.example .env
npm install
npm run dev       # http://localhost:5173
```

### See it running

```bash
npm run seed:trip -- --start    # today's morning trip for every bus
npm run simulate -- --speed 4   # drive them along their routes
```

Then open the live fleet at http://localhost:5173/live. Buses move on the map,
stop arrivals appear as they happen, and the counts at the top flag anything not
reporting.

`npm run simulate -- --deviate` sends a bus off its route, to watch deviation
detection wait out its grace period before raising anything.

### Demo accounts

Password for all of them: `Demo-Password-2026`

| Role | Email | Lands on |
|---|---|---|
| System admin | `ops@platform.test` | Cross-tenant |
| School admin | `admin@xyzschool.test` | Fleet, people, routes, live map |
| Transport manager | `transport@xyzschool.test` | Operations without user admin |
| Contractor admin | `admin@abctransport.test` | Their own four buses |
| Driver | `rahul.patil@xyzschool.test` | Crew app — vehicle check, start trip |
| Caretaker | `sneha.jadhav@xyzschool.test` | Crew app — student manifest |
| Teacher | `sharma@xyzschool.test` | Their own classes |
| Parent | `deshpande@example.test` | Three children, on three buses |

All 60 accounts, a suggested walkthrough and what to look for are in
**[CREDENTIALS.md](CREDENTIALS.md)**. `npm run verify:logins` signs in as one per
role and fails if any has drifted.

| Service | URL |
|---|---|
| Frontend | http://localhost:5173 |
| API | http://localhost:5000/api/v1 |
| Health / readiness | http://localhost:5000/health · `/ready` |
| mongo-express | http://localhost:8081 |

Google login and Google Maps are optional. Leave `GOOGLE_CLIENT_ID` and
`VITE_GOOGLE_MAPS_API_KEY` unset and the app runs fully — the Google button hides
itself and maps render on OpenStreetMap tiles.

## Verifying it

```bash
npm run verify              # constants, lint and both test suites
npm run drive               # the core admin screens in a real browser
npm run drive:admin         # trips, people and the platform plane
npm run drive:crew          # the crew flow, including a real offline leg
npm run drive:tracking      # live tracking, and parent data isolation
npm run drive:notifications # fan-out, and per-recipient isolation
npm run drive:onboarding    # creates a real school, administrator and parent
npm run drive:journey       # the audit: empty database to completed trip
npm run drive:theme         # dark mode, checked for contrast on every screen
```

The `drive:*` scripts launch Chromium against the running app. They exist
because several of the worst bugs in this repo's history passed every unit test
and every build: a modal rendering off-screen, every server error reading
"cannot reach the server", and `/tracking/fleet` handing parents the whole
fleet. `drive:tracking` checks isolation by reading network and websocket
payloads rather than the rendered page — a screen that *displays* one bus while
*receiving* twelve has already leaked every child's location.

## Repository layout

```
.
├── CLAUDE.md      coding contract — read this first
├── AGENTS.md      agent operating rules
├── ROADMAP.md     every capability by role, done or pending
├── BUGS.md        the open defect register
├── PROGRESS.md    milestone tracker
├── docs/          architecture, database, RBAC, API, realtime, security, workflows
├── backend/       Express API, Socket.IO, BullMQ workers
├── frontend/      React SPA (admin, crew, parent portals)
└── docker-compose.yml
```

`school-bus-management-ai-context/` is the original, untouched specification pack.
The working copies in `docs/` are the ones kept current as the product evolves.

## Documentation

Start with [CLAUDE.md](CLAUDE.md), then the doc relevant to your task:

| Doc | Covers |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | System shape, tenancy, services |
| [docs/DATABASE.md](docs/DATABASE.md) | Collections, relationships, indexes |
| [docs/RBAC.md](docs/RBAC.md) | Roles and the permission matrix |
| [docs/API.md](docs/API.md) | Conventions and endpoints |
| [docs/UI.md](docs/UI.md) | The design language, and the three places it departs from the reference |
| [docs/REALTIME.md](docs/REALTIME.md) | GPS pipeline, sockets, geofencing |
| [docs/WORKFLOWS.md](docs/WORKFLOWS.md) | Boarding, breakdown, emergency, reconciliation |
| [docs/SECURITY.md](docs/SECURITY.md) | Auth, authorization, privacy, logging |
| [docs/ERROR_LOGGING.md](docs/ERROR_LOGGING.md) | Error, audit and security logs |
| [docs/TESTING.md](docs/TESTING.md) | Test strategy |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Environments, config, monitoring |
| [docs/DECISIONS.md](docs/DECISIONS.md) | Architecture decision records |

## Safety-critical rules

These are not style preferences. They are why the product exists.

- Every school-owned record carries `schoolId`, derived from the authenticated
  principal — **never** from the client.
- A bus is a domain resource, not a login account. Crews and devices change; the
  vehicle identity does not.
- Boarding and offboarding are immutable events, never booleans.
- A trip cannot complete silently while a student is still marked ONBOARD.
- Temporary bus reassignment never overwrites a student's permanent assignment.
- Parents see their own children's bus. Nothing else.
- No secret, token, OTP or sensitive child data ever reaches a log.
