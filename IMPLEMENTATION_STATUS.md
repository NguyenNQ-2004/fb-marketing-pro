# FB POST PRO implementation status

## Owner-requested automatic extension connection — 2026-11-28

IMPLEMENTED_NOT_TESTED. Companion 1.4.0 opens a first-party connector tab on popup open, reuses the authenticated web user and completes the existing expiring one-use device challenge exchange without manual code/API entry. Manifest grants exact production-host access and loads a standalone isolated content bridge only on /extension-connect. Website bridge validates same-window/same-origin messages, UUID request nonce, bounded deduplication, real-mode authenticated state; never transfers web JWT/refresh cookies. Extension accepts only same-extension background messages in its content script and validates device user against authenticated challenge user. Existing backend single-use/expiry/active-user/device guards preserved.

Current valid same-user device is reused with heartbeat; changed web user cancels active publication and revokes the old device before pairing a replacement. Explicit disconnect disables future automatic connections until user clicks reconnect; invalid/revoked existing sessions stop rather than automatically recreating forever. Session remains chrome.storage.session, auto connection after browser restart uses current web login. Credentials are never stored in localStorage or printed. Manual pairing UI removed from popup/website guide; old backend pairing mechanism remains server-side for the automatic exchange and backward compatibility. No automatic Facebook login, Meta authorization, profile save or publication starts.

Packaged .cache/releases/FB-POST-PRO-Extension-1.4.0.zip; local dist updated for Chrome Reload. Packaging build succeeded using isolated locked-version tooling; Vercel deployment is part of the active owner-authorized deployment. No browser connection/functional/Facebook tests or automated QA run. Requires user to accept Chrome's exact-site permission update and already be logged into the web in the same Chrome profile. Updated guide supersedes manual-code steps in older historical entries.


## Browser Facebook profile onboarding — 2026-11-28

Owner clarified that the Facebook profile itself must appear in the web account list, beyond extension pairing. IMPLEMENTED_NOT_TESTED: added Companion 1.3.0 read-profile external command with existing exact-origin/paired-web-user/live-device heartbeat checks. Opens only Facebook /me with a visible tab, reads an unambiguous main heading and resulting profile URL, returns name and numeric UID only when visible in URL. Login/checkpoint/unsupported headings fail clearly; no cookies/tokens/private APIs accessed. Stable extension ID unchanged.

Real-mode Add Facebook Profile defaults to Facebook trình duyệt, with explicit read/preview/confirm flow. Re-reads /me before save and requires reconfirmation on changed URL/name/UID. Saves only after owner confirmation through existing authenticated manual-profile API, preserving MANUAL_PROFILE/UNVERIFIED and tenant checks. Does not fabricate Meta verification, Page permissions or an OAuth connection. UID remains null for username URLs. Profile link preview is not persisted because existing schema has no such field. Existing manual/OAuth flows preserved. There is still no automatic account switching or enforced Facebook identity match before every publication.

Packaging build succeeded and ZIP .cache/releases/FB-POST-PRO-Extension-1.3.0.zip includes updated Vietnamese guide. Vercel publication uses the ongoing owner-authorized deployment workflow. No functional tests/browser QA/real profile read/Facebook post performed. Current local apps/extension/dist updated, so installed unpacked extension can be refreshed in Chrome. Earlier status entries about missing identity reading are superseded by this implemented, unverified preview flow.


## Owner-requested Facebook group lookup/import — 2026-11-28

IMPLEMENTED_NOT_TESTED. Added Companion 1.2.0 group reader: website can request group-name lookup from a pasted URL or bounded joined-group discovery via the visible logged-in Facebook tab. Only the canonical production website is externally connectable; local paired user must match web user, and a live server heartbeat rechecks device/user authorization first. Separate explicit optional Facebook scripting permission is granted from the popup. Reader opens normal visible tabs, reads DOM headings/links and scrolls the joined-groups view within bounded time/2,000-result limits. No cookie/token/private API access, no join/leave/post operation. Login/checkpoint and missing/ambiguous headings fail explicitly. Group discovery always reports incomplete coverage rather than claiming all groups were found.

