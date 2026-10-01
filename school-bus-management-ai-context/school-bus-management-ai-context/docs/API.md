# API Conventions

Base:
 /api/v1

## Response shape
Success:
{
  success: true,
  data: ...,
  meta: ...
}

Error:
{
  success: false,
  error: {
    code,
    message,
    correlationId,
    details
  }
}

Never expose stack traces to normal clients.

## Suggested route groups
/auth
/schools
/users
/contractors
/buses
/devices
/drivers
/caretakers
/teachers
/classes
/students
/parents
/transport-assignments
/routes
/stops
/trips
/tracking
/incidents
/emergencies
/notifications
/announcements
/complaints
/documents
/reports
/subscriptions
/payments
/audit-logs
/error-logs

## Middleware order
Request ID
-> security headers
-> rate limit
-> authentication
-> tenant resolution
-> authorization
-> validation
-> controller
-> centralized error handler

## API rules
- Validate body, params and query.
- Pagination is mandatory for large collections.
- Use allowlists for sortable/filterable fields.
- Never allow client-provided Mongo operators.
- Never return secrets/tokens.
- Use consistent HTTP status codes.
- Use idempotency keys for mobile event writes.
- Webhooks must be authenticated/verified.
