# Configuration and product decisions

These do not stop source implementation. External operations remain CONFIGURATION_REQUIRED until configured and separately verified.

| Decision/input | Current behavior |
|---|---|
| Meta App ID/secret, Graph version, callback URL and approved Page scopes | Official OAuth/publish adapter; sanitized unavailable errors without configuration. Operator selects currently supported Graph version and completes App Review. |
| SMTP credentials and authenticated sender | Capture only in dev; production requires TLS SMTP. No claim of delivery. |
| Private S3 bucket, service credentials, TLS endpoint | Upload/sign/delete code; no public bucket. Signing endpoint must be reachable by browser and Meta for Page attachments. |
| Payment provider and credentials | Interface and HMAC-signed development webhook. Production provider unavailable; no real bank account/QR invented. |
| Manual payment and subscription grant policy | Disabled by default. Explicit flags only after policy approval; actor/actions audited. |
| Midterm upgrade/downgrade/proration | Active cross-plan changes blocked. Same-plan renewal preserves remaining duration; no acknowledgement bypass. |
| Calendar-month/year vs existing 30/365-day contract | Retains accepted frontend 30/365-day renewal arithmetic pending owner policy. |
| Commercial media entitlement/retention | Configurable technical 100 MiB upload cap, not a sold plan quota. Orphan grace defaults 48h, minimum 24h; deletion explicit. |
| Domain/VPS, certificates, storage host and backups | Templates/runbook only; no deployment or paid resources. |
| Extension distribution/ID | Load unpacked instructions; exact IDs in EXTENSION_ORIGINS. Browser restart requires re-pairing (session storage). |
| Multi-instance API / durable email retries | Current limits/capture outbox process-local; one API replica until shared limits/delivery approved. SMTP failures recorded without secrets; user can resend. |

Existing baseline questions remain in docs/database/OPEN_QUESTIONS.md and docs/frontend/OPEN_QUESTIONS.md.
