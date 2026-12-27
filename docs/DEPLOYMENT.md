# Deployment

## Recommended components
Frontend static hosting/CDN
Backend Node service
MongoDB managed cluster
Redis managed instance
Object storage
Nginx/reverse proxy where applicable
HTTPS certificates
Monitoring/logging
CI/CD

## Environments
development
staging
production

Never use production secrets/data in development.

## Environment variables
Keep a documented .env.example with placeholders only.
Typical groups:
APP
DATABASE
REDIS
AUTH
GOOGLE
MAPS
NOTIFICATIONS
EMAIL
PAYMENTS
STORAGE
ASSISTANT
SECURITY
LOGGING

**ASSISTANT (M23) is optional, and its budget is not a guess to leave at the
default.** With no `GEMINI_API_KEY` the application boots and the assistant
answers from its deterministic resolver, so a deployment without one loses
phrasing latitude rather than a feature.

`ASSISTANT_DAILY_MODEL_CALLS` must be set from the project's real ceiling in
AI Studio. Google does not publish a fixed free-tier table and sets it per
project; readings for the flash models range from a couple of hundred calls a
day down to far less. The number exists so that running out is a planned fall
back to the resolver instead of a 429 from Google in front of a user — set it
too high and that protection does nothing, because Google refuses before our
own counter does.

**MAPS carries two different keys, and they must not be the same one.**
`VITE_GOOGLE_MAPS_API_KEY` is the browser key and is restricted by HTTP
referrer; `GOOGLE_MAPS_SERVER_KEY` is used only by the backend geocoder and
must be restricted by IP instead, because a server has no referrer and a key
that accepts any is a key anybody can spend. Both are optional: with neither
set the product falls back to OpenStreetMap tiles and stores addresses as
text with no coordinates, which costs the nearest-stop suggestions and the
far-from-stop check but blocks nothing.

## CI
- install
- lint
- test
- build
- security/dependency checks
- deploy staging
- production approval
- deploy

## Health
Provide:
GET /health
GET /ready

Health must not expose secrets.

Readiness should verify required dependencies as appropriate.

## Monitoring
Track:
API latency
5xx
4xx spikes
DB latency
Redis connectivity
queue failures
socket connections
GPS stale devices
notification failures
payment webhook failures
CPU/memory
uptime

## Rollback
Every deployment must have a rollback path.
Database migrations must be backward-compatible where possible.
