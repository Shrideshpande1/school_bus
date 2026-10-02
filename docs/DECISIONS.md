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

## ADR-011 Express 4, not Express 5
Decision: pin Express to 4.x.
Reason: Express 5 makes `req.query` a getter, which several security middlewares
still assume is writable. Revisit once the ecosystem has caught up. The
sanitizer in `middleware/sanitize.js` already handles both.

## ADR-012 scrypt from node:crypto for password hashing
Decision: `node:crypto` scrypt, not bcrypt or argon2.
Reason: both alternatives are native modules needing a C++ toolchain, which makes
a fresh checkout fail on a Windows machine without build tools. scrypt is
memory-hard, built in, and needs no install step. Cost is `PASSWORD_SCRYPT_COST`
(log2 N), default 16 — about 64 MiB and ~260 ms per hash, measured. The test
suite lowers it to 12; `config/env.js` refuses a weakened value anywhere else.

## ADR-013 Hand-written Mongo operator sanitizer
Decision: `middleware/sanitize.js` strips `$`-prefixed and dotted keys from body,
params and query.
Reason: `express-mongo-sanitize` is unmaintained and breaks on newer Express.
This is one of three independent layers — Zod validators allowlist fields, and
repositories build queries from parsed values — so removing any one still leaves
the system safe.

## ADR-014 Zod for validation on both sides
Decision: one schema vocabulary for backend validators and React Hook Form.
Reason: validation that disagrees between client and server is worse than none.

## ADR-015 Map provider abstraction
Decision: a `MapView` component selects Google Maps when
`VITE_GOOGLE_MAPS_API_KEY` is set and Leaflet/OpenStreetMap otherwise.
Reason: the product must be runnable and demonstrable without a billing account,
and tracking logic belongs to our backend regardless of who draws the tiles.

## ADR-016 Tests run against the Docker MongoDB
Decision: a `school_bus_test` database on the same cluster, not
`mongodb-memory-server`.
Reason: no binary download at install time, and transactions behave exactly as
they will in production because it is the same replica set.

## ADR-017 Public identifiers on externally-addressable resources
Decision: every such resource carries a `publicId` (`BUS-7F3K9Q`, `STU-8M2XT4`,
`TRIP-20261002-0007`). MongoDB ObjectIds never appear in URLs or payloads.
Reason: ObjectIds leak insertion order and invite enumeration. The alphabet
excludes I, L, O, U, 0 and 1 because office staff read these aloud and drivers
write them on paper. This is defence in depth, not authorization — tenant and
relationship checks still run on every request.

## ADR-018 Millisecond issue-time claim on access tokens
Decision: access tokens carry a custom `ims` claim alongside the standard `iat`.
Reason: `iat` is whole seconds, too coarse to compare against
`user.tokensValidFrom`. A token minted in the same second as a password change
would look as though it predated it and sign the user out of the session they
just created.

## ADR-019 Partial index, not sparse, for optional unique fields
Decision: optional unique fields use `partialFilterExpression`, and GeoJSON
points use the shared subdocument in `models/shared/pointSchema.js`.
Reason: a `sparse` unique index skips only *missing* values, not nulls — so a
field defaulting to null makes the second document collide with the first.
Likewise an inline `location.type` default writes `{ type: 'Point' }` with no
coordinates, which a 2dsphere index rejects. Both were caught by tests.

## ADR-020 Trip sequence from an atomic counter
Decision: trip public ids take their daily sequence from an atomic `$inc` on a
`counters` document, claimed *before* the transaction opens.
Reason: deriving it by counting trips is a read-modify-write that two concurrent
creates both win. Retrying inside the transaction does not help either — a
duplicate key aborts the transaction and the session cannot be reused, which is
how seeding eight trips at once failed. A claimed-but-unused number leaves a gap
in the day's sequence; a gap is cosmetic, whereas two trips sharing the
identifier operations staff use to talk about them is not.

## ADR-021 Public ids unique per school, not globally
Decision: `trips.publicId` is unique on `{ schoolId, publicId }`.
Reason: the daily sequence restarts per school, so a school's first trip of the
morning is always 0001 — numbering that interleaved across tenants would be
meaningless to the people reading it. Every lookup is tenant-scoped already.

## ADR-022 Fleet visibility scoped in the service, not the route
Decision: `GET /tracking/fleet` filters to what the caller may see inside
`trackingService`, rather than relying on route permissions.
Reason: `live_location.view` is held by parents as well as staff, because a
parent needs it for their own child's bus. Gating the endpoint on the permission
alone handed every parent the whole fleet. Scoping in the service means no
future route can reintroduce it.

## ADR-023 Browser drivers as part of the test strategy
Decision: three Playwright scripts (`drive`, `drive:crew`, `drive:tracking`) run
against the live application and are part of the verification story.
Reason: three significant bugs passed every unit test and every build — a modal
rendering off-screen, every server error reading "cannot reach the server", and
the fleet leak above. The tracking driver asserts on network and websocket
payloads rather than rendered output, because a screen that displays one bus
while receiving twelve has already leaked.
