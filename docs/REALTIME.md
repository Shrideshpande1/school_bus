# Realtime GPS and Device Architecture

## Flow
Driver/Caretaker device
 -> GPS
 -> tracking API/socket
 -> validate active assignment
 -> Redis current location
 -> Socket.IO authorized rooms
 -> Parent/School Admin UI

## Location payload
Typical:
busId
tripId
lat
lng
speed
heading
accuracy
timestamp
deviceId

Do not trust client timestamps blindly; record server receipt time too.

## Redis
Current state key example:
bus:{busId}:location

Also track:
lastSeenAt
lastLocationAt
tripId
deviceId
status

## Historical GPS
Persist sampled points, not every tick.
Retention must be configurable.

## GPS quality
Use accuracy and stale timestamps.
Do not declare a bus stopped merely because one GPS update is missing.

## Route deviation
Use route corridor/geofence + duration/grace period + GPS accuracy.
Possible reasons:
TRAFFIC
ROAD_CLOSED
ACCIDENT
POLICE_DIVERSION
WEATHER
VEHICLE_BREAKDOWN
STUDENT_EMERGENCY
MEDICAL_EMERGENCY
OTHER

Automatic detection should create an event/flag; caretaker or authorized admin can confirm/override with reason.

## Socket security
- Authenticate socket connection.
- Authorize room joins server-side.
- Never accept arbitrary room IDs from the client.
- Remove/revoke device sessions.
- Disconnect revoked/expired sessions.

## Offline
Mobile app/PWA stores pending events locally.
Each event has clientEventId.
Server processes idempotently.
Return sync result per event.
