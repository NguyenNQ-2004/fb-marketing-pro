# Phase 02 test report

Date: 2026-11-27 (Asia/Bangkok). Baseline main: `496a4a311e967bd4889dd4d6f3a9db43256b1aea`. Branch: `feature/phase-02-database-foundation`. This report records new executions, not inherited Phase 01 claims.

## Executed locally

| Check | Actual result |
|---|---|
| Bun 1.4.5 frozen install | PASS, no changes on repeat |
| Prisma 7.10.1 validate | PASS |
| Prisma client generation | PASS |
| Database TypeScript check | PASS |
| Fresh dev migration | PASS, both managed migrations applied |
| Fresh test migration | PASS, both managed migrations applied |
| Development DEMO seed | PASS |
| Seed reruns in test | PASS, no duplicate rows / existing counts unchanged |
| Migration status | PASS, schema up to date |
| Prisma-visible schema drift | PASS, no difference detected |
| PostgreSQL integration tests | **33/33 PASS**, 0 failed/skipped |
| Frontend TypeScript | PASS |
| Frontend automated tests | **29/29 PASS**, 6 suites, 0 failed/skipped |
| Frontend explicit DEMO production bundle | PASS, same asset hashes as Phase 01 |
| Production build with VITE_DEMO_MODE=false | Correctly blocked; no real backend authentication |
| Frontend source/docs regression | No changes in apps/web or docs/frontend against accepted main |
| New Phase 02 browser smoke | PASS, four Admin tabs, actual PNG upload persisted after navigation/reload, fonts and public asset loaded; 0 console/page errors |

Host: Windows, Node 24.14.1, Bun 1.4.5. Docker/psql were not installed. A fresh temporary PostgreSQL **17.12** native cluster was started outside the repository, on **127.0.0.1:55432**, with separate fb_post_pro_dev and fb_post_pro_test databases. It reports `PostgreSQL 17.12 on x86_64-windows, compiled by msvc-19.44.35229, 64-bit`. The npm binary distribution label was `@embedded-postgres/windows-x64@17.12.0-beta.19`; only its stable PostgreSQL 17.12 executables were used for temporary local validation. That wrapper is not a project dependency. Product/CI use the stable official postgres:17.12-bookworm image. No owner database or Docker volume was touched. The temporary cluster used local trust authentication strictly for validation; this is not the Compose password configuration or a deployment recommendation.

Database tests DB-01 through DB-28 all actually ran. DB-23 uses two real concurrent PostgreSQL transactions, proves only one subscription mutation wins the application-marker CAS, and proves an aborted transaction leaves the marker/expiry retryable. This validates a database primitive, not a real payment gateway/activation service. DB-25 covers the one implemented user-scoped read helper, not all future API reads. DB-26 verified fresh migration application and 19 application tables. DB-27 found every managed CHECK, partial unique index and explicitly named trigger. Catalog inventory: 76 constraints (including Prisma ledger PK), 69 indexes (including its PK), 30 triggers. See CONSTRAINTS for definitions.

Additional DB-29–33 cover URL/UID normalization uniqueness, mode/confirmation/parent immutability, audit append-only/owner immutability, sticky device revocation, immutable payment quote and duplicate provider reference. Test bodies live in `packages/database/tests/database.test.ts`; runner rejects an unsafe target before migrations or clients execute. Repeated runs retain a small amount of DEMO concurrency history in the dedicated test database; no destructive reset is used.

## Deferred service test specifications

These are **DEFERRED**, not PASS, and are separate from the 33 executed database tests:

| ID | Future phase | Required test |
|---|---|---|
| AUTH-01 | 03 | Valid/invalid password, locked user, safe public DTO and server-derived userId |
| AUTH-02 | 03 | Concurrent challenge consumption: one UPDATE WHERE used_at IS NULL AND expires_at > now wins; replay/expired token rejected |
| AUTH-03 | 03 | Refresh rotation/revocation, device pairing and no cross-user API reads across every endpoint |
| TASK-01 | 04/06 | Lock task/items; pause active work, reject invalid resume and recheck active subscription/quota |
| TASK-02 | 04/06 | Cancel PENDING/WAITING_CONFIRMATION to CANCELLED; PROCESSING to NEEDS_REVIEW; terminal items retained |
| TASK-03 | 04/06 | User confirmation only for due MANUAL_GROUP, reject paused/cancelled/future/terminal overwrites; Meta results use API confirmation |
| TASK-04 | 04/06 | Due schedule checks startsAt/expiresAt; expired subscription marks pending items FAILED/SUBSCRIPTION_EXPIRED without dispatch |
| TASK-05 | 06 | Claim competing workers once, recover crashes, reconcile uncertain external result; FAILED alone never authorizes retry |
| TASK-06 | 04/06 | Per-draft exact pairs, nonempty publishable content, READY media and all media snapshot membership created atomically; reject late membership insertion |
| META-01 | 04/05 | Official OAuth grant and connected account verified on publish; false canPublish never dispatches; encrypted credential key management |
| BILL-01 | 08 | Authenticate webhook signature; verify provider/amount/order/expiry; claim marker and activate subscription in one transaction; duplicate callback grants once |
| BILL-02 | 08 | Concurrent same-plan renewals preserve remaining time and serialize on user/subscription; no unapproved CHANGE_PLAN/proration |
| QUOTA-01 | 04 | Serialize count-and-create per user; only current SCHEDULED tasks consume scheduled quota, immediate tasks excluded |

## Checks not executed / limitations

- Docker Compose startup itself was not runnable locally (Docker unavailable); the actual PostgreSQL tests used native stable binaries. CI is configured to test the official image.
- Backup/restore commands are documented but were not run; the temporary binary bundle lacks pg_dump/pg_restore.
- A fresh Phase 02 Chromium smoke reran four Admin tabs and the customer PNG-upload/navigation/reload persistence path, loaded fonts/public asset and recorded no console/page errors. Phase 01's full 25-check responsive run was not repeated in Phase 02. See `BROWSER_SMOKE.json` for this new run.
- Prisma-visible drift comparison cannot prove full custom SQL function definitions; behavioral tests plus catalog-presence checks cover the implemented rules.
- Inherited frontend build warnings remain: Vite __dirname/native-loader warning and >500 kB minified chunk. No frontend dependency upgrade or redesign was made.
- No real authentication API, Meta call, banking integration, worker, production migration or deployment exists. No claim of complete tenant read isolation or exactly-once external publication is made.
- Remote CI result and PR URL are reported in the handoff after push. No PR is automatically merged. Phase 02 remains pending owner acceptance.
