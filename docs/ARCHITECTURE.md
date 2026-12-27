# Architecture

## Product
Multi-tenant School Transport Management SaaS.

## Portals
1. System Admin
2. School Admin / Transport Manager
3. Contractor
4. Driver
5. Caretaker
6. Teacher
7. Parent

No student login in the initial product.

## High-level
Browser/mobile/PWA
 -> HTTPS/API
 -> Express middleware
 -> Controller
 -> Service
 -> Repository/Model
 -> MongoDB

Realtime:
Device GPS -> Socket/API -> Redis -> Socket.IO rooms -> authorized clients

Async:
API event -> BullMQ/Redis -> notification/email/report/background job

## Tenant model
All school-scoped records contain schoolId.
Backend derives schoolId from authenticated principal.
Every query/mutation must enforce tenant scope.

## Bus ownership
Bus ownershipType:
- SCHOOL
- CONTRACTOR

contractorId is null for school-owned buses.

## Identity
A bus is a domain entity, not a login account.
A trip has assigned driver/caretaker and one or more registered devices.
Future architecture may support dedicated GPS trackers.

## Trip
Trips are daily operational records. Do not put operational history directly on Bus.
Typical trip types:
- MORNING
- AFTERNOON
- SPECIAL

## Location
Redis holds current bus location.
MongoDB stores sampled historical location.
Use GeoJSON Point + 2dsphere index.
Never write every GPS tick permanently to MongoDB.

## Realtime authorization
Use scoped Socket.IO rooms:
- school:{schoolId}
- bus:{busId}
- trip:{tripId}
- parent:{parentId}

Never broadcast a school-wide bus stream to unauthorized parents.

## Reliability
Mobile events require clientEventId/idempotency handling.
Offline events are stored locally and synchronized when connectivity returns.

## Main services
AuthService
SchoolService
UserService
BusService
RouteService
TripService
TransportAssignmentService
BoardingService
LocationService
IncidentService
NotificationService
AnnouncementService
ComplaintService
SubscriptionService
AuditService
ErrorLogService
DocumentService
ReportService
AssistantService

## The assistant — M23

A question-answering layer over everything above, for the office and the
platform. Three layers, in the order a question meets them:

```
question
   │
   ├─ 1. Resolver   22 question shapes matched on the sentence   0 model calls
   │        ↓ no match
   ├─ 2. Planner    Gemini, given only the tools the asker may use   1 call
   │        ↓ the tool runs under the caller's own ctx
   └─ 3. Composer   a template, or narration if the budget allows   0 or 1
                                   ↓
                     answer + deep links to the owning screens
```

**It adds no data access.** Each of the nineteen tools in
`services/assistant/tools.js` wraps a service that already exists and is called
with `contextFrom(req)`, so the tenant boundary, the relationship scope and
every permission are enforced in `TenantRepository.scope()` exactly where they
are enforced for a screen. No query is written under `services/assistant/`, and
there is no write tool in the catalogue.

**The resolver is the product, not an optimisation.** The free tier it was built
against is counted in a couple of hundred model calls a day for the whole
deployment, which a two-call-per-question design exhausts in an hour. Everything
the resolver recognises costs nothing and works with no key configured at all.

`services/llm/geminiClient.js` is the only file that talks to Google. The key is
optional on the same terms as Google sign-in and web push: absent, the
application boots and the assistant runs in its reduced mode.
