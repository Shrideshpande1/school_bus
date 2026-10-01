# Coding Standards

## JavaScript
- Use modern JavaScript.
- No TypeScript.
- Prefer const/let; no var.
- Small focused functions.
- Avoid deeply nested logic.
- Use async/await.
- Centralize constants.
- Avoid magic strings for states/events.

## React
- Functional components.
- Hooks.
- Reusable UI components.
- Keep business logic out of presentational components.
- Handle loading/error/empty states.
- Avoid unnecessary global state.
- Use Redux only for shared application state.

## Backend
Controllers are thin.
Services contain business rules.
Models define persistence.
Validators define input contracts.
Middleware handles cross-cutting concerns.

## Errors
Use typed/application error codes, e.g.:
AUTH_REQUIRED
FORBIDDEN
TENANT_MISMATCH
VALIDATION_ERROR
TRIP_NOT_ACTIVE
STUDENT_NOT_ASSIGNED
DUPLICATE_EVENT

## UI
Tailwind.
Mobile-first.
Accessible labels/focus states.
Clear status colors.
Avoid excessive animations.
Critical safety actions must be obvious.
Do not put dangerous actions next to common actions without confirmation.

## Naming
Use descriptive names.
Prefer:
startTrip()
markStudentBoarded()
resolveIncident()
over:
doTrip()
updateStatus()

## Documentation
Update the smallest relevant MD file when architecture/business rules change.
