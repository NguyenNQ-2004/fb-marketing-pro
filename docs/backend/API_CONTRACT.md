# FB POST PRO REST contract

Status: IMPLEMENTED_NOT_TESTED. ApiAppService maps HTTP data/errors to the approved ServiceResult UI. Success is {data:...}; error is {error:{code,message,requestId,fieldErrors?}}. Dates are UTC ISO, BigInt sizes are safe JSON numbers, and no hashes/ciphertext/storage keys are projected. Frontend, worker and extension consume shared DTO/state logic.

Every mutating call requires `Origin: <APP_ORIGIN>`, `Content-Type: application/json` and `X-CSRF-Protection: 1`, for browser cookie/bearer requests. Device-token requests allow an absent Origin for native clients; configured extension origins are exact allowlisted. Upload alone accepts multipart/form-data. Webhook alone uses signature authentication instead of CSRF. Send `{}` for refresh/logout. Refresh cookie is sent with credentials; protected bearer routes require `Authorization: Bearer <accessToken>`. CORS permits exact APP_ORIGIN and exact configured extension origins on device routes; no wildcard. All responses are no-store with X-Request-ID.

| Method / endpoint | Input | Success / authorization |
|---|---|---|
| GET /api/health | none | 200 data.status=ok, no infrastructure details |
| GET /api/ready | none | 200 ready if DB SELECT works; otherwise sanitized 503 NOT_READY |
| POST /api/auth/register | displayName, email, password | 201 {user,message}; CUSTOMER only, no session/trial |
| POST /api/auth/login | email, password, rememberMe? | 200 {user,accessToken,expiresIn} plus HttpOnly refresh cookie |
| POST /api/auth/refresh | {} plus cookie | 200 same login data plus rotated cookie; no bearer token needed |
| POST /api/auth/logout | {} plus cookie | 200 {message}, cookie cleared; current device family only |
| POST /api/auth/forgot-password | email | 202 generic {message}; no token |
| POST /api/auth/resend-verification | email | 202 generic {message}; additive recovery endpoint, no token |
| POST /api/auth/reset-password | token, newPassword | 200 {message}; challenge consumed, sessions revoked |
| POST /api/auth/verify-email | token | 200 {message}; matching unused/unexpired purpose required |
| POST /api/auth/change-password | currentPassword, newPassword | 200 {message}; bearer required, other sessions revoked |
| GET /api/users/me | bearer | 200 {user}; only self, ignores body/query identity |
| GET /api/auth/me | bearer | Alias of /api/users/me for V3 API_MAPPING |
| GET /api/admin/access | bearer ADMIN | 200 {allowed:true}; minimal authorization probe, no private customer data |

Public User fields exactly match V3: id, email, displayName, avatarUrl, role, status, emailVerifiedAt, lastLoginAt, createdAt, updatedAt. Dates are UTC ISO strings/null. Never include passwordHash, token hashes, session raw tokens, credentials or private storage keys. `isDemoSession` and resetTokenPreview from MockAppService are not production API fields. Production requires explicit VITE_DEMO_MODE=false and configured VITE_API_BASE_URL; DEMO is isolated behind explicit configuration.

Status codes: 400 INVALID_CHALLENGE/INVALID_JSON, 401 INVALID_CREDENTIALS/UNAUTHENTICATED, 403 FORBIDDEN/ORIGIN_DENIED/CSRF_REJECTED, 404 NOT_FOUND, 409 EMAIL_IN_USE, 413 BODY_TOO_LARGE, 422 VALIDATION_ERROR with fieldErrors, 429 RATE_LIMITED, 500 INTERNAL_ERROR, 503 NOT_READY. Authentication failures never distinguish wrong email/password/locked account. Registration duplicate email is an explicit 409 per contract. Generic forgot/resend responses do not establish actual delivery.

No business CRUD routes are added in this phase. `ownershipFor(db)` provides owner-filtered existence checks for all 11 specified private entity categories. Future routes must obtain context from requireAuth, use returned owner filter for the actual read/write in the same transaction as appropriate, and project safe DTOs. Checking ownership once then performing an unscoped arbitrary query is not an authorized pattern. Admin has no bypass of private ownership.

## Business routes (all bearer-authenticated and tenant scoped unless specified)

| Module | Routes / body | Behavior |
|---|---|---|
| Workspace | GET /api/workspace | Reactive UI snapshot, safe Admin operational projections only; polls every 5s |
| Accounts | GET /accounts, POST /accounts/connect {displayName,facebookUid?,avatarUrl?}; POST /accounts/:id/refresh, /disconnect, /sync-pages | Manual UNVERIFIED or official Meta, quota enforced; no password/cookie import |
| OAuth | POST /accounts/oauth/start; public GET /accounts/oauth/callback?code&state | Five-minute purpose-bound single-use state, encrypted Meta grant; then sync permitted Pages |
| Pages | GET /pages | Owned nonarchived Page projection, no credential fields |
| Groups | GET /groups?search&page&limit&collectionId&approval, POST /groups, PATCH /groups/:id, DELETE /groups/:id | Canonical URL/UID checks, quota, archive retains snapshots |
| CSV | POST /groups/import {rows:[group DTO]}, GET /groups/export | Max 2000 rows, per-row accepted/rejected; exports escaped CSV. Existing UI parses CSV then sends rows |
| Collections | GET/POST /collections, PATCH/DELETE /collections/:id | {name?,groupIds?}; same-owner membership replacement; never deletes source groups |
| Drafts | GET /posts/drafts, PUT/DELETE /posts/drafts/:slot | Slot 1–10. {content,linkUrl,media:[{id}]}; empty allowed; DELETE resets slot |
| Saved posts | GET /posts/saved, POST /posts/save, DELETE /posts/saved/:id | Named publishable template, ordered owned READY media |
| Media | POST /media/upload multipart file; GET /media/:id/signed-url; DELETE /media/:id | Magic-byte MIME and configurable size check; private S3; deny referenced deletes; signed read TTL 300s |
| Plans | GET /plans, GET /subscription | Active catalog and current subscription; no client-assigned entitlements |
| Tasks | POST /tasks/preview and /tasks; GET /tasks and /tasks/:id | Explicit pairs, transaction/idempotency, immutable snapshots, active subscription and scheduled quota |
| Task control | POST /tasks/:id/pause,resume,cancel; PATCH /tasks/:id/schedule {scheduledAt} | Canonical shared transitions; cancellation retains published results; in-flight outcomes need review |
| Item control | POST /task-items/:id/retry; POST /task-items/:id/confirm {status,resultPostUrl?,errorMessage?} | Retry only known not-published FAILED outcomes; USER confirmation only due manual items |
| Dashboard | GET /dashboard/summary; GET /tasks?accountId&from&to&status&search&page&limit | Real tasks/statistics; timestamps UTC, Vietnam day boundary |
| Payments | POST /payments/orders {planId,billingPeriod,paymentMethod}; GET /payments/orders and /:id; POST /:id/cancel | Server-side quote snapshot, expiry, no PAID on status check; checkout.configured=false until provider ready |
| Webhook | public POST /payments/webhook | Exact raw JSON HMAC in x-webhook-signature; development only; idempotent subscription application |

