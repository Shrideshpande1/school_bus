# Architecture Decisions

## ADR-001 JavaScript only
Decision: React/Node/Mongoose codebase uses JavaScript, not TypeScript.
Reason: project requirement.

## ADR-002 Multi-tenant by schoolId
Decision: school is the primary tenant.
Reason: SaaS requires strict school data isolation.

## ADR-003 Bus is not a user
Decision: bus is a domain resource; driver/caretaker/device create tracking session.
Reason: personnel and devices can change without changing the vehicle identity.

## ADR-004 Trip is first-class
Decision: operational transport occurs through Trip records.
Reason: supports morning/afternoon history, incidents, attendance and analytics.

## ADR-005 Assignment history
Decision: use TransportAssignment instead of only student.busId.
Reason: students can temporarily/permanently change buses/routes.

## ADR-006 Redis for current GPS
Decision: current location in Redis, sampled history in MongoDB.
Reason: high-frequency writes should not overload primary database.

## ADR-007 Event-based boarding
Decision: boarding/offboarding are immutable operational events plus derived state.
Reason: safety, auditability and history.

## ADR-008 Temporary replacement bus
Decision: create temporary transfer/trip records.
Reason: do not destroy permanent transport assignment.

## ADR-009 Server-side authorization
Decision: UI visibility never counts as security.
Reason: all tenant/resource access must be enforced by backend.

## ADR-010 Centralized error/audit/security logs
Decision: platform observability is part of the product.
Reason: SaaS support and child-safety operations require traceability.
