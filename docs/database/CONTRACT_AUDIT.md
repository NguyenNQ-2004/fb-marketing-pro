# Phase 02 contract audit — 2026-11-27

Baseline main: `496a4a311e967bd4889dd4d6f3a9db43256b1aea`. PR #1 was verified at `ac8e81d`, both validate checks succeeded, mergeability was clean, and the owner authorized merge. GitHub confirmed merged=true; local main was fast-forwarded and the complete frontend tree matched the approved commit. Phase 02 starts from a clean tree.

Reviewed: root AGENTS/README/ROADMAP; FRONTEND_IMPORT and its manifest; frontend DATA_CONTRACT, API_MAPPING, ACTIONS, SCREEN_MAPPING, TASK_STATE_MACHINE, OPEN_QUESTIONS, TEST_REPORT; domain/api/viewModels types; all service contracts and MockAppService handlers; taskStatus utilities and mockData fixtures. No frontend source will change.

## Decisions before schema implementation

| Issue / evidence | Database resolution | Frontend effect / approval |
|---|---|---|
| DATA_CONTRACT says AuditLog.summary and non-null actor/entity; domain.ts and mockService use nullable actor/entity plus metadata | Follow executable domain.ts and Phase 02: JSONB metadata, nullable actor/entity; entityId UUID, no polymorphic FK | None; summary is display-only. API projection reviewed in Phase 04 |
| Source SCREEN_MAPPING counts TaskDrawer as a 14th screen | No schema consequence; preserve approved 13-screen scope and drawer unchanged | No new UI |
| mockData uses AGENCY while Phase 02 explicitly requires BUSINESS | New DB-only DEMO fixture BUSINESS uses AGENCY price/quotas (1290000/12900000; 30/2000/200); BASIC and PRO unchanged | Web fixtures remain unchanged; no automatic data migration |
| Mock password map and reset-token previews are plaintext demo-only | Add required passwordHash, refreshTokenHash, tokenHash, deviceTokenHash; never expose them in DTOs | Real auth deferred to Phase 03 |
| MediaAttachment combines entity, join and derived URL | media_files metadata/storageKey; sortOrder on each join; previewUrl derived, never a column | API mapper needed in Phase 05 |
| sourcePostId nullable; groupId XOR pageId mandatory; deleting source must retain task history | Source FK SET NULL; group/page FKs RESTRICT. archivedAt on destinations allows archival without breaking mandatory target references | Future delete endpoint archives referenced groups/pages; policy documented, no UI changes now |
| Joining IDs alone cannot enforce same owner | Technical userId on group_collection_items, post_media, publishing_task_items, task_item_media; composite FKs and immutable ownership | Internal only; not new UI fields |
| sourcePost FK SET NULL must not clear item userId | Single source-post FK plus insert/update ownership trigger; parent ownership immutable; referenced source locked FOR KEY SHARE | No contract change |
| Payment confirmation only protected by in-memory status | Technical subscriptionAppliedAt marker; atomic compare-and-set inside same transaction as subscription mutation; unique (paymentMethod, providerReference) when reference non-null; paid orders immutable | Gateway/activation service deferred. No proration formula invented |
| Multiple ACTIVE subscriptions possible in mock history | Partial unique index user_id WHERE status=ACTIVE; effective validity also checks startsAt <= now < expiresAt | Expired ACTIVE row must be updated transactionally before replacement |
| Source retry accepts FAILED without proof of non-publication | No DB auto-retry or worker. Persist errorCode/externalPostId/attemptCount; future service must establish known failure, otherwise NEEDS_REVIEW | More cautious production policy explicitly required by Phase 02; owner must approve retry evidence taxonomy before worker |
| Mock canPublish=true without credentials | New DB seed canPublish=false and no fake credentials. Permission validation and official encryption/key management deferred; default false | Web DEMO unchanged |
| Admin allows quotas >=1; Phase 02 says nonnegative | DB permits zero as foundation constraint; future Admin service may keep stricter >=1 validation | No frontend change; zero-limit plan product semantics remain open |

