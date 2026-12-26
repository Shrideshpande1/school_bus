# Critical Business Workflows

> **"Caretaker" below means whoever owns the manifest on that vehicle.** On a
> bus declared `DRIVER_ONLY` — a minivan or small bus with no second crew
> member — that is the driver, and every step reads the same with the driver in
> the caretaker's place. Nothing else about the flow changes: the same events,
> the same validation, the same reconciliation. See *When the driver may mark
> attendance* in `docs/RBAC.md`.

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
