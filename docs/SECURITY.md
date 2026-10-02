# Security Requirements

## Authentication
- Google Identity Services; verify Google ID tokens server-side.
- Secure password hashing for local auth.
- Short-lived access credentials.
- Rotating/revocable refresh sessions if used.
- Device/session management.
- Logout/revoke support.

## Authorization
- RBAC + tenant scope + resource relationship checks.
- Parent -> own children only.
- Contractor -> own contractor resources only.
- Driver/caretaker -> active assignments only.
- School -> own school only.

## Input
- Validate every body/param/query.
- Allowlist fields.
- Reject unexpected sensitive fields where appropriate.
- Sanitize/avoid operator injection.
- Limit request body size.

## HTTP/API
- HTTPS only in production.
- Helmet/security headers.
- Strict CORS allowlist.
- Rate limits per route/user/IP where appropriate.
- Brute-force protection on authentication.
- CSRF strategy appropriate to chosen auth/session mechanism.
- Secure cookies if cookies are used.

## Secrets
Use environment/secret manager.
Never commit:
passwords
JWT secrets
Google client secrets
Maps keys with unrestricted server permissions
Redis credentials
payment secrets
webhook secrets
SMTP credentials

## Logging
Redact:
password
token
authorization
cookie
otp
apiKey
secret
payment credentials
sensitive child fields

## Child/location privacy
- Minimum necessary data.
- Strict parent relationship checks.
- Limit location retention.
- Do not expose global bus maps to parents.
- Audit sensitive access.

## File uploads
- Validate MIME and extension.
- Size limits.
- Random storage names.
- Malware scanning where appropriate.
- Never execute uploaded files.
- Private storage for sensitive documents.
- Signed temporary URLs if needed.

## Backups
- Automated backups.
- Encryption.
- Restore testing.
- Recovery objectives documented.

## Webhooks
- Verify signature/authentication.
- Idempotently process events.
- Never trust payment status from browser redirect alone.

## Production
Run dependency/security audits and review OWASP risks before launch.

---

# Implementation notes

What the code actually does, as of M1. Behaviour marked **tested** has a test
that fails if it regresses.

## Password storage
scrypt from `node:crypto` (ADR-012). Stored as `scrypt$N$r$p$salt$hash`, so the
cost parameters travel with the hash and can be raised later without
invalidating existing passwords — `needsRehash()` upgrades one transparently on
the next successful sign-in. **Tested.**

Policy: minimum 12 characters, at least 5 distinct characters, and rejection of
common bases with digits or leetspeak bolted on (`password123456`,
`p@ssw0rd1234`). Length resists offline attack; complexity rules mostly produce
`Password1!`. **Tested.**

## Enumeration resistance
An unknown email and a wrong password produce the same status, the same error
code and the same message. An unknown account still pays the cost of a hash
verification (`dummyVerify`), so response timing does not reveal which parents
are registered. **Tested.**

## Account lockout
`LOGIN_MAX_ATTEMPTS` failures within `LOGIN_LOCK_MINUTES` lock the account.
Counted in Redis for speed and mirrored to the user document, so flushing Redis
cannot reset an attacker's budget. **Tested.**

## Refresh rotation and reuse detection
Every refresh mints a new token and retires the old one. A token presented twice
means it was captured — we cannot tell which holder is the thief — so the entire
family is revoked, every device in that chain is signed out, and a CRITICAL
`REFRESH_REUSE_DETECTED` event is written. **Tested.**

Refresh tokens are 256-bit random strings stored as plain SHA-256. Unlike a
password they are already high-entropy, so a slow KDF would buy nothing and make
every refresh cost hundreds of milliseconds.

## Session revocation
`logout-all` and a password change bump `user.tokensValidFrom`, which invalidates
access tokens already in flight rather than waiting for them to expire. Tokens
carry a millisecond-precision `ims` claim for this comparison (ADR-018).
**Tested.**

## Google sign-in
ID tokens are verified server-side with `google-auth-library`. Accounts are
**never created** from a Google sign-in: a parent exists because the school
enrolled their child, and letting anyone with a Google account create a login
would be a hole in a product built around knowing exactly who may see a child's
location. Google is an authentication method for an existing account.

Matching is on Google's stable `sub` claim, not the email address, because people
change their Google address. An unverified Google email is refused.

When `GOOGLE_CLIENT_ID` is unset the feature reports itself unavailable
(`GOOGLE_AUTH_UNAVAILABLE`, 501) rather than failing obscurely. **Tested.**

## Tenant isolation
`resolveTenant` derives `schoolId` from the authenticated principal. A
`schoolId` in the `x-school-id` header, the body, the query string or a route
parameter is ignored; a mismatch raises `TENANT_MISMATCH` and a HIGH security
event. The error message names neither the other school nor its id. **Tested for
all four vectors, and for every role.**

## Redaction
`utils/redact.js` is the only definition of what a safe payload looks like, and
everything written to `errorLogs`, `auditLogs` and `securityLogs` passes through
it.

Matching is deliberately three-way — exact key names, unambiguous substrings, and
suffixes matched against the last *word* of a camelCase or snake_case key. A
blanket substring list would redact `authorized`, and this product stores an
**authorized pickup person** on every student; hiding that would conceal exactly
the record a school needs when investigating who collected a child. Likewise
`monkey` is not a key and `tokenizer` is not a token. **Tested in both
directions: credentials are removed, innocent fields are not.**

Child-sensitive fields (medical notes, home address) are reduced to `[PRESENT]`
rather than removed, so an operator can see a value was supplied without reading
it.

## Error responses
Only a deliberate `AppError` has its message shown to the client. Every other
thrown value becomes `INTERNAL_ERROR` plus a correlation ID — which is what stops
a Mongoose duplicate-key message, quoting the conflicting value, being echoed
back to whoever triggered it. Stack traces are persisted for the platform
operator and returned to a client only in development.

## Administrator-issued passwords

Email and SMS adapters are deferred, so an account created by an administrator
gets a temporary password handed over out of band. Three things keep that from
being a weak point:

- It is **generated by the server**, never typed by the administrator — 14
  characters from an alphabet with the ambiguous glyphs removed, rejection
  sampled so the distribution is uniform. An administrator who chooses the
  password chooses a weak one.
- It is returned **once**, in the creation response, and is never stored in
  readable form or retrievable afterwards. `redact()` covers `temporaryPassword`
  by substring and by suffix, so it cannot reach an audit, security or error log.
  Losing it means issuing a new one, which is the intended cost.
- The account is `PENDING_INVITE` with `mustChangePassword: true` and can do
  **nothing** until the password is replaced. `requirePasswordChange` is mounted
  once in `app.js`, ahead of every router, and exempts only the auth routes an
  account needs to recover: read itself, change the password, refresh, sign out.

`PENDING_INVITE` is accepted by `login`, `authenticate` and `refresh` alike. The
flag is the gate, not the status — two sources of truth for "may this person act
yet" is how one of them goes stale.
