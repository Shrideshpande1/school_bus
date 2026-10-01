# Testing Strategy

## Unit tests
Focus on business rules:
- tenant isolation
- RBAC
- assignment validity
- boarding/offboarding
- capacity
- trip state transitions
- route deviation
- temporary reassignment
- subscription state
- notification selection
- idempotency

## Integration tests
- Auth
- School isolation
- API validation
- MongoDB operations
- Redis/realtime flows
- notification jobs
- payment webhooks

## E2E
Critical paths:
1. School setup
2. Parent login
3. Student assignment
4. Trip start
5. Boarding
6. Live location
7. Offboarding
8. Parent notification
9. Breakdown/replacement
10. Emergency
11. Complaint
12. Subscription

## Security tests
- Cross-tenant access attempts
- IDOR/resource enumeration
- Role escalation
- Token/session misuse
- Rate limiting
- Injection
- Upload validation
- Sensitive logging

## Regression
Every production bug should gain a regression test where practical.
