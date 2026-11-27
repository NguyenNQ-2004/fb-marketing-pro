# FB POST PRO implementation status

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
