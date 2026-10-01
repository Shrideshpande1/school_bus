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
