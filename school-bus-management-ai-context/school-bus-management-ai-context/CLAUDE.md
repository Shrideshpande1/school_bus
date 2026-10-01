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
- Temporary bus reassignment must not overwrite the student's permanent transport assignment.
- Do not put business logic in controllers.
- Prefer services + repositories/models + validators.
- Do not make destructive schema changes without migration/backward-compatibility planning.
- Do not invent APIs or fields when a model already exists; inspect existing code first.
- Keep UI compact, professional, accessible and mobile-friendly.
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
