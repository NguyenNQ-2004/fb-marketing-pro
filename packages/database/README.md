# @fb-marketing-pro/database

Server-only PostgreSQL 17.12 / Prisma 7.10.1 foundation. This package owns the only Prisma schema, migrations, client lifecycle and local DEMO seed. No API, auth service, worker or gateway is implemented.

From repository root:

```sh
bun install --frozen-lockfile
# Copy .env.example to .env, choose a local password and update both URLs.
bun run db:up
bun run db:validate
bun run db:generate
bun run db:migrate:deploy
# Explicitly set ALLOW_DEMO_SEED=true in your local shell or .env first.
bun run db:seed
bun run db:test
bun run typecheck:database
bun run db:drift
```

`db:down` stops/removes local containers and network, **retains named volumes**. There is no reset script. `db:migrate:dev -- --name description` is for creating reviewed local changes; `db:migrate:deploy` only applies checked-in SQL. All root migration/studio scripts refuse non-local/non-dev targets during this phase. Test scripts require the separate `TEST_DATABASE_URL` and never fall back to `DATABASE_URL`.

Generate the client after a fresh install; generated source is ignored. Future backend code imports `getDatabase()` and reuses its process singleton; call `disconnectDatabase()` at shutdown. Use explicit DTO projections: Prisma User and account records contain secret fields and must not be serialized directly. Browser export throws; frontend has no dependency or import of this package. The internal client factory is used by tests/seed and those callers disconnect in finally blocks. Each pool is bounded to five connections.

See [database architecture](../../docs/database/DATABASE.md), [audit](../../docs/database/CONTRACT_AUDIT.md), [migration guide](../../docs/database/MIGRATION_GUIDE.md) and [actual results](../../docs/database/TEST_REPORT.md).
