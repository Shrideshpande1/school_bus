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
SECURITY
LOGGING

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