Paths in the table below /api except where already prefixed. Mutation JSON schema is strict; unrecognized identity/role fields are rejected. Group DTO: groupName, groupUrl, nullable groupUid/memberCount/requiresApproval/notes. Task DTO request: facebookAccountId nullable, targetType GROUP/PAGE, executionMode MANUAL_GROUP/META_PAGE_API, scheduledAt nullable UTC ISO, idempotencyKey, pairs:[{postId,groupId? OR pageId?}]. No Cartesian product is generated. GET /tasks uses default 50/max100; groups max200; Admin list max100. Workspace returns the tenant snapshot for existing filters/pagination; paginated list endpoints are also available. Incremental large-tenant optimization remains follow-up.

## Device routes

- Bearer: POST /extension/pairing-code, GET /extension/devices, DELETE /extension/devices/:id.
- Pairing public/rate-limited: POST /extension/pair {code,deviceName,extensionVersion}. Returns deviceToken once and absolute expiresAt (30 days).
- Device: Authorization: Device <opaque-token>. POST /extension/heartbeat rotates token and updates lastSeenAt without extending absolute expiry. GET /extension/tasks returns due eligible owned manual tasks plus paused tasks for resume, with signed media.
- POST /extension/items/:id/confirm uses the same manual confirmation DTO; POST /extension/tasks/:id/pause,resume,cancel; POST /extension/disconnect.
- Every device request checks hash, revokedAt, expiry and ACTIVE user. Task retrieval/resume require active subscription. Confirmation records historical user input only after shared eligibility checks. Revoked/expired devices return 401.

## Admin (current ADMIN role required)

GET /admin/summary, /admin/users, /admin/users/:id, /admin/plans, /admin/payments, /admin/payments/:id. PATCH /admin/users/:id accepts only displayName/role/status, forbids own lock/demotion and revokes sessions on lock. POST /admin/plans and PATCH /admin/plans/:id require full canonical plan DTO (code/name/monthlyPriceVnd/yearlyPriceVnd/maxFacebookAccounts/maxSavedGroups/maxScheduledTasks/isActive).

POST /admin/subscriptions accepts userId,planId,billingPeriod,expiresAt,reason (10–2000 characters), gated by explicit policy flag. Never removes remaining time or silently changes an active plan. POST /admin/payments/:id/confirm requires providerReference and evidence (10–2000), gated by manual-confirmation policy flag. Sensitive mutations recheck ADMIN inside the transaction and audit actions. No Admin route returns customer posts/media/account credentials. Detail reads return only safe user, subscription and order projections.

## Worker and side effects

PostgreSQL queue: task/user row locks, SKIP LOCKED task claim, per-item worker owner/90s lease, 15s heartbeat, fenced result commit. Single item concurrency per process; multiple workers serialize task claims. Expired lease becomes NEEDS_REVIEW, never automatic replay. Meta dispatch has 30s per HTTP-call timeout. Explicit retries are restricted to proven pre-dispatch failures; any failure after the dispatch boundary is uncertain. Pause/cancel cannot recall an already-sent provider request; its result is retained as evidence. No endpoint fabricates API confirmation or external IDs.

## Opt-in browser group submission

All routes below use current Device authentication and tenant ownership. POST /extension/items/:id/browser-claim with {} checks active subscription, due MANUAL_GROUP task, unattempted PENDING/WAITING_CONFIRMATION item, account/media readiness and policy-independent technical attachment cap (100 MiB total). It atomically sets PROCESSING with a hashed device/claim lease owner and returns a one-use opaque claim plus the exact immutable destination/content/media payload. POST /extension/items/:id/browser-heartbeat {claim} validates the active device/subscription, task RUNNING and unexpired claim before extending its 90s lease.

POST /extension/items/:id/browser-result {claim,outcome,reason} fences by device/claim/status. outcome NOT_SUBMITTED => FAILED/BROWSER_NOT_SUBMITTED; SUBMITTED or UNKNOWN => NEEDS_REVIEW/BROWSER_RESULT_UNVERIFIED. Reason is an allowlisted code, never arbitrary DOM text or credentials. This endpoint cannot return SUCCESS or pretend to be Meta API confirmation. Generic user confirmation still requires explicit user input after inspection; retry is allowed only for known pre-submit failures. Recovery of expired leases also handles locked users without authorizing new execution.
