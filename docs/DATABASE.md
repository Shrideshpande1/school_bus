# Database Design

## Core collections
users
schools
schoolSubscriptions
subscriptionPlans
payments
contractors
buses
busDevices
drivers
caretakers
teachers
classes
sections
students
parents
transportAssignments
routes
routeStops
trips
tripStudents
liveLocations
locationHistory
boardingEvents
offboardingEvents
routeDeviationEvents
vehicleIncidents
emergencyEvents
notifications
announcements
complaints
complaintComments
vehicleDocuments
driverDocuments
auditLogs
securityLogs
errorLogs

## Key relationships
School -> contractors
School -> buses
Contractor -> buses
Bus -> devices
Bus -> trips
Route -> stops
Trip -> bus + route + driver + caretaker
Student -> school/class/section
Parent -> students
Student -> transportAssignments
TransportAssignment -> bus/route/pickupStop/dropStop

## TransportAssignment
Fields should include:
studentId
schoolId
busId
routeId
pickupStopId
dropStopId
effectiveFrom
effectiveTo
status

Use this instead of permanently storing busId directly on Student.

## Trip
Fields:
schoolId
busId
routeId
driverId
caretakerId
tripType
serviceDate
status
startedAt
endedAt
startLocation
endLocation

## Student event
Boarding/offboarding records should capture:
schoolId
studentId
tripId
busId
stopId
eventType
timestamp
location
recordedBy
deviceId
clientEventId

## Bus
Include:
schoolId
ownershipType
contractorId
publicId
registrationNumber
chassisNumber
capacity
status
assigned/default route references as needed

Chassis number must be unique within the appropriate business scope.

## GeoJSON
location:
{
  type: "Point",
  coordinates: [longitude, latitude]
}

Use 2dsphere indexes where needed.

## Indexing
At minimum evaluate indexes for:
schoolId
schoolId + status
schoolId + serviceDate
schoolId + busId
schoolId + studentId
parent/student relationships
routeId + sequence
GeoJSON location
publicId
registrationNumber
chassisNumber

Do not add indexes blindly; verify query patterns.

## Data lifecycle
Operational history should have explicit retention policies.
Emergency/audit/security records must not be casually deleted.
Avoid storing unnecessary child-sensitive data.
