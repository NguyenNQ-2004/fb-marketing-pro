# Migration guide

Use Node >=22.12, Bun 1.4.5 and Docker Compose v2. All commands below run at repository root. Copy `.env.example` to ignored `.env`, set a **local-only** password and keep DATABASE_URL and TEST_DATABASE_URL consistent with ports/user/password. Percent-encode special URL password characters. Never use production credentials.

```sh
bun install --frozen-lockfile
bun run db:up
bun run db:validate
bun run db:generate
bun run db:migrate:deploy
bun run db:migrate:status
bun run typecheck:database
bun run db:test
bun run db:drift
```

Compose creates independent persistent named volumes and containers for dev (localhost:5432 by default) and test (localhost:5433). Healthchecks gate startup. `db:down` retains volumes; never add `-v` for routine shutdown. Changing POSTGRES_PASSWORD only affects newly initialized volumes; do not delete an existing volume to repair credentials. Resolve access explicitly.

`db:test` requires a local `/fb_post_pro_test` URL, rejects production NODE_ENV, URL options and nonlocal hosts, checks that the target differs from dev, applies migrations and then runs actual PostgreSQL tests. The runner sets DATABASE_URL to the validated test URL only in the child process. No reset, TRUNCATE, DROP SCHEMA or delete-all operation is used. Most tests roll back; a payment concurrency case deliberately retains a DEMO history record in the isolated test database. Fresh-database migration coverage is obtained on initial local runs and every CI run, not by claiming every repeat run is clean.

Seed requires explicit `ALLOW_DEMO_SEED=true` and an exact local dev/test name; it also checks current_database(). It uses one transaction and advisory lock, deterministic UUIDs and upserts with empty updates. It preserves existing values and does not delete data. It creates random, unknown, salted scrypt passwords and random hashed device tokens; there is no default password or real token. Name/code conflicts with owner data fail rather than overwrite. Media is metadata-only PENDING, Pages cannot publish. To seed in PowerShell:

```powershell
$env:ALLOW_DEMO_SEED = 'true'
bun run db:seed
Remove-Item Env:ALLOW_DEMO_SEED
```

To create a later migration on a disposable/local development database, change schema.prisma and run `bun run db:migrate:dev -- --name descriptive_name` (or `bun run db:migrate:dev --name descriptive_name` when forwarding directly). Prisma may need a temporary shadow database/CREATEDB permission. Review generated SQL before applying. If adding CHECKs, partial indexes or triggers, add explicit managed SQL and update CONSTRAINTS/DB-27 tests. Never use db push instead of migrations, edit already-applied SQL, accept an unexpected Prisma reset prompt or reset owner data. Stop if Prisma asks to reset a non-disposable database.

There are two initial migrations: schema tables/enums/FKs/indexes, then custom integrity SQL. `db:drift` compares Prisma-visible structure; it cannot verify full trigger/check/function definitions. DB-27 verifies custom object presence and integration tests verify behavior. For a suspected drift, record migrate status, inspect pg catalogs/read-only diffs, back up first, then propose a reviewed forward repair. Do not silently baseline drift with migrate resolve. Migration failures remain visible; inspect the actual failing SQL before any deliberate repair.

Root migration/studio scripts intentionally accept only local fb_post_pro_dev in this phase. No production migration workflow is provided. The fallback URL in prisma.config.ts exists only for offline validate/generate; root migration scripts require explicit guarded DATABASE_URL.
