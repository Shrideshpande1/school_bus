# Critical Business Workflows

> **"Caretaker" below means whoever owns the manifest on that vehicle.** On a
> bus declared `DRIVER_ONLY` — a minivan or small bus with no second crew
> member — that is the driver, and every step reads the same with the driver in
> the caretaker's place. Nothing else about the flow changes: the same events,
> the same validation, the same reconciliation. See *When the driver may mark
> attendance* in `docs/RBAC.md`.

## 0. Getting a day on the road

The order the pieces have to meet in. Everything below assumes a crewed trip
exists; this is how one comes to exist, and what refuses when it cannot.

0. **The campus on the map.** Settings → Campus address, with a pin. Every
   run leaves from it and ends on it, and until it exists no distance between
   a child's home and their stop can be worked out. It is the first line of
   the readiness panel.
1. **A bus.** Fleet number, registration, capacity, and a `crewMode` —
   `DRIVER_AND_CARETAKER`, or `DRIVER_ONLY` for a vehicle one person runs
   alone.
2. **A route with stops**, set as the bus's usual route, ending at the school
   — *Add the school stop* on the route copies the campus in as the one school
   stop a route may have.
3. **A driver on the bus**, and on a `DRIVER_AND_CARETAKER` vehicle **a
   caretaker** too. Both are people with sign-ins: a Driver or Caretaker
   record, linked to a user by `staffId`.
4. **Children assigned** to the bus, with pickup and drop stops. A child with
   a home address gets the nearest stops suggested with the distance to each;
   a child created with none takes their first linked parent's.
5. **Trips for the day.** Created by the office, or provisioned on first read
   by `ensureDayTrips` from the bus's own defaults.
6. **The crew sign in.** `GET /trips/mine` matches a trip by `driverId` or
   `caretakerId` against the signed-in user's `staffId` — so a trip that names
   nobody reaches nobody.
7. **The driver completes the vehicle check**, when the school requires one.
   `SCHEDULED` becomes `TRIP_READY`.
8. **Start trip**, and the rest of this document applies.

Two rules hold that funnel shut, because a trip that cannot be run is worse
than no trip at all — it looks right on the office's board and is invisible on
the crew's phone:

- **A trip is never created without its crew.** `createTrip` refuses, naming
  the person who is missing, and `ensureDayTrips` skips the bus rather than
  provisioning an orphan.
- **A trip already created without crew is repaired, not stranded.** One trip
  exists per bus per day per direction, so a crewless one cannot be replaced.
  `adoptCrewFromFleet` gives it whatever the bus says now, on the next read of
  the day, and `PATCH /trips/:tripId/crew` lets the office set it by hand
  before the trip starts.

`GET /trips/readiness` answers the whole of step 0 to 5 for every vehicle: what
is missing, and which screen fixes it. The Trips page renders it above the
list.

This section is also the in-app manual's first question, at `/manual`, written
for somebody signed in rather than for somebody reading the repository —
`frontend/src/modules/manual/manualContent.js`. The two have to agree: this
file is the source of truth, and the manual's tests check only that its links
still resolve, not that its prose is still true. Change this and read that.

### Where everybody lives

The campus, a child's home and a parent's home are the same kind of fact: an
address somebody can read, and a point the software can measure. Both halves
are edited in one control, because an address with no point is a note nobody
can act on and a point with no address is a dot nobody can find.

- A **child's home** is their own `homeAddress` if they have one, otherwise a
  copy of the first linked parent's, taken when the child is created. A copy,
  not a reference: a child who moves in with a grandparent gets their own
  address, and changing the parent's afterwards does not rewrite it.
- A **pin placed by hand wins** over anything a geocoder says, now and later.
  Without a `GOOGLE_MAPS_SERVER_KEY` nothing is geocoded at all, and the
  product works as before, with addresses as text.
- Students → the far-from-stop panel names children sitting further than
  800 m from the stop they were given, and separately those with no address
  to check against. It is the only place that ever revisits an assignment.

## 1. Morning boarding
1. Caretaker starts assigned trip.
2. Device tracking starts.
3. Student list loads for trip.
4. Caretaker marks student ONBOARD.
5. Server validates student belongs to trip/assignment.
6. Boarding event is created.
7. Parent notification is queued.
8. Audit event recorded.

## 2. Drop-off
1. Bus approaches stop.
2. Stop geofence may trigger arrival indication.
3. Caretaker marks student OFFBOARD.
4. Capture server time + location.
5. Parent receives arrival notification.
6. Audit event recorded.

## 3. Bus breakdown
1. Driver/caretaker reports breakdown.
2. Create incident.
3. Notify school operations.
4. Admin selects replacement bus.
5. Create temporary trip/transfer assignment.
6. Notify affected parents.
7. Preserve original permanent assignment.
8. Track replacement trip.

## 4. Route deviation
1. Detection service flags deviation.
2. Validate GPS accuracy and duration.
3. Create routeDeviationEvent.
4. Caretaker selects reason or admin resolves.
5. Parent receives factual status if configured.
6. Audit resolution.

## 5. Emergency
1. Driver/caretaker taps emergency.
2. Capture bus/trip/user/location/time.
3. Notify authorized school users.
4. Escalate according to school emergency policy.
5. Keep event open until resolved.
6. Record resolution and audit trail.

## 6. End-trip reconciliation
Expected students
vs boarded
vs offboarded
vs absent

If a student remains ONBOARD at trip completion:
- block normal completion or require authorized override
- raise critical safety warning
- create audit event

## 7. Student changes bus
Never overwrite historical transport history.
Close old assignment with effectiveTo.
Create new assignment with effectiveFrom.

## 8. Parent complaint
Parent creates complaint.
Server links complaint to school + relevant child/trip/bus where applicable.
School receives notification.
Status:
OPEN -> ACKNOWLEDGED -> INVESTIGATING -> RESOLVED -> CLOSED

## 9. Announcement
School admin creates announcement.
Select audience.
Publish/schedule.
Create notification jobs.
Store publication and audience metadata.