## Entity, ownership and lifecycle mapping

| Prisma model | PostgreSQL table | Ownership / UI | Delete policy / classification |
|---|---|---|---|
| User | users | Self; Admin users | RESTRICT historical relations; PII, passwordHash secret |
| AuthSession | auth_sessions | user; no UI entity | User RESTRICT; token hash secret |
| AuthChallenge | auth_challenges | user; auth forms are DTOs | User RESTRICT; hash secret; one-use transaction required |
| FacebookAccount | facebook_accounts | user; Accounts/Composer | RESTRICT; credential ciphertext secret |
| FacebookPage | facebook_pages | user + account; Accounts/Composer | RESTRICT; archivedAt; ciphertext secret |
| FacebookGroup | groups | user; Composer/CSV | RESTRICT history; archivedAt; customer content |
| GroupCollection | group_collections | user; Composer | Delete CASCADE only memberships, not groups |
| GroupCollectionItem | group_collection_items | inherited owner, technical userId | Composite PK; collection/group CASCADE only join |
| Post | posts | user; 10 drafts/saved templates | Source history SET NULL; post_media CASCADE only join |
| MediaFile | media_files | user; composer media | RESTRICT all references; no binary; private storage key |
| PostMedia | post_media | inherited owner, technical userId | Composite PK; post CASCADE, media RESTRICT |
| PublishingTask | publishing_tasks | user; dashboard/drawer | RESTRICT user/account; no history cascade |
| PublishingTaskItem | publishing_task_items | inherited userId; drawer/preview | Task/group/page RESTRICT; source SET NULL |
| TaskItemMedia | task_item_media | inherited userId | Both parents RESTRICT, immutable reference/order |
| ExtensionDevice | extension_devices | user; Accounts | RESTRICT; hashed device token secret; revokedAt sticky |
| Plan | plans | global; Pricing/Admin | RESTRICT subscriptions/orders; public approved fields |
| Subscription | subscriptions | user; Pricing/Admin | User/plan RESTRICT; billing confidential |
| PaymentOrder | payment_orders | user; Pricing/Admin | User/plan RESTRICT; financial/history retained |
| AuditLog | audit_logs | actor nullable; Admin | Append-only UPDATE/DELETE/TRUNCATE denied by trigger; actor RESTRICT |

UUID entity PKs; joins use composite UUID PKs. camelCase Prisma fields map to snake_case columns; timestamptz(3) absolute UTC instants. See DATA_DICTIONARY for every scalar field, nullability/default, classification and exposure, and CONSTRAINTS for the complete actual SQL inventory. No new business table is added; Prisma maintains its own _prisma_migrations ledger.

## Not database columns

API/form-only: password, currentPassword, newPassword, token, rememberMe, pairs, CSV row classifications, acknowledgment checkbox, AuthSessionResponse.isDemoSession. UI state: selected checkboxes, active tab, destination maps, toasts, modal state, extension preview scenarios. Computed: task counts/progress, account/group usage, scheduled quota usage, daysRemaining/isActive, device online/offline, marketing copy and signed previewUrl. Nested items/media are relations, not JSON copies.

## Service/transaction obligations deferred

Phase 03: verify password hash, authorize every request, issue/revoke sessions, consume unexpired challenge with used_at IS NULL atomically, safe DTO projections and email delivery. Phase 04/06: lock task/items and user quota row, validate nonempty publishable content, active subscription at creation/resume/due time, correct Meta permissions, derive aggregate state, enforce pause/resume/cancel/confirm transitions. PROCESSING interrupted => NEEDS_REVIEW, never blindly retry uncertain publication. Phase 08: authenticate webhook, verify amount/currency/provider, use application marker and subscription update in one transaction, preserve remaining renewal time, reject unapproved midterm change policy. No full service/API/worker is implemented here.
