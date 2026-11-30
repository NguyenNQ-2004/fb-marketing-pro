# FB POST PRO

Facebook publishing SaaS built on the accepted React TypeScript Frontend V3 and PostgreSQL 17.12 / Prisma 7.10.1 foundation. Full-stack source includes Express APIs, a PostgreSQL task worker and a Manifest V3 companion. **New implementation is IMPLEMENTED_NOT_TESTED.** No test, lint, typecheck, build, migration or CI has been run for these changes under the owner's manual-test-only instruction.

The approved layout and 13 screens remain the UI baseline. Group tasks support manual posting or an explicitly started extension action that fills content/media and clicks Post in the current Facebook browser session. Browser submission remains NEEDS_REVIEW until the user checks the actual result. META_PAGE_API uses official Meta permissions. Copying, opening a group or clicking Post never fabricates success.

## Workspace

| Path | Purpose |
|---|---|
| apps/web | React/Vite frontend; isolated DEMO or real asynchronous API facade |
| apps/api | Express auth, tenant-owned business APIs, S3/Meta/payment adapters |
| apps/worker | PostgreSQL queue, fenced leases, schedule and recovery |
| apps/extension | MV3 background worker and 385 × 560 popup |
| packages/database | Sole Prisma schema/client, 19 business tables plus serverless rate-limit buckets and additive migrations |
| packages/shared | Canonical DTOs, validation, transitions and progress |
| infrastructure | Dockerfiles, Compose production template and Nginx configs |
| scripts | Explicit initial Admin bootstrap and orphan-media cleanup |

Use Node >=22.12 (containers use Node 24), Bun 1.4.5 and root bun.lock only. Install with `bun install --frozen-lockfile`; generate Prisma Client with `bun run db:generate`. These commands do not apply migrations.

## Local setup

1. Copy .env.example to .env. Supply local DB password, random JWT secret and a separately generated 32-byte base64 encryption key. Keep secrets outside Git. Use API_HOST=127.0.0.1 for host development.
2. Copy apps/web/.env.example to apps/web/.env.local. Set VITE_DEMO_MODE=false and VITE_API_BASE_URL=/api for API mode. Vite proxies /api to port 4000. Explicit true opts into browser DEMO; sample credentials are not real backend logins.
3. When authorized to operate local data, `bun run db:up` starts only loopback-bound dev/test databases; `bun run db:migrate:deploy` applies migrations to guarded local dev DB. Seed requires ALLOW_DEMO_SEED=true and never belongs in production.
4. Start separately: `bun run dev:api`, `bun run dev:worker`, `bun run dev:web`. On Windows set WORKER_HEARTBEAT_FILE to a file in an existing writable temporary directory.
5. Alternatively configure MinIO image/credentials and a private bucket, then `bun run dev` starts the local app Compose profile. Docker build commands are declared for later use; no images were built in this delivery. Apply migrations from the host through the guarded local URL before using containers.
6. Register a user. No paid trial is invented. Use the explicit initial Admin bootstrap in the deployment guide, create plans through Admin and activate subscriptions by an approved grant or verified/allowed payment confirmation.

Capture email mode records bounded in-process messages for an injected development harness. It does not send email or expose tokens through an API/log. Production requires HTTPS and Secure cookies. Explicit EMAIL_PROVIDER=unconfigured permits registration/login while verification and password recovery return CONFIGURATION_REQUIRED; it never marks addresses verified. Enable authenticated delivery later with TLS SMTP on Node or Resend HTTPS on Edge.

Build/test/typecheck scripts are declared for later use. **Do not execute verification without a separate owner request.** CI is workflow_dispatch only; branch protection is unchanged.

## Documentation

- [Implementation status](IMPLEMENTATION_STATUS.md), [roadmap](ROADMAP.md), [open decisions](OPEN_QUESTIONS.md).
- [API contract](docs/backend/API_CONTRACT.md), [security](docs/backend/SECURITY.md), [verification status](docs/backend/TEST_REPORT.md).
- [Deployment, configuration, backup and rollback](docs/DEPLOYMENT.md), [extension installation](docs/EXTENSION.md).
- [Deploy Vercel + Supabase without Render (current owner choice)](docs/DEPLOY_VERCEL_SUPABASE.md).
- [Previous Vercel + Render + Supabase deployment option](docs/DEPLOY_VERCEL_RENDER_SUPABASE.md).
- [Frontend contract](docs/frontend/DATA_CONTRACT.md), [API mapping](docs/frontend/API_MAPPING.md), [task state machine](docs/frontend/TASK_STATE_MACHINE.md).
- [Database dictionary](docs/database/DATA_DICTIONARY.md), [constraints](docs/database/CONSTRAINTS.md), [historical test report](docs/database/TEST_REPORT.md).
- [Frontend provenance](docs/FRONTEND_IMPORT.md): NguyenNQ-2004/GIAODIENTOOLFB c8f508a6be903d717dbd3506f9a7df99168c13db.

No production infrastructure has been provisioned or deployed. External integrations require owner configuration and acceptance.
The owner-approved hosted launch uses `FREE_ACCESS=true`: active users can use publishing workflows without a paid subscription. The server advertises this mode to the frontend; billing navigation/paywall warnings are hidden and new payment orders are disabled. Free operational limits are 30 Facebook accounts, 2,000 groups and 200 scheduled tasks per user. Authentication, ownership and provider permissions still apply. Set `FREE_ACCESS=false` to restore paid subscription enforcement; this does not create, alter or delete payment/subscription records.
