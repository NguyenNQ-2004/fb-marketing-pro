# Repository instructions

- The main product repository is `fb-marketing-pro`; the official frontend is `apps/web/`.
- Frontend V3 baseline: `NguyenNQ-2004/GIAODIENTOOLFB` commit `c8f508a6be903d717dbd3506f9a7df99168c13db`.
- Preserve the approved design system, layout, 13 screens and working frontend behavior. Do not rebuild the frontend or add features outside the approved scope.
- Database First and API Contract First: use `docs/frontend/DATA_CONTRACT.md`, `API_MAPPING.md`, `ACTIONS.md`, `SCREEN_MAPPING.md`, `TASK_STATE_MACHINE.md` and `apps/web/src/types/` as references. Every field must match the contract; every action must have defined business behavior.
- Preserve immutable snapshots, reactive state, IndexedDB media, validation, idempotency, the task state machine and service abstractions.
- Keep MockAppService isolated to explicit DEMO. Real mode uses ApiAppService with short-lived memory-only access tokens. Production build requires explicit DEMO opt-in or explicit real API configuration; fail closed on invalid configuration.
- Group publishing assists the user in preparing and confirming posts on Facebook. Fanpage publishing uses official Meta APIs with valid permissions.
- Use Bun 1.4.5 and the single root `bun.lock`; do not add competing lockfiles, submodules, secrets or generated build output.
- Preserve existing owner changes. Do not force push, rewrite history, merge without instruction or implement later roadmap phases during Phase 01.
- Phase 01 is accepted and merged at `496a4a311e967bd4889dd4d6f3a9db43256b1aea`; Phase 02 is accepted and merged. Historical phase-gate instructions are superseded by the owner full-implementation request.
- Phase 02 is accepted at e623cf122615aaee654ce9ad95676901fd8c0a96. The owner now authorizes full implementation across the remaining product, without separate phase acceptance.
- Backend is apps/api, Node + Express + TypeScript. Use the existing database package only. Preserve strict DTO projections, current DB user/session checks, CSRF Origin/custom-header protection, transactional refresh-family replay revocation and one-use challenges. Never log credentials or tokens. Preserve DEMO behavior separately from real API integration.
- The only database schema/client package is `packages/database/`, PostgreSQL 17.12 and Prisma 7.10.1. Preserve all managed custom SQL CHECKs, partial indexes and triggers; never replace migrations with db push.
- Do not weaken local dev/test URL guards, seed consent or history protection. No automatic reset, truncate, volume deletion, production migration/deployment or secrets in logs/Git. Keep database code server-only; never import it into apps/web.
- Composite ownership constraints do not provide read authorization. Backend must derive identity server-side, scope queries, project DTOs without hashes/ciphertext and implement the deferred transaction/state-machine specifications.

## Execution workflow: FULL IMPLEMENTATION - MANUAL TEST ONLY

- Implement the entire requested product on feature/complete-fb-post-pro; no per-module branches, PRs or acceptance pauses. Preserve completed work.
- Never run tests, automated QA, lint, typecheck, verification builds, Playwright/browser/responsive checks, security/performance audits or test CI unless the owner explicitly requests verification separately. Dependency installation and Prisma generation needed to write code are permitted.
- Keep existing tests and CI jobs; test workflows are workflow_dispatch only. Never fake PASS or change branch protection.
- Continue implementing validation, authentication, authorization, tenant ownership and integrity safeguards. Perform minimal safety checks before destructive/data/permission/secret operations; never reset databases, delete volumes, force push or deploy production.
- All new modules are IMPLEMENTED_NOT_TESTED until explicitly verified. Missing external integrations are CONFIGURATION_REQUIRED or BLOCKED; do not fake provider success.
- Reuse current context, dependencies and environment; do not reread or reinstall unchanged inputs. Do not redesign the frontend or expand beyond approved Facebook publishing scope.
- Maintain IMPLEMENTATION_STATUS.md accurately. Preserve progress with coherent commits; one aggregate PR when the full scope is implemented. Stop awaiting a manual test request, not claiming production readiness.
