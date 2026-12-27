# Realtime GPS and Device Architecture

## Pipeline

```
Crew device (GPS)
  -> POST /tracking/device        once per trip: bind this phone to the trip's bus
  -> POST /tracking/ping          authenticated, validated, rate-limited per device
  -> authorizeFix                 registered device + active trip + crew on that trip
  -> Redis   bus:{busId}:location current position, TTL'd
  -> Socket.IO authorized rooms   school / bus / trip
  -> derived work (not awaited)   history sample, geofences, deviation
```

The publisher is `frontend/src/hooks/useTrackingPublisher.js`, which posts a fix
every `GPS_PING_INTERVAL_SECONDS` for as long as the trip is on the road, and
holds a screen wake lock so the browser does not suspend `watchPosition` when
the phone is pocketed.

Enrolment is the step that has to come first, and it is the reason tracking
never worked in the real app: `authorizeFix` refuses a device the school has not
registered, and registering one needs `device.register`, which is an
administrator's permission. `POST /tracking/device` is the crew-sized version —
gated on `tracking.publish`, which the crew already hold, and narrowed so that
the bus is read off the trip rather than taken from the request and the caller
must be that trip's recorded driver or caretaker. A revoked device cannot
re-enrol itself; that still takes an administrator, because revocation is how a
school stops a lost phone reporting.

Ingest is HTTP, not a socket message. A position report needs an authenticated
principal, a validated body and a per-device rate limit, and HTTP provides all
three. Sockets carry data outward only — nothing in `sockets/` changes state,
because a websocket message has no idempotency key, no audit trail and no retry
semantics.

Only the Redis write is on the critical path. History sampling, geofences and
deviation detection run after the response and swallow their own errors: a bus
reporting its position must not get a 500 because a geofence query was slow.

## Why Redis for live, MongoDB for history (ADR-006)

Eight buses reporting every five seconds is about 1,400 writes an hour. A
hundred schools with eight buses each is 140,000. Writing every tick to MongoDB
would spend the primary's write capacity on data that is obsolete five seconds
later and that nobody will ever query.

Live state is genuinely disposable — if Redis is lost, every bus reports again
within seconds. A boarding event is not, which is why that goes straight to
MongoDB in a transaction.

**Sampling is decided in Redis**, with `SET NX EX`, not by reading the last
stored timestamp and comparing. Two ticks arriving together would both pass a
read-then-compare check and both write; `NX` lets exactly one win.

`locationHistory` has a TTL index, so retention is enforced by the database
rather than by a cleanup job someone has to remember to run. Changing
`LOCATION_HISTORY_RETENTION_DAYS` requires rebuilding that index.

## GPS health

A single missing update does not mean the bus has stopped. The thresholds
escalate rather than flipping to an alarm, because a bus passing under a bridge
and a bus whose device has died look identical for the first thirty seconds.

| State | Trigger |
|---|---|
| `OK` | Recent fix, accuracy within `GPS_ACCURACY_THRESHOLD_METERS` |
| `POOR_ACCURACY` | Recent, but the fix is too wide to act on |
| `STALE_WARNING` | No fix for `GPS_STALE_WARNING_SECONDS` (30s) |
| `STALE_ALERT` | `GPS_STALE_ALERT_SECONDS` (2 min) |
| `STALE_CRITICAL` | `GPS_STALE_CRITICAL_SECONDS` (5 min) |
| `OFFLINE` | No position in Redis at all |

The frontend re-ages positions locally on a timer. A bus that stops reporting
sends nothing, so without that the map would show it as "live" indefinitely
after its device died — which is the single thing this product most needs to
avoid showing confidently.

## Route deviation: three gates

A naive check — "is the bus more than N metres from the line" — fires every time
a road bends, every time GPS bounces off a building, and every time a bus pulls
over. An alert that fires constantly is worse than no alert, because the one
that matters arrives looking like the hundred that did not.

A deviation must clear all three before anyone is told:

1. **Accuracy.** A fix accurate to ±300 m can place a bus on the next street
   while it sits exactly where it should be.