Real-mode Add Group now reads the name automatically before saving if needed; name is displayed read-only and URL changes invalidate previous lookup. DEMO/manual behavior remains isolated. Added selectable import preview with existing-URL deduplication, explicit save and batches of 25 through the existing authenticated import endpoint. Unknown member counts/approval states remain null. Existing backend validation/quotas/tenant ownership are unchanged. New inputs/commands are constrained to group metadata, not publication automation.

Packaged .cache/releases/FB-POST-PRO-Extension-1.2.0.zip with the unchanged stable ID and updated Vietnamese guide. Packaging build succeeded using the previously prepared isolated locked-version tools; production Vercel deployment requested as continuation of owner-authorized deployment. No automated tests, typecheck, lint, browser QA or actual Facebook DOM/read/post verification performed. Facebook DOM compatibility, account/session differences and complete-group coverage require manual testing; identity detection is still not implemented.


## Owner-requested extension test package — 2026-11-28

Packaged Companion 1.1.0 into ignored .cache/releases/FB-POST-PRO-Extension-1.1.0.zip with bundled popup/background/composer, manifest and Vietnamese installation guide. Added a stable public manifest key (no private key retained), ID jfpdjcolhdoepjofifnjfhpfmlcdlnhh. Added exactly this extension origin to the production allowlist, preserving existing local configured origins; API default prefilled with the canonical Vercel /api URL. No credentials or environment files are included in the ZIP.

Packaging build explicitly authorized by owner. System Bun 1.3.10 could not parse the lockfile; Bun 1.4.5 restoration encountered Windows copyfile/empty package target and unrelated Prisma lifecycle failures. Built successfully with Vite 8.4.0, plugin-react 6.3.0 and React/ReactDOM 19.3.1 installed into an isolated ignored directory, matching locked versions, without another lockfile. Package entry files were checked for presence. Local repository dependencies may still need repair before other local commands. No functional/browser/Facebook tests performed. Facebook identity detection remains unimplemented; extension uses the logged-in identity in the same Chrome profile and requires explicit start per item.


## Owner-approved temporary free launch — 2026-11-28

Owner explicitly requested free access for all users until the product stabilizes, with billing/expiry notices removed. Added server-controlled FREE_ACCESS=true policy for active existing/new users, shared by API, worker and extension authorization. Free access replaces only paid-subscription eligibility; live user/session/device checks, ownership, validation, Meta permissions and task-state safeguards remain. Operational per-user limits: 30 Facebook accounts, 2,000 saved groups and 200 scheduled tasks. No paid subscription, payment or DEMO records are invented or seeded.

Workspace advertises freeAccess, frontend retains reactive state and derives usable free limits without a synthetic subscription. Hidden billing navigation, /pricing redirects to /post, removed expired-plan labels/banners during free mode; user menu shows Miễn phí. New payment orders are disabled server-side during free mode. Existing billing code/history remains available for later activation using FREE_ACCESS=false. This changes the owner's earlier paid-access policy explicitly; does not grant administrator privileges or fake provider success.

IMPLEMENTED_NOT_TESTED: no automated tests, lint, typecheck, local verification builds or browser QA. Hosted deployment requested as continuation of the active deployment task; deployment bundling only. No Facebook post performed.


## Reported registration failure — 2026-11-28

Owner reported API unavailable and registration Request failed on the public site. Reproduced HTTP 500 on a credential-free refresh request through both Vercel and direct Supabase. Safe cloud diagnostics located raw-body's stream-not-readable failure: authentication requests passed through both auth JSON parser and global JSON parser. Changed middleware to select exactly one parser per request, retaining the 16 KiB auth limit, 512 KiB application limit, strict JSON and webhook raw bytes. Structured logs now use Edge-supported console output with safe error classification/stack frames; no messages, SQL, request bodies or credentials logged.

Deployed fb-api fix. Narrow incident reproduction now returns 401 UNAUTHENTICATED for empty refresh and 422 VALIDATION_ERROR for empty registration, rather than 500. No user created and no successful registration/login or full acceptance suite performed. Business modules remain IMPLEMENTED_NOT_TESTED pending manual testing.


## Live deployment update — 2026-11-28 (supersedes pending items below)

Owner approved public canonical production access and explicit unavailable-email mode. Applied Vercel standard protection: production domain public, previews/internal deployment URLs protected. Uploaded 16 application configuration secrets without printing values. Deployed Supabase fb-api successfully. Public https://fb-marketing-pro.vercel.app returned HTTP 200; /api/health returned ok and /api/ready returned ready. These are deployment startup/database connectivity observations only, not registration/login or publishing acceptance tests.

