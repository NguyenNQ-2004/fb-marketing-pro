# Decisions pending before later phases

No unapproved business policy is implemented by this foundation.

- Midterm CHANGE_PLAN upgrade/downgrade, proration, remaining-time conversion, downgrade quotas and late/overpaid payments: owner approval required before Phase 08. The database stores quotes; it does not invent conversions.
- Renewal must preserve remaining time. The prototype uses 30/365 days; exact commercial calendar-month/year rules require owner confirmation before a real billing service.
- Media retention, limits, deletion requests, historical task/financial/audit retention and privacy erasure: owner/security review required. Current foundation retains history, blocks referenced destination deletion and supports archive. It does not declare a legal retention period.
- Official Meta scopes, provider choice, KMS/envelope encryption, key rotation and revoked-permission reconciliation remain future integrations. Ciphertext fields are placeholders, not an encryption implementation. canPublish defaults false; backend must verify a live valid grant.
- Least-privilege runtime/migration roles and RLS decision are Phase 03/09 work. Composite FKs stop cross-owner relationships but do not stop broad reads by a privileged credential.
- Retry requires evidence that the prior attempt did not publish. Define error taxonomy, external reconciliation and worker claim/lease/crash recovery before Phase 06. Do not port prototype FAILED-only retry eligibility unchanged.
- Future backend delete endpoints must archive referenced groups/Pages; source-post physical deletion is permitted with SET NULL. UI remains unchanged in Phase 02.
- Phase 02 explicitly requested BUSINESS; source fixture uses AGENCY. New DB fixture uses BUSINESS with baseline enterprise prices/quotas; any future data migration/code rename must be reviewed separately.
- A zero quota is permitted by the explicit DB nonnegative requirement, while current Admin forms require >=1. Product behavior for a zero-limit plan must be approved before API integration.
- Future API must convert DB BigInt media size to a safe JSON number and timestamps to UTC ISO strings. Never serialize raw Prisma records containing secret fields.
- UUID is used for AuditLog.entityId per the general key contract. If future audits address non-UUID external resources, introduce a reviewed separate reference representation rather than overloading entityId.
