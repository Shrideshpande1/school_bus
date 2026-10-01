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