EMAIL_PROVIDER=unconfigured now permits existing registration/login behavior without creating verification challenges, sending pretend mail or setting emailVerifiedAt. Verification/recovery endpoints return 503 CONFIGURATION_REQUIRED before looking up accounts. HTTPS, Secure cookies, password hashing, live sessions, refresh replay revocation, ownership and CSRF remain required. Frontend registration copy no longer claims an email was sent. Enable Resend later with a real verified sender and API key.

Database and private media now live on Supabase; Render is not required. Worker Cron's observed empty-queue HTTP 200 remains deployment evidence only. Business modules remain IMPLEMENTED_NOT_TESTED. No automated tests, lint, typecheck, local verification build or browser QA executed. No fabricated users, subscriptions, payments or Facebook posts. Meta approval/configuration, payment configuration and extension installation/pairing remain outstanding. Aggregate PR #3 remains open, not merged; Vercel production Git tracking remains main while the current production deployment was explicitly published from feature/complete-fb-post-pro.


## Hosted deployment session (owner explicitly requested direct deployment)

Vercel CLI and Supabase CLI authenticated through owner-completed browser flows. Owner explicitly approved creating only the new Vercel project fb-marketing-pro in nguyennqs-projects, preserving unrelated tool-facebook and other projects. Project linked to NguyenNQ-2004/fb-marketing-pro, Node 24, root directory, real API build variables. Frontend production deployment READY at https://fb-marketing-pro.vercel.app (deployment dpl_s3529FnyPA8zZvi95BrBykJu6pv1). This is deployment status, not frontend/business acceptance. Current Vercel protection still requires owner confirmation before making the production domain public; production Git tracking remains main, while this CLI deployment used the feature branch source.

Confirmed Supabase project ipafnkgivbqsomylwqzy ACTIVE_HEALTHY, PostgreSQL 17.12, empty public schema before deployment. Applied migrations 001–006 using Prisma migrate deploy without reset/seed. Created private fb-post-media bucket, 16 MiB/file, restricted MIME types. Uploaded 13 core application secrets, values never printed. Database URL and generated keys stay in ignored .env.supabase files. Found default anon SELECT privilege on users; added/applied managed migration 007 to enable RLS/revoke anon/authenticated grants across application tables and protect migration metadata. Post-change minimal permission check confirmed anon SELECT false and users RLS true.

Enabled pg_cron/pg_net (Vault already existed) and configured the single minute job fb-post-pro-worker with secrets in Vault. Supabase bundler required exact npm import mappings and .ts suffixes; shared imports corrected without behavior changes. Worker deployed; cloud startup exposed Node Prisma runtime's missing process.pid, so Supabase maps it to Prisma's official wasm-compiler-edge runtime. Follow-up runtime readiness remains in progress, no claim of successful publishing. Added public provider CA sourced from Supabase Studio's certificate URL and enforced CA/hostname verification for Supabase pg connections; operator Cron connection succeeded without disabling TLS checks. Root ESM metadata and PostgreSQL void result casts corrected for the operator script.

API deployment is pending owner's email-mode choice (real mail credentials versus explicit unavailable-email mode); no pretend email delivery. Production public access change was blocked by automatic approval review pending specific owner confirmation; no protection bypass performed. No automated tests, local verification build, lint, typecheck, browser QA or business acceptance suite run. Vercel cloud build and Supabase deployment bundling occurred only as part of the explicit deployment request. Actual Meta configuration, extension installation/pairing and real payment configuration remain outstanding. No application accounts/plans/subscriptions or Facebook posts were fabricated.

Worker deployment follow-up: Supabase Edge also prohibits process.env writes; bootstrap now validates explicitly uploaded production/Secure-cookie/storage/pool/proxy configuration without mutating the environment. Uploaded pool size 2 and trust-proxy 0. Cron invocation after these runtime fixes returned HTTP 200 at 2026-11-27 17:16 UTC, without timeout. This confirms an empty-queue operational cycle, not real publishing, authorization acceptance or full application readiness. API still not deployed pending email configuration choice; Vercel public-access confirmation still pending.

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
