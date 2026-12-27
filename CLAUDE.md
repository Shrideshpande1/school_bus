# School Bus Management SaaS — Coding Instructions

## Goal
Build a production-ready multi-tenant school transport SaaS using JavaScript only.

## Stack
- Frontend: React + Vite + Tailwind CSS + Redux Toolkit + React Router
- Backend: Node.js + Express + Mongoose
- Realtime: Socket.IO
- Cache/realtime state: Redis
- Jobs: BullMQ
- Maps: Google Maps Platform
- Auth: Google Identity Services + secure app authentication
- Notifications: Web Push/FCM + in-app; email/SMS/WhatsApp adapters later
- Payments: provider abstraction; subscription billing
- No TypeScript.

## Read order
1. This file
2. docs/ARCHITECTURE.md
3. docs/RBAC.md for permission-related work
4. docs/DATABASE.md for data/model work
5. docs/API.md for API work
6. docs/REALTIME.md for GPS/Socket work
7. docs/WORKFLOWS.md for transport flows
8. docs/SECURITY.md for auth/security work
9. docs/TESTING.md for tests
10. docs/DEPLOYMENT.md for infrastructure

Only read the files relevant to the current task.

## Non-negotiable rules
- Every school-owned resource is tenant-scoped by schoolId.
- Never trust schoolId from the client; derive it from authenticated context.
- Enforce authorization server-side on every protected resource.
- Never expose secrets, tokens, passwords, OTPs, API keys, or sensitive child data in logs.
- Validate all external input.
- Use centralized error handling.
- Use correlation/request IDs.
- Record important state-changing actions in audit logs.
- Use idempotency for mobile/offline event submission.
- Never store GPS history every second in MongoDB.
- Live GPS state belongs in Redis; historical samples are persisted at controlled intervals.
- Student boarding/offboarding is an event, not a simple boolean.
- A driver records attendance only on a bus whose `crewMode` is `DRIVER_ONLY`,
  and only on their own trip. The decision is read from the trip's frozen
  `crewMode`, never from the bus as it stands today. A driver-only bus cannot
  name a caretaker, and a trip on one cannot be created without a driver.
- A tenant never confirms its own payment. Declaring a transfer and confirming
  one are separate records with separate permissions; only the platform holds
  `payment.confirm`, and only a confirmed payment settles an invoice or starts
  a term.
- Money is integer paise. A rupee figure exists only in `utils/money.js` and in
  a form field.
- An expired subscription restricts writes and never blocks a read, a safety
  action, a trip already running, or the school's own route back to paying us.
- Temporary bus reassignment must not overwrite the student's permanent transport assignment.
- Do not put business logic in controllers.
- Prefer services + repositories/models + validators.
- Do not make destructive schema changes without migration/backward-compatibility planning.
- Do not invent APIs or fields when a model already exists; inspect existing code first.
- Keep UI compact, professional, accessible and mobile-friendly.
- The in-app manual describes the product as it is. If an answer in
  `frontend/src/modules/manual/manualContent.js` no longer matches the screens,
  the manual is the bug; fix it there rather than writing around it. Its links
  are checked against the router by `frontend/tests/manual.test.jsx`, so a
  renamed screen fails the suite.
- Never expose a parent to buses/students outside their authorized relationships.
- Driver/caretaker UI must minimize interaction while the vehicle is moving.
- Emergency and student-safety records must be retained according to configured policy and must not be silently deleted.

## Multi-tenant boundary
System Admin can operate across tenants according to explicit permissions.
School users can access only their school.
Contractors can access only their assigned contractor resources within a school.
Parents can access only their own account and linked children.
Drivers/caretakers can access only their active assignment/trip resources.

## Core domain
School -> Contractor(optional) -> Bus -> Device -> Trip -> Route -> Stops
School -> Classes/Sections -> Students -> Parents
Student -> TransportAssignment -> Bus/Route/Stops
Trip -> TripStudents -> Boarding/Offboarding/Incident events

## Repository layout
```
.
├── CLAUDE.md        this file — the coding contract
├── AGENTS.md        agent operating rules
├── PROGRESS.md      milestone tracker, updated every milestone
├── CREDENTIALS.md   demo accounts — development only
├── docs/            domain documentation (the working copies)
├── backend/         Express API, Socket.IO, BullMQ workers
├── frontend/        React SPA (admin, crew, parent portals)
└── docker-compose.yml
```
`school-bus-management-ai-context/` is the original specification pack. It is a
read-only reference; update `docs/` instead.

