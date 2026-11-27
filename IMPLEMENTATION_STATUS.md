# FB POST PRO implementation status

## Current owner choice: Vercel + Supabase, without Render — 2026-11-27

IMPLEMENTED_NOT_TESTED. Added fb-api and authenticated fb-worker Supabase Edge entrypoints/import map/config, reusing the API contracts/auth/session/tenant checks and shared bounded worker cycle. Vercel /api rewrite now targets the public Supabase project URL supplied by the owner; frontend design/flows remain unchanged. Native node-argon2 replaced with Argon2id WASM using the same PHC format/cost. Added private Supabase Storage adapter and Resend HTTPS email adapter; production still fails closed without real email/HTTPS/keys. Node/local runtime remains available.

Added migration 006 for a server-only PostgreSQL rate-limit table with checks/RLS/restricted public roles; 19 business tables unchanged, 20 total application tables now. Existing DB-26 inventory updated, not run. Migration 006 has NOT been applied locally or remotely. Edge API uses shared database rate-limit stores, not process-local counters. Edge trusts no caller XFF chain; clients sharing the same edge peer may share a conservative auth bucket. Edge uploads capped at 16 MiB/file. Cron operator script verifies target/reference/TLS, stores authentication secrets in Vault and upserts one named minute job. One item per cycle, expiring leases/ambiguous publication stay NEEDS_REVIEW, no automatic repost.

Added private configuration/key generator, whitelist secrets-file preparer and docs/DEPLOY_VERCEL_SUPABASE.md. Dependencies installed and Prisma Client generated as coding prerequisites only. No local tests, typechecks, builds, browser QA, CI, cloud migrations, secrets uploads or Edge deployments executed for this change. Deno/npm/WASM compatibility, proxy cookies, private storage, real provider effects and Cron concurrency still require explicit acceptance verification. Supabase project URL is known; Vercel canonical origin, mail credentials and authenticated cloud tooling remain CONFIGURATION_REQUIRED. PR #3 stays the aggregate implementation PR; no merge or production-readiness claim.

## Render deployment failure follow-up — 2026-11-27

Second owner-supplied Render log narrowed the remaining API compiler failure to checkout(order): aligned DevelopmentPaymentProvider.checkout's argument with the PaymentProvider contract, preserving CONFIGURATION_REQUIRED behavior in production. Added a shared Docker base with OpenSSL and CA certificates for both Prisma generation and server runtime. IMPLEMENTED_NOT_TESTED; no local build/typecheck/tests or cloud deployment run by the agent.

Owner supplied a failed Render build for 052fbe2. Corrected API TypeScript target to ES2023 for Array.findLast, removed the disconnect route's use of an account variable before declaration while retaining owner-scoped lookup inside the user-locked transaction, and replaced the OAuth lookup's nonexistent Prisma compound selector with a user-scoped findFirst (the managed database uniqueness constraint remains unchanged). IMPLEMENTED_NOT_TESTED: no local build, typecheck, tests or deployment was executed for these corrections. The screenshot contains only the tail of the build errors; additional failures may require the complete Render log.

**IMPLEMENTATION COMPLETED — AWAITING MANUAL TEST REQUEST**, subject to external configuration below. Branch: feature/complete-fb-post-pro. No production-readiness claim.