2. **Distance.** Outside the corridor by more than the fix's own uncertainty —
   `corridorMeters + accuracy`, not `corridorMeters`.
3. **Duration.** Continuously outside for `ROUTE_DEVIATION_GRACE_SECONDS`
   (3 min). A bus pulling around a parked lorry is outside for seconds.

Returning to the corridor clears the timer, so a later wobble starts fresh. A
continuing deviation produces **one** event for someone to resolve, not one per
fix.

The corridor is the route's drawn `path` where one exists. Without it, the
stop-to-stop line is used and the corridor is **doubled**, because a straight
line between two stops on a curved road is not the road.

### Reasons

`TRAFFIC · ROAD_CLOSED · ACCIDENT · POLICE_DIVERSION · WEATHER ·
VEHICLE_BREAKDOWN · STUDENT_EMERGENCY · MEDICAL_EMERGENCY · WRONG_ROUTE · OTHER`

Detection raises a flag; a person decides what it means. `reason` is nullable
and set afterwards — a diversion, a breakdown and a wrong turn all look
identical from a GPS trace. An event never given a reason still says something
useful: the bus went off route and nobody explained why.

## Stop geofences

Two radii per stop. `BUS_AT_STOP` uses the stop's own
`geofenceRadiusMeters` (50–150 m suits most); `STOP_APPROACHING` uses three
times that, because a parent wants a few minutes' warning to walk their child
to the stop and "the bus is here" arrives too late to be useful.

State per stop is held in Redis, so each transition is emitted **once** — a bus
idling at a stop does not produce an arrival event every five seconds.

Geofences are assistive. They never record attendance: GPS says where the bus
is, not which child got on. Boarding always requires a human tap.

## Socket authorization

**A client never names a room.** It asks to watch a bus or a trip, and the
server decides which rooms that entitles it to. Accepting a room name would let
a parent type `school:<any id>` and receive every bus in another school.

| Room | Who joins |
|---|---|
| `school:{schoolId}` | School staff, on connection |
| `bus:{busId}` | On an authorized `watch:bus` |
| `trip:{tripId}` | On an authorized `watch:trip` |
| `parent:{userId}` | Every principal, for messages addressed to them |

The handshake is authenticated from `auth.token`, never a query parameter —
query strings end up in proxy logs, and this token can see children's locations.
A refused join is recorded as `UNAUTHORIZED_ROOM_JOIN`; one is usually a stale
tab, a pattern is someone enumerating ids.

### Parents

A guardian may watch the bus their child is travelling on **today**, and only
while that trip is running. Not the fleet, not yesterday's bus. This is a
relationship check against the trip manifest, not a role check.

`GET /tracking/fleet` is scoped the same way **inside the service**, not at the
route. `live_location.view` is held by parents as well as staff — they need it
for their own child's bus — so gating the endpoint on the permission alone
handed every parent the whole fleet. That bug shipped to a browser before a
test caught it; it is now pinned by both unit tests and a browser check that
reads the network payloads rather than the rendered page.

## Offline

The crew app writes attendance to IndexedDB first and sends second, with a
device-generated `clientEventId`. See `docs/WORKFLOWS.md` and
`backend/src/services/attendanceService.js`.

Every queued row names the user who made it. The store is one per browser
origin and a crew phone is handed from a driver to a caretaker, so the owner is
what keeps one person's unsent taps from being sent under the next person's
token — the server records the actor on a boarding, and that record is
permanent. The same scoping keeps a rejection in the banner of the person who
caused it. Signing out tries one last flush while the token is still valid;
anything that does not get through stays queued for its owner.

## Verifying it

```bash
npm run seed:trip            # a fresh trip for the demo school
# start it from the crew app, then:
npm run simulate -- --speed 4           # drive the route
npm run simulate -- --deviate           # take a wrong turn
```

The simulator talks to the HTTP API exactly as a crew device does — signing in,
posting to `/tracking/ping` with a registered device id. One that wrote to Redis
directly would prove the map works and nothing about whether ingest,
authorisation or the socket fan-out do.

`frontend: npm run drive:tracking` opens the admin map and a parent's view side
by side and asserts the marker moves and the parent receives exactly one bus.
