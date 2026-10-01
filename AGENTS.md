# Agent Operating Rules

## Work style
- Inspect the repository before editing.
- Make the smallest coherent change.
- Reuse existing components/services/utilities.
- Do not rewrite unrelated files.
- Keep JavaScript, not TypeScript.
- Prefer clear names over clever abstractions.
- Do not add dependencies unless necessary.
- If a dependency is needed, explain why in the task summary.

## Token-efficient context
For a task, read only:
- CLAUDE.md
- the directly relevant domain doc
- affected source files
- related tests

Do not load the complete docs directory unless architecture-wide work is requested.

## Implementation order
1. Model/schema
2. Validation
3. Service/business rules
4. Controller/API
5. Authorization
6. Tests
7. UI
8. Realtime/notifications
9. Documentation

## Completion checklist
- Build/lint passes
- Relevant tests pass
- No secrets committed
- No sensitive logs
- Tenant boundary verified
- Authorization verified
- Error path handled
- Mobile/offline retry considered where applicable