Accepted baseline: main e623cf122615aaee654ce9ad95676901fd8c0a96 (PRs #1 and #2 merged; source branches retained). Historical 29 frontend / 33 database tests apply only to the accepted baseline, not this diff.

| Module | Status | Source delivered |
|---|---|---|
| Accepted Frontend V3 / 19-table foundation | VERIFIED (historical only) | Approved layout/contract retained as baseline |
| Express / auth / authorization | IMPLEMENTED_NOT_TESTED | Validation, CORS/CSRF, headers, errors/logging, rate limits, health/ready/shutdown, Argon2id, JWT, refresh family replay revocation, one-use email/reset, SMTP/capture, live user/session/role and 11 ownership categories |
| Business APIs | IMPLEMENTED_NOT_TESTED | Accounts/OAuth/Pages, groups/CSV, collections, 10 autosaved drafts, templates, media, quotas, task pairs/snapshots/idempotency, dashboard |
| Worker / scheduler | IMPLEMENTED_NOT_TESTED | PostgreSQL queue, locks/leases/fencing/heartbeat, due work, current permissions, conservative uncertain-result recovery, shared state machine/progress |
| Frontend real API mode | IMPLEMENTED_NOT_TESTED | ApiClient/domain services/reactive facade, async actions, memory-only bearer/refresh, dirty draft retention, upload progress, error/loading/pending, controlled polling; isolated DEMO |
| Chrome MV3 | IMPLEMENTED_NOT_TESTED | Manifest/background/popup, one-use pairing, hashed expiring device sessions, serialized rotation/alarm heartbeat, eligible manual tasks/media, copy/open, confirm, pause/resume/cancel/disconnect/dashboard |
| Billing / subscription / Admin | IMPLEMENTED_NOT_TESTED | Immutable server quotes, order expiry, signed development webhook, payment application idempotency, same-plan renewal, policy-gated manual confirmation/grants, lock/unlock, plans and safe statistics |
| Deployment / operations | IMPLEMENTED_NOT_TESTED | Dockerfiles, Compose dev/production, Nginx/HTTPS, volumes/networks/health/restart, explicit Admin bootstrap/orphan cleanup and backup/restore/rollback guide |
| Live Meta / SMTP / S3 | CONFIGURATION_REQUIRED | Credentials/private bucket/TLS/Graph version/approved permissions absent; no real provider operation demonstrated |
| Real payment gateway | CONFIGURATION_REQUIRED | Provider not selected. Interface and nonproduction adapter supplied; no invented checkout, QR or paid result |
| Domain/VPS/certificates | CONFIGURATION_REQUIRED | Templates only; no provisioning or deployment |
| New verification | NOT EXECUTED | Tests/typecheck/lint/build/browser/audits/migration/seed/CI require separate owner instruction |

Database: 19 tables retained. Unapplied additive migrations 003 session-family lineage; 004 item lease owner/expiry/heartbeat plus shape/index; 005 META_OAUTH_STATE and device expiry. Existing integrity/history safeguards retained. No reset/drop/destructive migration.

Actual coding prerequisites: dependencies installed (Windows package-link error resolved by Bun copyfile retry), root bun.lock updated; Prisma Client 7.10.1 generated. These are not verification. Generated client/build output/secrets are excluded from Git. Existing tests preserved; migration inventory and email-fragment expectations updated to intentional contracts. Manual-only CI retains baseline jobs and declares API/worker/extension/API-mode packaging checks; never triggered, no synthetic PASS, branch protection unchanged.

Operational limits: one API replica while rate limits/capture mail are process-local; SMTP retry is resend-based, without durable delivery queue. Commercial media entitlement and midterm plan changes remain open decisions. Policy flags default false. Same-plan renewal keeps accepted 30/365-day arithmetic and remaining duration. Chrome session storage survives popup/service-worker suspension, but browser restart requires pairing. Sent provider requests cannot be recalled by pause/cancel; ambiguous results need review, never automatic retry. Workspace snapshots support current client filters/pagination; incremental large-tenant optimization remains follow-up. Visual preservation has not been browser-verified.

No intentionally empty source module remains. External activation, the selected real payment adapter (explicitly deferred until provider choice), and all acceptance verification are outstanding. See OPEN_QUESTIONS.md, docs/backend/API_CONTRACT.md, docs/backend/TEST_REPORT.md, docs/EXTENSION.md and docs/DEPLOYMENT.md.

## Owner change: browser group submission

Owner explicitly requested removal of AGENTS.md and automated group posting. AGENTS.md removed. Added IMPLEMENTED_NOT_TESTED opt-in browser submission in extension v1.1.0: one explicitly selected due group item, atomic device-owned lease, current subscription/device checks, visible Facebook tab, semantic composer adapter, content/media transfer, one Post click, stop control and conservative result recording. No Facebook cookies/private endpoints/protection bypass used. The browser uses the Facebook identity currently logged into Chrome; the task account label does not switch that identity.

New device endpoints: browser-claim, browser-heartbeat and browser-result under /api/extension/items/:id. Existing lease fields reused, no additional migration. Browser clicks do not establish API/USER SUCCESS: SUBMITTED/UNKNOWN becomes NEEDS_REVIEW; only confirmed pre-submit failures become retryable BROWSER_NOT_SUBMITTED. Browser/service-worker interruption never resumes or reposts automatically. User checks the Facebook result (including possible moderation) before confirming success. It does not run an unattended batch across groups.

Chrome optional scripting and explicit Facebook/media-host access added; no host access is requested until the user initiates the action. Selectors support English/Vietnamese accessible controls; Facebook DOM changes/unsupported controls stop the attempt. Browser attachment transfer is capped at 100 MiB total for memory safety. New code has not been built, tested, installed or used to post; the separate manual-test-only instruction remains in effect.

## Local manual-test runtime — 2026-11-27

At the owner's request to start the web for manual testing, the existing local PostgreSQL cluster was started on loopback port 55432. Its fb_post_pro_dev database was inspected and additive migrations 003–005 were applied successfully, without reset or seed. Local ignored .env and apps/web/.env.local were created for real API mode with random secrets. Web is served at http://localhost:3000, API on 127.0.0.1:4000 and worker runs in background. Startup HTTP requests returned 200 for the web and API /api/ready. This is runtime startup evidence, not a test-suite or business-flow PASS. No automated suite/build/browser QA or real Facebook posting was executed. SMTP, S3, Meta/payment configuration and extension installation remain outstanding.

## Hosted deployment preparation — 2026-11-27

Owner selected Vercel for frontend and Supabase for database, requesting deployment instructions. Prepared the Vercel routing template/generator, production env template and docs/DEPLOY_VERCEL_RENDER_SUPABASE.md with Render API/background-worker guidance. Updated server Docker working directory and operator script module resolution for Bun's isolated workspaces; protected all .env* files from Docker build context. These deployment changes are IMPLEMENTED_NOT_TESTED. No Supabase project/remote credentials/hosting URLs have been supplied; no cloud migration, data transfer, resource provisioning, Docker build or deployment has been performed. Local development remains intact. Existing local-only DB guards remain unchanged.
