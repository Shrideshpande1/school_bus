# RBAC / Permissions

## Roles
SYSTEM_ADMIN
SCHOOL_ADMIN
TRANSPORT_MANAGER
CONTRACTOR_ADMIN
DRIVER
CARETAKER
TEACHER
PARENT

## Permission examples
school.view/update
user.view/create/update/deactivate
contractor.view/create/update
bus.view/create/update/assign
route.view/create/update
stop.view/create/update
student.view/create/update
parent.view/update
driver.view/create/update
caretaker.view/create/update
trip.view/create/start/end
student.board
student.offboard
live_location.view
route_deviation.view/create/resolve
incident.view/create/update/resolve
emergency.create/view/resolve
announcement.create/update/publish
complaint.create/view/manage
reports.view/export
documents.view/manage
subscription.view/manage
audit.view
error_logs.view
system_settings.manage

## Rules
- Authorization is enforced server-side.
- Permissions are checked after authentication and tenant resolution.
- Parent access is relationship-based, not merely role-based.
- Contractor access is contractor-scoped.
- Driver/caretaker access is active-trip/assignment-scoped.
- System Admin access must still be audited.
- Never rely on hidden UI buttons for security.
