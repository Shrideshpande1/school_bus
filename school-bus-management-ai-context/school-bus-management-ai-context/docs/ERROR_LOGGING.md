# Error, Security and Audit Logging

## Error log fields
errorId
correlationId
timestamp
environment
severity
category
userId
schoolId
role
method
endpoint
statusCode
message
stack
module
controller
service
safeParams
safeQuery
safeBody
ip
userAgent
browser
referrer
durationMs

## Severity
LOW
MEDIUM
HIGH
CRITICAL

## Categories
AUTHENTICATION
AUTHORIZATION
VALIDATION
DATABASE
API
GPS
MAP
NOTIFICATION
PAYMENT
DEVICE
SECURITY
THIRD_PARTY
SYSTEM

## Request lifecycle
Request ID -> request context -> controller/service -> centralized error handler.

Every unexpected 5xx gets correlation ID and structured log.

## Audit log examples
- bus created
- driver assigned
- student assigned
- boarding recorded
- bus reassigned
- announcement published
- complaint resolved
- admin changed permission
- emergency resolved

## Security log examples
- failed login
- suspicious rate limit
- invalid token
- cross-tenant access attempt
- permission denial spike

## Redaction
Never log:
authorization headers
cookies
passwords
OTP
refresh/access tokens
API keys
payment credentials
Google tokens

## Admin UI
Filters:
date
school
severity
category
endpoint
status
user
correlationId

Dashboard:
error count
critical count
5xx rate
top failing endpoints
top affected schools
recent security events