### backend/src
| Directory | Contains |
|---|---|
| `config/` | env validation, Mongo, Redis, logger |
| `constants/` | roles, permissions, error codes, statuses, event types |
| `errors/` | `AppError` and typed helpers |
| `middleware/` | cross-cutting request concerns, in chain order |
| `models/` | Mongoose schemas, one file per collection |
| `repositories/` | tenant-scoped data access |
| `services/` | all business rules |
| `controllers/` | thin HTTP adapters |
| `routes/v1/` | routers |
| `validators/` | request schemas |
| `sockets/` | handshake auth, room authorization, tracking handlers |
| `services/assistant/` | the question-answering layer: `resolver` (no model), `tools` (the contract), `planner`, `composer`, `quota` |
| `services/llm/` | the only files that talk to a model provider |
| `services/orgChart/` | the organisation chart: `nodes` (the contract), `branches` (the root), `groups` (the branches that load on demand), `permissions` (which branches a caller gets) |
| `queues/` `jobs/` | BullMQ queues and workers |
| `utils/` | publicId, geo, pagination, redaction, idempotency |
| `seed/` | demo tenant seeder |

### frontend/src
| Directory | Contains |
|---|---|
| `api/` | axios client and per-domain endpoint modules |
| `components/ui/` | the shared component kit |
| `components/map/` | `MapView` provider abstraction |
| `modules/orgchart/` | the organisation canvas: React Flow + dagre, branches opening in place, with a drawer and per-node actions |
| `modules/manual/` | the in-app manual: ten questions, their steps, and a drawn flowchart for each — the first question's chart being the whole setup, eight stages with their clicks, their compulsory rules and their "what if" cases. `manualContent.js` and `journey.js` are content and nothing else; `flowGraph.js` turns either shape into graphs — the setup becomes an overview of eight stage boxes, each opening into that stage's own chart — React Flow and dagre draw them, and `FlowList.jsx` is the same charts as lists, which is what prints |
| `layouts/` | Admin, Crew, Parent, Public shells |
| `modules/` | feature folders |
| `hooks/` `store/` `router/` `utils/` | as named |

## Running the project
```bash
docker compose up -d                     # MongoDB replica set + Redis + mongo-express
cd backend  && cp .env.example .env  && npm install && npm run seed && npm run dev
cd frontend && cp .env.example .env  && npm install && npm run dev
```
Frontend http://localhost:5173 · API http://localhost:5000/api/v1 ·
mongo-express http://localhost:8081

MongoDB runs as a single-node replica set because boarding and reconciliation use
multi-document transactions. Google login and Google Maps are optional: with their
keys unset the app still runs, the Google button hides itself and maps fall back to
OpenStreetMap tiles.

### Commands
| Where | Command | Does |
|---|---|---|
| backend | `npm run dev` | API with watch mode |
| backend | `npm test` | Vitest suite |
| backend | `npm run lint` | ESLint |
| backend | `npm run seed` | Seed the demo tenant and its operational history; additive, safe to re-run. `-- --fresh` drops the database first |
| backend | `npm run seed:story` | The history alone: two finished school days, a morning in progress, the calendar, the safety records and a sale carried end to end |
| backend | `npm run simulate` | Drive seeded buses along their routes |
| backend | `npm run seed:trip` | Today's trips; `-- --start` runs them |
| backend | `npm run verify:logins` | Check every role can still sign in |
| frontend | `npm run dev` | Vite dev server |
| frontend | `npm run build` | Production build |
| frontend | `npm test` | Vitest + Testing Library |
| backend | `npm run check:roadmap` | `ROADMAP.md`'s summary table still adds up to its own rows |
| frontend | `npm run drive:org` | Drive the organisation chart in a real browser |
| frontend | `npm run drive:sale` | Drive the whole sale — request, quote, accept, invoice, pay, confirm — in a real browser |
| frontend | `npm run drive:incident` | Drive a breakdown: the crew report it, the office sends another bus |
| frontend | `npm run drive:manual` | Drive the manual in all three shells, including the deep link from the Trips readiness panel and the printed copy |
| backend | `npm run check:constants` | The two permission lists agree, and every permission belongs to a role |

Tests use the `school_bus_test` database on the same Docker MongoDB, so the stack
must be up before running them.

## Quality
Before completing a task:
1. Check affected APIs and permissions.
2. Add/update validation.
3. Handle loading/error/empty states in UI.
4. Add tests for important business rules.
5. Check tenant isolation.
6. Check logs for sensitive data.
7. Check duplicate/retry behavior for mobile events.
8. Update the relevant docs if architecture changes.
