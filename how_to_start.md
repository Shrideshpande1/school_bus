Your current state
Thing	Status
Node.js 22.19.0	✅ installed (matches .nvmrc)
Docker 29.7.2 + Compose v5.4.0	✅ installed
Docker daemon	❌ not running — this is the only blocker
backend/.env, frontend/.env	✅ already created
backend/node_modules, frontend/node_modules	✅ already installed
So you can skip cp .env.example .env and npm install — they're done. You need Step 1, then the rest.

Step 1 — Start Docker Desktop
It's installed at a non-default location (%LOCALAPPDATA%\Programs\DockerDesktop), so launch it from the Start menu, or in PowerShell:


& "$env:LOCALAPPDATA\Programs\DockerDesktop\Docker Desktop.exe"
Wait ~30–60 seconds for the whale icon in the system tray to stop animating. Verify it's up:


docker info --format '{{.ServerVersion}}'
If that prints a version instead of a npipe error, you're good.

Step 2 — Bring up the infrastructure
From E:\school_bus:


docker compose up -d
This starts three containers defined in docker-compose.yml:

schoolbus-mongo — MongoDB 7 on 127.0.0.1:27017, running as single-node replica set rs0. The replica set is needed because boarding and end-of-trip reconciliation use multi-document transactions. It self-initiates via the healthcheck on first boot.
schoolbus-redis — Redis 7 on 127.0.0.1:6379, holds live GPS state.
schoolbus-mongo-express — DB browser at http://localhost:8081.
Wait for Mongo to be healthy before continuing — the replica set takes a few seconds to initiate, and the seeder will fail if you run it too early:


docker compose ps
Look for healthy next to schoolbus-mongo. First run also pulls the images, so give it a minute or two.

Step 3 — Seed the demo data

npm run seed --prefix backend
Creates XYZ Public School: 8 buses, 4 routes, 120 students, and 60 demo accounts. Safe to re-run — it resets the tenant.

Step 4 — Start the API (terminal 1)

npm run dev --prefix backend
Runs on http://localhost:5000, API at /api/v1. Watch mode, so it restarts on file changes.

Step 5 — Start the frontend (terminal 2)

npm run dev --prefix frontend
Opens at http://localhost:5173.

Step 6 — Log in
Password for every seeded account: Demo-Password-2026

Role	Email
System admin	ops@platform.test
School admin	admin@xyzschool.test
Driver	rahul.patil@xyzschool.test
Caretaker	sneha.jadhav@xyzschool.test
Parent	deshpande@example.test
Full list in CREDENTIALS.md.

Optional — see buses actually moving
In a third terminal, after the API is up:


npm run seed:trip --prefix backend -- --start
npm run simulate --prefix backend -- --speed 4
Then open http://localhost:5173/live. Add -- --deviate to the simulate command to push a bus off its route and watch deviation detection fire after its grace period.

Useful extras

npm run worker --prefix backend        # BullMQ job workers (notifications, etc.)
npm run verify:logins --prefix backend # confirm every role can still sign in
npm test --prefix backend              # needs Docker up — uses school_bus_test DB
docker compose down                    # stop infra, keep data
docker compose down -v                 # stop and WIPE volumes (re-seed after)
Likely snags
failed to connect to the docker API at npipe:// — Docker Desktop isn't running. Back to Step 1. This is your current error.
Seeder errors about transactions / not primary — Mongo's replica set hadn't initiated yet. Wait for healthy in docker compose ps, then re-run the seed.
Port 27017, 6379, 5000, 5173 or 8081 already in use — something else is bound. netstat -ano | findstr :27017 to find the PID.
No Google Maps / Google login — both keys are already set in your .env, so these should work. If a key is invalid, the app still runs: the Google button hides itself and maps fall back to OpenStreetMap tiles.
Want me to run Steps 1–3 for you now?
