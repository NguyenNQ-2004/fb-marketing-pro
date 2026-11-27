# Database foundation

Phase 02 adds a server-only workspace package to the approved frontend monorepo. Frontend → AppContext → MockAppService → localStorage/IndexedDB remains unchanged. Future backend → @fb-marketing-pro/database → PrismaPg/pg → PostgreSQL. No browser connection to PostgreSQL exists.

Pinned versions: PostgreSQL **17.12** (`postgres:17.12-bookworm` in Compose/CI), Prisma CLI/client/pg adapter **7.10.1**, pg **8.23.1**, Bun **1.4.5** and TypeScript **7.0.2**. Validated with Node **24.14.1**; Prisma 7 supports Node ^20.19 / ^22.12 / >=24, while this repository requires >=22.12. Stable Prisma 7 was chosen over the registry's Prisma 8 release candidate. PostgreSQL 17 is a supported stable major.

Sources checked during implementation: [Prisma system requirements](https://docs.prisma.io/docs/orm/reference/system-requirements), [Prisma 7 driver setup](https://www.prisma.io/docs/orm/v7), [config reference](https://www.prisma.io/docs/orm/v7/reference/prisma-config-reference), [PostgreSQL version policy](https://www.postgresql.org/support/versioning/). These references inform compatibility, not the product's business contract.

The [contract audit](CONTRACT_AUDIT.md) records each entity, ownership, exposure and delete policy. The [dictionary](DATA_DICTIONARY.md) enumerates every scalar field and all **17 enums**; the [ERD](ERD.md) reflects the actual **19 tables**:

1. users — customer/admin identity and password hash.
2. auth_sessions — hashed refresh tokens and revocation/expiry.
3. auth_challenges — expiring email/reset/device pairing challenges.
4. facebook_accounts — owned manual/official OAuth profile references; optional encrypted credential.
5. facebook_pages — owned account-linked Pages, default no publication permission.
6. groups — saved normalized groups, nullable factual Facebook metadata.
7. group_collections — named user-owned sets.
8. group_collection_items — many-to-many membership with shared ownership.
9. posts — ten draft slots or named saved templates.
10. media_files — immutable file metadata and private storage reference, no binary data.
11. post_media — ordered draft/template media references.
12. publishing_tasks — execution identity, schedule/control state, idempotency key.
13. publishing_task_items — immutable content/destination snapshot and individual execution result.
14. task_item_media — retained ordered media snapshot references.
15. extension_devices — hashed device tokens, heartbeat timestamp and sticky revocation.
16. plans — approved canonical integer VND prices and three quotas.
17. subscriptions — stored lifecycle and absolute validity interval.
18. payment_orders — immutable quote/result and one-time application marker.
19. audit_logs — append-only JSONB metadata with nullable actor/entity.

Entity IDs are UUIDs; join PKs are pairs of UUIDs. Scalar TypeScript fields are camelCase, mapped to snake_case SQL names. Prisma model names use PascalCase. All event timestamps use timestamptz(3); clients/API serialize UTC ISO strings. Prisma @updatedAt updates client-issued writes; future raw SQL services must set updated_at explicitly.

Data lifecycle: users/financial history are not cascaded. Clearing a draft updates it; physical source-post deletion sets task source reference null but retains snapshot. Referenced destinations are archived with archivedAt, retaining XOR destination references. Collection deletion only cascades join rows. Media deletion is restricted while any post or task references it; physical object cleanup requires a future service's transaction/reference check. Immutable snapshot metadata and association/order updates/deletes are blocked. Creating a task plus its initial media membership is a future single backend transaction; preventing late additions is a service obligation. Audit metadata must be allowlisted and never contain passwords/tokens/credentials.

Database constraints enforce shapes, ownership links, immutable identities/snapshots, one ACTIVE subscription and key idempotency primitives. They do not implement authentication, read authorization, official Meta grant validation, task transition orchestration, quotas or webhook trust. See [isolation](DATA_ISOLATION.md), [constraints](CONSTRAINTS.md) and [deferred test specifications](TEST_REPORT.md).

No scheduler, claim worker or retry implementation is shipped. Future worker transaction locks parent/items, atomically changes eligible state and increments attemptCount. Crash/in-flight uncertainty must persist NEEDS_REVIEW with diagnostic evidence and must not auto-retry merely because a row is FAILED. User/task idempotency alone does not guarantee exactly-once external publication. A durable claim/lease design requires a reviewed technical migration in Phase 06.
