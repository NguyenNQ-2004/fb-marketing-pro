# Data dictionary

All scalar fields from the actual Prisma schema. Internal models use PascalCase and scalar fields camelCase; SQL names use snake_case. UUIDs and UTC ISO strings must be serialized by future APIs. BigInt sizeBytes is bounded to JS safe integer range and must be explicitly converted by the API. Money is integer VND (PostgreSQL INTEGER, max 2147483647); no floating point. No secrets may enter browser DTOs.

Database enum types match frontend unions; AuthChallengePurpose is a technical enum for the explicitly requested future auth flows.

- UserRole: CUSTOMER, ADMIN
- UserStatus: ACTIVE, LOCKED
- AuthChallengePurpose: EMAIL_VERIFICATION, PASSWORD_RESET, DEVICE_PAIRING
- FacebookConnectionType: META_OAUTH, MANUAL_PROFILE
- FacebookAccountStatus: CONNECTED, DISCONNECTED, EXPIRED, ERROR, UNVERIFIED
- PostStatus: DRAFT, SAVED
- MediaType: IMAGE, VIDEO
- MediaStatus: PENDING, READY, FAILED
- TaskTargetType: GROUP, PAGE
- TaskExecutionMode: MANUAL_GROUP, META_PAGE_API
- TaskStatus: SCHEDULED, QUEUED, RUNNING, WAITING_CONFIRMATION, PAUSED, COMPLETED, PARTIAL_FAILED, FAILED, NEEDS_REVIEW, CANCELLED
- TaskItemStatus: PENDING, PROCESSING, WAITING_CONFIRMATION, SUCCESS, FAILED, NEEDS_REVIEW, CANCELLED
- ConfirmationType: USER, API
- BillingPeriod: MONTHLY, YEARLY
- SubscriptionStatus: ACTIVE, EXPIRED, CANCELLED
- PaymentOrderStatus: PENDING, PAID, FAILED, EXPIRED, CANCELLED
- PaymentMethod: BANK_TRANSFER, VIETQR

## User -> users

UI mapping: Auth / Admin users.

| Prisma / TypeScript field | SQL column | PostgreSQL type | Nullable | Default | Constraints / indexes | Description | Classification / API exposure |
|---|---|---|---|---|---|---|---|
| id | id | Uuid | no | dbgenerated("gen_random_uuid()") | users_pkey | Entity UUID primary identifier | PRIVATE / owner or authorized Admin DTO |
| displayName | display_name | text | no | none | users_name | display name | PRIVATE customer content / owner or authorized Admin projection |
| email | email | text | no | none | users_email_normalized, users_email_key | email | PRIVATE customer content / owner or authorized Admin projection |
| passwordHash | password_hash | text | no | none | users_password_hash | password hash | SECRET / never exposed |
| avatarUrl | avatar_url | text | yes | none | - | avatar url | PRIVATE customer content / owner or authorized Admin projection |
| role | role | UserRole | no | CUSTOMER | - | role | PRIVATE / owner or authorized Admin DTO |
| status | status | UserStatus | no | ACTIVE | - | Stored enum state; effective validity/aggregation needs service checks | PRIVATE / owner or authorized Admin DTO |
| emailVerifiedAt | email_verified_at | Timestamptz(3) | yes | none | - | Absolute UTC event timestamp | PRIVATE / owner or authorized Admin DTO |
| lastLoginAt | last_login_at | Timestamptz(3) | yes | none | - | Absolute UTC event timestamp | PRIVATE / owner or authorized Admin DTO |
| createdAt | created_at | Timestamptz(3) | no | now() | - | Absolute UTC event timestamp | PRIVATE / owner or authorized Admin DTO |
| updatedAt | updated_at | Timestamptz(3) | no | now() | - | Absolute UTC event timestamp | PRIVATE / owner or authorized Admin DTO |

## AuthSession -> auth_sessions

UI mapping: Auth backend only.

| Prisma / TypeScript field | SQL column | PostgreSQL type | Nullable | Default | Constraints / indexes | Description | Classification / API exposure |
|---|---|---|---|---|---|---|---|
| id | id | Uuid | no | dbgenerated("gen_random_uuid()") | auth_sessions_pkey, auth_sessions_user_id_fkey, auth_sessions_user_id_expires_at_idx | Entity UUID primary identifier | INTERNAL / backend only |
| userId | user_id | Uuid | no | none | auth_sessions_user_id_fkey, auth_sessions_user_id_expires_at_idx | Related entity UUID; see foreign key inventory | INTERNAL / backend only |
| refreshTokenHash | refresh_token_hash | text | no | none | auth_sessions_hash, auth_sessions_refresh_token_hash_key | refresh token hash | SECRET / never exposed |
| expiresAt | expires_at | Timestamptz(3) | no | none | auth_sessions_expiry, auth_sessions_user_id_expires_at_idx | Absolute UTC event timestamp | INTERNAL / backend only |
| revokedAt | revoked_at | Timestamptz(3) | yes | none | - | Absolute UTC event timestamp | INTERNAL / backend only |
| createdAt | created_at | Timestamptz(3) | no | now() | auth_sessions_expiry | Absolute UTC event timestamp | INTERNAL / backend only |

## AuthChallenge -> auth_challenges

UI mapping: Auth/device pairing backend only.

| Prisma / TypeScript field | SQL column | PostgreSQL type | Nullable | Default | Constraints / indexes | Description | Classification / API exposure |
|---|---|---|---|---|---|---|---|
| id | id | Uuid | no | dbgenerated("gen_random_uuid()") | auth_challenges_pkey, auth_challenges_user_id_fkey, auth_challenges_user_id_purpose_expires_at_idx | Entity UUID primary identifier | INTERNAL / backend only |
| userId | user_id | Uuid | no | none | auth_challenges_user_id_fkey, auth_challenges_user_id_purpose_expires_at_idx | Related entity UUID; see foreign key inventory | INTERNAL / backend only |
| purpose | purpose | AuthChallengePurpose | no | none | auth_challenges_user_id_purpose_expires_at_idx | purpose | INTERNAL / backend only |
| tokenHash | token_hash | text | no | none | auth_challenges_hash, auth_challenges_token_hash_key | token hash | SECRET / never exposed |
| expiresAt | expires_at | Timestamptz(3) | no | none | auth_challenges_expiry, auth_challenges_user_id_purpose_expires_at_idx | Absolute UTC event timestamp | INTERNAL / backend only |
| usedAt | used_at | Timestamptz(3) | yes | none | auth_challenges_expiry | Absolute UTC event timestamp | INTERNAL / backend only |
| createdAt | created_at | Timestamptz(3) | no | now() | auth_challenges_expiry | Absolute UTC event timestamp | INTERNAL / backend only |

## FacebookAccount -> facebook_accounts

UI mapping: Accounts / Composer.

| Prisma / TypeScript field | SQL column | PostgreSQL type | Nullable | Default | Constraints / indexes | Description | Classification / API exposure |
|---|---|---|---|---|---|---|---|
| id | id | Uuid | no | dbgenerated("gen_random_uuid()") | facebook_accounts_pkey, facebook_accounts_user_id_fkey, facebook_accounts_user_id_status_idx, facebook_accounts_id_user_id_key | Entity UUID primary identifier | PRIVATE / owner or authorized Admin DTO |
| userId | user_id | Uuid | no | none | facebook_accounts_user_id_fkey, facebook_accounts_user_id_status_idx, facebook_accounts_id_user_id_key | Related entity UUID; see foreign key inventory | PRIVATE / owner or authorized Admin DTO |
| facebookUid | facebook_uid | text | yes | none | - | facebook uid | PRIVATE / owner or authorized Admin DTO |
| displayName | display_name | text | no | none | - | display name | PRIVATE customer content / owner or authorized Admin projection |
| avatarUrl | avatar_url | text | yes | none | - | avatar url | PRIVATE customer content / owner or authorized Admin projection |
| connectionType | connection_type | FacebookConnectionType | no | none | accounts_manual_credential | connection type | PRIVATE / owner or authorized Admin DTO |
| status | status | FacebookAccountStatus | no | UNVERIFIED | accounts_manual_credential, facebook_accounts_user_id_status_idx | Stored enum state; effective validity/aggregation needs service checks | PRIVATE / owner or authorized Admin DTO |
| credentialEncrypted | credential_encrypted | text | yes | none | accounts_manual_credential | credential encrypted | SECRET / never exposed |
| lastConnectedAt | last_connected_at | Timestamptz(3) | yes | none | - | Absolute UTC event timestamp | PRIVATE / owner or authorized Admin DTO |
| createdAt | created_at | Timestamptz(3) | no | now() | - | Absolute UTC event timestamp | PRIVATE / owner or authorized Admin DTO |
| updatedAt | updated_at | Timestamptz(3) | no | now() | - | Absolute UTC event timestamp | PRIVATE / owner or authorized Admin DTO |

## FacebookPage -> facebook_pages

UI mapping: Accounts / Composer.

| Prisma / TypeScript field | SQL column | PostgreSQL type | Nullable | Default | Constraints / indexes | Description | Classification / API exposure |
|---|---|---|---|---|---|---|---|
| id | id | Uuid | no | dbgenerated("gen_random_uuid()") | facebook_pages_pkey, facebook_pages_user_id_fkey, facebook_pages_facebook_account_id_user_id_fkey, facebook_pages_facebook_account_id_user_id_idx, facebook_pages_id_user_id_key, facebook_pages_user_id_page_uid_key | Entity UUID primary identifier | PRIVATE / owner or authorized Admin DTO |
| userId | user_id | Uuid | no | none | facebook_pages_user_id_fkey, facebook_pages_facebook_account_id_user_id_fkey, facebook_pages_facebook_account_id_user_id_idx, facebook_pages_id_user_id_key, facebook_pages_user_id_page_uid_key | Related entity UUID; see foreign key inventory | PRIVATE / owner or authorized Admin DTO |
| facebookAccountId | facebook_account_id | Uuid | no | none | facebook_pages_facebook_account_id_user_id_fkey, facebook_pages_facebook_account_id_user_id_idx | Related entity UUID; see foreign key inventory | PRIVATE / owner or authorized Admin DTO |
| pageUid | page_uid | text | no | none | facebook_pages_user_id_page_uid_key | page uid | PRIVATE / owner or authorized Admin DTO |
| pageName | page_name | text | no | none | - | page name | PRIVATE / owner or authorized Admin DTO |
| avatarUrl | avatar_url | text | yes | none | - | avatar url | PRIVATE customer content / owner or authorized Admin projection |
| pageUrl | page_url | text | no | none | - | page url | PRIVATE / owner or authorized Admin DTO |
| canPublish | can_publish | boolean | no | false | pages_publish_credential | can publish | PRIVATE / owner or authorized Admin DTO |
| credentialEncrypted | credential_encrypted | text | yes | none | pages_publish_credential | credential encrypted | SECRET / never exposed |
| archivedAt | archived_at | Timestamptz(3) | yes | none | - | Technical integrity/lifecycle field; see CONTRACT_AUDIT | INTERNAL / excluded from public DTO |
| createdAt | created_at | Timestamptz(3) | no | now() | - | Absolute UTC event timestamp | PRIVATE / owner or authorized Admin DTO |
| updatedAt | updated_at | Timestamptz(3) | no | now() | - | Absolute UTC event timestamp | PRIVATE / owner or authorized Admin DTO |

## FacebookGroup -> groups

UI mapping: Composer / CSV.

| Prisma / TypeScript field | SQL column | PostgreSQL type | Nullable | Default | Constraints / indexes | Description | Classification / API exposure |
|---|---|---|---|---|---|---|---|
| id | id | Uuid | no | dbgenerated("gen_random_uuid()") | groups_pkey, groups_user_id_fkey, groups_uid, groups_user_id_group_name_idx, groups_id_user_id_key, groups_user_id_group_uid_key, groups_user_id_group_url_key | Entity UUID primary identifier | PRIVATE / owner or authorized Admin DTO |
| userId | user_id | Uuid | no | none | groups_user_id_fkey, groups_user_id_group_name_idx, groups_id_user_id_key, groups_user_id_group_uid_key, groups_user_id_group_url_key | Related entity UUID; see foreign key inventory | PRIVATE / owner or authorized Admin DTO |
| groupUid | group_uid | text | yes | none | groups_uid, groups_user_id_group_uid_key | group uid | PRIVATE / owner or authorized Admin DTO |
| groupName | group_name | text | no | none | groups_user_id_group_name_idx | group name | PRIVATE / owner or authorized Admin DTO |
| groupUrl | group_url | text | no | none | groups_user_id_group_url_key | group url | PRIVATE / owner or authorized Admin DTO |
| avatarUrl | avatar_url | text | yes | none | - | avatar url | PRIVATE customer content / owner or authorized Admin projection |
| memberCount | member_count | integer | yes | none | groups_member_count | member count | PRIVATE / owner or authorized Admin DTO |
| requiresApproval | requires_approval | boolean | yes | none | - | requires approval | PRIVATE / owner or authorized Admin DTO |
| notes | notes | text | yes | none | - | notes | PRIVATE customer content / owner or authorized Admin projection |
| archivedAt | archived_at | Timestamptz(3) | yes | none | - | Technical integrity/lifecycle field; see CONTRACT_AUDIT | INTERNAL / excluded from public DTO |
| createdAt | created_at | Timestamptz(3) | no | now() | - | Absolute UTC event timestamp | PRIVATE / owner or authorized Admin DTO |
| updatedAt | updated_at | Timestamptz(3) | no | now() | - | Absolute UTC event timestamp | PRIVATE / owner or authorized Admin DTO |

## GroupCollection -> group_collections

UI mapping: Composer collections.

| Prisma / TypeScript field | SQL column | PostgreSQL type | Nullable | Default | Constraints / indexes | Description | Classification / API exposure |
|---|---|---|---|---|---|---|---|
| id | id | Uuid | no | dbgenerated("gen_random_uuid()") | group_collections_pkey, group_collections_user_id_fkey, group_collections_user_id_created_at_idx, group_collections_id_user_id_key | Entity UUID primary identifier | PRIVATE / owner or authorized Admin DTO |
| userId | user_id | Uuid | no | none | group_collections_user_id_fkey, group_collections_user_id_created_at_idx, group_collections_id_user_id_key | Related entity UUID; see foreign key inventory | PRIVATE / owner or authorized Admin DTO |
| name | name | text | no | none | collections_name | name | PRIVATE / owner or authorized Admin DTO |
| createdAt | created_at | Timestamptz(3) | no | now() | group_collections_user_id_created_at_idx | Absolute UTC event timestamp | PRIVATE / owner or authorized Admin DTO |
| updatedAt | updated_at | Timestamptz(3) | no | now() | - | Absolute UTC event timestamp | PRIVATE / owner or authorized Admin DTO |

## GroupCollectionItem -> group_collection_items

UI mapping: Composer collections.

| Prisma / TypeScript field | SQL column | PostgreSQL type | Nullable | Default | Constraints / indexes | Description | Classification / API exposure |
|---|---|---|---|---|---|---|---|
| collectionId | collection_id | Uuid | no | none | group_collection_items_pkey, group_collection_items_collection_id_user_id_fkey | Related entity UUID; see foreign key inventory | PRIVATE / owner or authorized Admin DTO |
| groupId | group_id | Uuid | no | none | group_collection_items_pkey, group_collection_items_group_id_user_id_fkey, group_collection_items_group_id_user_id_idx | Related entity UUID; see foreign key inventory | PRIVATE / owner or authorized Admin DTO |
| userId | user_id | Uuid | no | none | group_collection_items_collection_id_user_id_fkey, group_collection_items_group_id_user_id_fkey, group_collection_items_group_id_user_id_idx | Technical integrity/lifecycle field; see CONTRACT_AUDIT | INTERNAL / excluded from public DTO |
| createdAt | created_at | Timestamptz(3) | no | now() | - | Absolute UTC event timestamp | PRIVATE / owner or authorized Admin DTO |

## Post -> posts

UI mapping: Composer drafts / saved posts.

| Prisma / TypeScript field | SQL column | PostgreSQL type | Nullable | Default | Constraints / indexes | Description | Classification / API exposure |
|---|---|---|---|---|---|---|---|
| id | id | Uuid | no | dbgenerated("gen_random_uuid()") | posts_pkey, posts_user_id_fkey, posts_user_id_status_created_at_idx, posts_id_user_id_key, posts_user_id_slot_number_key | Entity UUID primary identifier | PRIVATE / owner or authorized Admin DTO |
| userId | user_id | Uuid | no | none | posts_user_id_fkey, posts_user_id_status_created_at_idx, posts_id_user_id_key, posts_user_id_slot_number_key | Related entity UUID; see foreign key inventory | PRIVATE / owner or authorized Admin DTO |
| slotNumber | slot_number | integer | yes | none | posts_slot_shape, posts_user_id_slot_number_key | slot number | PRIVATE / owner or authorized Admin DTO |
| savedName | saved_name | text | yes | none | posts_slot_shape | saved name | PRIVATE / owner or authorized Admin DTO |
| content | content | text | no | "" | - | content | PRIVATE customer content / owner or authorized Admin projection |
| linkUrl | link_url | text | yes | none | - | link url | PRIVATE / owner or authorized Admin DTO |
| status | status | PostStatus | no | DRAFT | posts_slot_shape, posts_user_id_status_created_at_idx | Stored enum state; effective validity/aggregation needs service checks | PRIVATE / owner or authorized Admin DTO |
| createdAt | created_at | Timestamptz(3) | no | now() | posts_user_id_status_created_at_idx | Absolute UTC event timestamp | PRIVATE / owner or authorized Admin DTO |
| updatedAt | updated_at | Timestamptz(3) | no | now() | - | Absolute UTC event timestamp | PRIVATE / owner or authorized Admin DTO |

## MediaFile -> media_files

UI mapping: Composer media.

| Prisma / TypeScript field | SQL column | PostgreSQL type | Nullable | Default | Constraints / indexes | Description | Classification / API exposure |
|---|---|---|---|---|---|---|---|
| id | id | Uuid | no | dbgenerated("gen_random_uuid()") | media_files_pkey, media_files_user_id_fkey, media_files_user_id_created_at_idx, media_files_id_user_id_key | Entity UUID primary identifier | PRIVATE / owner or authorized Admin DTO |
| userId | user_id | Uuid | no | none | media_files_user_id_fkey, media_files_user_id_created_at_idx, media_files_id_user_id_key | Related entity UUID; see foreign key inventory | PRIVATE / owner or authorized Admin DTO |
| originalName | original_name | text | no | none | - | original name | PRIVATE / owner or authorized Admin DTO |
| storageKey | storage_key | text | no | none | media_files_storage_key_key | storage key | INTERNAL / excluded from public DTO |
| mimeType | mime_type | text | no | none | - | mime type | PRIVATE / owner or authorized Admin DTO |
| sizeBytes | size_bytes | bigint | no | none | media_files_size | File byte count; metadata only | PRIVATE / owner or authorized Admin DTO |
| mediaType | media_type | MediaType | no | none | - | media type | PRIVATE / owner or authorized Admin DTO |
| status | status | MediaStatus | no | PENDING | - | Stored enum state; effective validity/aggregation needs service checks | PRIVATE / owner or authorized Admin DTO |
| createdAt | created_at | Timestamptz(3) | no | now() | media_files_user_id_created_at_idx | Absolute UTC event timestamp | PRIVATE / owner or authorized Admin DTO |

## PostMedia -> post_media

UI mapping: Composer media.

| Prisma / TypeScript field | SQL column | PostgreSQL type | Nullable | Default | Constraints / indexes | Description | Classification / API exposure |
|---|---|---|---|---|---|---|---|
| postId | post_id | Uuid | no | none | post_media_pkey, post_media_post_id_user_id_fkey, post_media_post_id_sort_order_key | Related entity UUID; see foreign key inventory | PRIVATE / owner or authorized Admin DTO |
| mediaId | media_id | Uuid | no | none | post_media_pkey, post_media_media_id_user_id_fkey, post_media_media_id_user_id_idx | Related entity UUID; see foreign key inventory | PRIVATE / owner or authorized Admin DTO |
| userId | user_id | Uuid | no | none | post_media_post_id_user_id_fkey, post_media_media_id_user_id_fkey, post_media_media_id_user_id_idx | Technical integrity/lifecycle field; see CONTRACT_AUDIT | INTERNAL / excluded from public DTO |
| sortOrder | sort_order | integer | no | none | post_media_sort, post_media_post_id_sort_order_key | sort order | PRIVATE / owner or authorized Admin DTO |

## PublishingTask -> publishing_tasks

UI mapping: Dashboard / TaskDrawer.

| Prisma / TypeScript field | SQL column | PostgreSQL type | Nullable | Default | Constraints / indexes | Description | Classification / API exposure |
|---|---|---|---|---|---|---|---|
| id | id | Uuid | no | dbgenerated("gen_random_uuid()") | publishing_tasks_pkey, publishing_tasks_user_id_fkey, publishing_tasks_facebook_account_id_user_id_fkey, tasks_mode, tasks_idempotency_key, publishing_tasks_user_id_status_created_at_idx, publishing_tasks_facebook_account_id_user_id_idx, publishing_tasks_id_user_id_key, publishing_tasks_user_id_idempotency_key_key | Entity UUID primary identifier | PRIVATE / owner or authorized Admin DTO |
| userId | user_id | Uuid | no | none | publishing_tasks_user_id_fkey, publishing_tasks_facebook_account_id_user_id_fkey, publishing_tasks_user_id_status_created_at_idx, publishing_tasks_facebook_account_id_user_id_idx, publishing_tasks_id_user_id_key, publishing_tasks_user_id_idempotency_key_key | Related entity UUID; see foreign key inventory | PRIVATE / owner or authorized Admin DTO |
| facebookAccountId | facebook_account_id | Uuid | yes | none | publishing_tasks_facebook_account_id_user_id_fkey, tasks_mode, publishing_tasks_facebook_account_id_user_id_idx | Related entity UUID; see foreign key inventory | PRIVATE / owner or authorized Admin DTO |
| targetType | target_type | TaskTargetType | no | none | tasks_mode | target type | PRIVATE / owner or authorized Admin DTO |
| executionMode | execution_mode | TaskExecutionMode | no | none | tasks_mode | execution mode | PRIVATE / owner or authorized Admin DTO |
| scheduledAt | scheduled_at | Timestamptz(3) | yes | none | tasks_scheduled, publishing_tasks_status_scheduled_at_idx | Absolute UTC event timestamp | PRIVATE / owner or authorized Admin DTO |
| status | status | TaskStatus | no | QUEUED | tasks_scheduled, publishing_tasks_user_id_status_created_at_idx, publishing_tasks_status_scheduled_at_idx | Stored enum state; effective validity/aggregation needs service checks | PRIVATE / owner or authorized Admin DTO |
| idempotencyKey | idempotency_key | text | no | none | tasks_idempotency_key, publishing_tasks_user_id_idempotency_key_key | idempotency key | PRIVATE / owner or authorized Admin DTO |
| startedAt | started_at | Timestamptz(3) | yes | none | - | Absolute UTC event timestamp | PRIVATE / owner or authorized Admin DTO |
| finishedAt | finished_at | Timestamptz(3) | yes | none | - | Absolute UTC event timestamp | PRIVATE / owner or authorized Admin DTO |
| createdAt | created_at | Timestamptz(3) | no | now() | publishing_tasks_user_id_status_created_at_idx | Absolute UTC event timestamp | PRIVATE / owner or authorized Admin DTO |
| updatedAt | updated_at | Timestamptz(3) | no | now() | - | Absolute UTC event timestamp | PRIVATE / owner or authorized Admin DTO |

## PublishingTaskItem -> publishing_task_items

UI mapping: TaskDrawer / Extension preview.

| Prisma / TypeScript field | SQL column | PostgreSQL type | Nullable | Default | Constraints / indexes | Description | Classification / API exposure |
|---|---|---|---|---|---|---|---|
| id | id | Uuid | no | dbgenerated("gen_random_uuid()") | publishing_task_items_pkey, publishing_task_items_task_id_user_id_fkey, publishing_task_items_source_post_id_fkey, publishing_task_items_group_id_user_id_fkey, publishing_task_items_page_id_user_id_fkey, items_destination_xor, publishing_task_items_task_id_status_idx, publishing_task_items_source_post_id_idx, publishing_task_items_group_id_user_id_idx, publishing_task_items_page_id_user_id_idx, publishing_task_items_id_user_id_key | Entity UUID primary identifier | PRIVATE / owner or authorized Admin DTO |
| taskId | task_id | Uuid | no | none | publishing_task_items_task_id_user_id_fkey, publishing_task_items_task_id_status_idx | Related entity UUID; see foreign key inventory | PRIVATE / owner or authorized Admin DTO |
| userId | user_id | Uuid | no | none | publishing_task_items_task_id_user_id_fkey, publishing_task_items_group_id_user_id_fkey, publishing_task_items_page_id_user_id_fkey, publishing_task_items_group_id_user_id_idx, publishing_task_items_page_id_user_id_idx, publishing_task_items_id_user_id_key | Technical integrity/lifecycle field; see CONTRACT_AUDIT | INTERNAL / excluded from public DTO |
| sourcePostId | source_post_id | Uuid | yes | none | publishing_task_items_source_post_id_fkey, publishing_task_items_source_post_id_idx | Related entity UUID; see foreign key inventory | PRIVATE / owner or authorized Admin DTO |
| groupId | group_id | Uuid | yes | none | publishing_task_items_group_id_user_id_fkey, items_destination_xor, publishing_task_items_group_id_user_id_idx | Related entity UUID; see foreign key inventory | PRIVATE / owner or authorized Admin DTO |
| pageId | page_id | Uuid | yes | none | publishing_task_items_page_id_user_id_fkey, items_destination_xor, publishing_task_items_page_id_user_id_idx | Related entity UUID; see foreign key inventory | PRIVATE / owner or authorized Admin DTO |
| contentSnapshot | content_snapshot | text | no | none | - | content snapshot | PRIVATE customer content / owner or authorized Admin projection |
| linkSnapshot | link_snapshot | text | yes | none | - | link snapshot | PRIVATE customer content / owner or authorized Admin projection |
| destinationNameSnapshot | destination_name_snapshot | text | no | none | - | destination name snapshot | PRIVATE / owner or authorized Admin DTO |
| destinationUrlSnapshot | destination_url_snapshot | text | no | none | - | destination url snapshot | PRIVATE customer content / owner or authorized Admin projection |
| status | status | TaskItemStatus | no | PENDING | items_success_confirmation, publishing_task_items_task_id_status_idx | Stored enum state; effective validity/aggregation needs service checks | PRIVATE / owner or authorized Admin DTO |
| confirmationType | confirmation_type | ConfirmationType | yes | none | items_success_confirmation | confirmation type | PRIVATE / owner or authorized Admin DTO |
| resultPostUrl | result_post_url | text | yes | none | - | result post url | PRIVATE / owner or authorized Admin DTO |
| externalPostId | external_post_id | text | yes | none | - | Related entity UUID; see foreign key inventory | PRIVATE / owner or authorized Admin DTO |
| errorCode | error_code | text | yes | none | - | error code | PRIVATE / owner or authorized Admin DTO |
| errorMessage | error_message | text | yes | none | - | error message | PRIVATE / owner or authorized Admin DTO |
| attemptCount | attempt_count | integer | no | 0 | items_attempt_count | attempt count | PRIVATE / owner or authorized Admin DTO |
| startedAt | started_at | Timestamptz(3) | yes | none | - | Absolute UTC event timestamp | PRIVATE / owner or authorized Admin DTO |
| finishedAt | finished_at | Timestamptz(3) | yes | none | - | Absolute UTC event timestamp | PRIVATE / owner or authorized Admin DTO |
| createdAt | created_at | Timestamptz(3) | no | now() | - | Absolute UTC event timestamp | PRIVATE / owner or authorized Admin DTO |
| updatedAt | updated_at | Timestamptz(3) | no | now() | - | Absolute UTC event timestamp | PRIVATE / owner or authorized Admin DTO |

## TaskItemMedia -> task_item_media

UI mapping: TaskDrawer media.

| Prisma / TypeScript field | SQL column | PostgreSQL type | Nullable | Default | Constraints / indexes | Description | Classification / API exposure |
|---|---|---|---|---|---|---|---|
| taskItemId | task_item_id | Uuid | no | none | task_item_media_pkey, task_item_media_task_item_id_user_id_fkey, task_item_media_task_item_id_sort_order_key | Related entity UUID; see foreign key inventory | PRIVATE / owner or authorized Admin DTO |
| mediaId | media_id | Uuid | no | none | task_item_media_pkey, task_item_media_media_id_user_id_fkey, task_item_media_media_id_user_id_idx | Related entity UUID; see foreign key inventory | PRIVATE / owner or authorized Admin DTO |
| userId | user_id | Uuid | no | none | task_item_media_task_item_id_user_id_fkey, task_item_media_media_id_user_id_fkey, task_item_media_media_id_user_id_idx | Technical integrity/lifecycle field; see CONTRACT_AUDIT | INTERNAL / excluded from public DTO |
| sortOrder | sort_order | integer | no | none | task_item_media_sort, task_item_media_task_item_id_sort_order_key | sort order | PRIVATE / owner or authorized Admin DTO |

## ExtensionDevice -> extension_devices

UI mapping: Accounts / Extension preview.

| Prisma / TypeScript field | SQL column | PostgreSQL type | Nullable | Default | Constraints / indexes | Description | Classification / API exposure |
|---|---|---|---|---|---|---|---|
| id | id | Uuid | no | dbgenerated("gen_random_uuid()") | extension_devices_pkey, extension_devices_user_id_fkey, extension_devices_user_id_last_seen_at_idx | Entity UUID primary identifier | PRIVATE / owner or authorized Admin DTO |
| userId | user_id | Uuid | no | none | extension_devices_user_id_fkey, extension_devices_user_id_last_seen_at_idx | Related entity UUID; see foreign key inventory | PRIVATE / owner or authorized Admin DTO |
| deviceName | device_name | text | no | none | - | device name | PRIVATE / owner or authorized Admin DTO |
| extensionVersion | extension_version | text | no | none | - | extension version | PRIVATE / owner or authorized Admin DTO |
| deviceTokenHash | device_token_hash | text | no | none | extension_devices_hash, extension_devices_device_token_hash_key | device token hash | SECRET / never exposed |
| lastSeenAt | last_seen_at | Timestamptz(3) | yes | none | extension_devices_user_id_last_seen_at_idx | Absolute UTC event timestamp | PRIVATE / owner or authorized Admin DTO |
| revokedAt | revoked_at | Timestamptz(3) | yes | none | - | Absolute UTC event timestamp | PRIVATE / owner or authorized Admin DTO |
| createdAt | created_at | Timestamptz(3) | no | now() | - | Absolute UTC event timestamp | PRIVATE / owner or authorized Admin DTO |

## Plan -> plans

UI mapping: Pricing / Admin plans.

| Prisma / TypeScript field | SQL column | PostgreSQL type | Nullable | Default | Constraints / indexes | Description | Classification / API exposure |
|---|---|---|---|---|---|---|---|
| id | id | Uuid | no | dbgenerated("gen_random_uuid()") | plans_pkey | Entity UUID primary identifier | PUBLIC / approved plan DTO |
| name | name | text | no | none | - | name | PUBLIC / approved plan DTO |
| code | code | text | no | none | plans_code, plans_code_key | code | PUBLIC / approved plan DTO |
| monthlyPriceVnd | monthly_price_vnd | integer | no | none | plans_prices_quotas | monthly price vnd | PUBLIC / approved plan DTO |
| yearlyPriceVnd | yearly_price_vnd | integer | no | none | plans_prices_quotas | yearly price vnd | PUBLIC / approved plan DTO |
| maxFacebookAccounts | max_facebook_accounts | integer | no | none | plans_prices_quotas | max facebook accounts | PUBLIC / approved plan DTO |
| maxSavedGroups | max_saved_groups | integer | no | none | plans_prices_quotas | max saved groups | PUBLIC / approved plan DTO |
| maxScheduledTasks | max_scheduled_tasks | integer | no | none | plans_prices_quotas | max scheduled tasks | PUBLIC / approved plan DTO |
| isActive | is_active | boolean | no | true | - | is active | PUBLIC / approved plan DTO |
| createdAt | created_at | Timestamptz(3) | no | now() | - | Absolute UTC event timestamp | PUBLIC / approved plan DTO |
| updatedAt | updated_at | Timestamptz(3) | no | now() | - | Absolute UTC event timestamp | PUBLIC / approved plan DTO |

## Subscription -> subscriptions

UI mapping: Pricing / Admin users.

| Prisma / TypeScript field | SQL column | PostgreSQL type | Nullable | Default | Constraints / indexes | Description | Classification / API exposure |
|---|---|---|---|---|---|---|---|
| id | id | Uuid | no | dbgenerated("gen_random_uuid()") | subscriptions_pkey, subscriptions_user_id_fkey, subscriptions_plan_id_fkey, subscriptions_user_id_expires_at_idx, subscriptions_plan_id_idx, subscriptions_one_active | Entity UUID primary identifier | PRIVATE / owner or authorized Admin DTO |
| userId | user_id | Uuid | no | none | subscriptions_user_id_fkey, subscriptions_user_id_expires_at_idx, subscriptions_one_active | Related entity UUID; see foreign key inventory | PRIVATE / owner or authorized Admin DTO |
| planId | plan_id | Uuid | no | none | subscriptions_plan_id_fkey, subscriptions_plan_id_idx | Related entity UUID; see foreign key inventory | PRIVATE / owner or authorized Admin DTO |
| billingPeriod | billing_period | BillingPeriod | no | none | - | billing period | PRIVATE / owner or authorized Admin DTO |
| startsAt | starts_at | Timestamptz(3) | no | none | subscriptions_period | Absolute UTC event timestamp | PRIVATE / owner or authorized Admin DTO |
| expiresAt | expires_at | Timestamptz(3) | no | none | subscriptions_period, subscriptions_user_id_expires_at_idx | Absolute UTC event timestamp | PRIVATE / owner or authorized Admin DTO |
| status | status | SubscriptionStatus | no | none | - | Stored enum state; effective validity/aggregation needs service checks | PRIVATE / owner or authorized Admin DTO |
| createdAt | created_at | Timestamptz(3) | no | now() | - | Absolute UTC event timestamp | PRIVATE / owner or authorized Admin DTO |
| updatedAt | updated_at | Timestamptz(3) | no | now() | - | Absolute UTC event timestamp | PRIVATE / owner or authorized Admin DTO |

## PaymentOrder -> payment_orders

UI mapping: Pricing / Admin payments.

| Prisma / TypeScript field | SQL column | PostgreSQL type | Nullable | Default | Constraints / indexes | Description | Classification / API exposure |
|---|---|---|---|---|---|---|---|
| id | id | Uuid | no | dbgenerated("gen_random_uuid()") | payment_orders_pkey, payment_orders_user_id_fkey, payment_orders_plan_id_fkey, payment_paid, payment_applied, payment_orders_user_id_created_at_idx, payment_orders_plan_id_idx, payment_provider_once | Entity UUID primary identifier | PRIVATE / owner or authorized Admin DTO |
| userId | user_id | Uuid | no | none | payment_orders_user_id_fkey, payment_orders_user_id_created_at_idx | Related entity UUID; see foreign key inventory | PRIVATE / owner or authorized Admin DTO |
| planId | plan_id | Uuid | no | none | payment_orders_plan_id_fkey, payment_orders_plan_id_idx | Related entity UUID; see foreign key inventory | PRIVATE / owner or authorized Admin DTO |
| orderCode | order_code | text | no | none | payment_orders_order_code_key | order code | PRIVATE / owner or authorized Admin DTO |
| amountVnd | amount_vnd | integer | no | none | payment_amount | amount vnd | PRIVATE / owner or authorized Admin DTO |
| billingPeriod | billing_period | BillingPeriod | no | none | - | billing period | PRIVATE / owner or authorized Admin DTO |
| paymentMethod | payment_method | PaymentMethod | no | none | payment_provider_once | payment method | PRIVATE / owner or authorized Admin DTO |
| providerReference | provider_reference | text | yes | none | payment_provider_once | provider reference | PRIVATE / owner or authorized Admin DTO |
| status | status | PaymentOrderStatus | no | PENDING | payment_paid, payment_applied, payment_orders_status_created_at_idx | Stored enum state; effective validity/aggregation needs service checks | PRIVATE / owner or authorized Admin DTO |
| paidAt | paid_at | Timestamptz(3) | yes | none | payment_paid, payment_applied | Absolute UTC event timestamp | PRIVATE / owner or authorized Admin DTO |
| subscriptionAppliedAt | subscription_applied_at | Timestamptz(3) | yes | none | payment_applied | Technical integrity/lifecycle field; see CONTRACT_AUDIT | INTERNAL / excluded from public DTO |
| expiresAt | expires_at | Timestamptz(3) | no | none | - | Absolute UTC event timestamp | PRIVATE / owner or authorized Admin DTO |
| createdAt | created_at | Timestamptz(3) | no | now() | payment_orders_user_id_created_at_idx, payment_orders_status_created_at_idx | Absolute UTC event timestamp | PRIVATE / owner or authorized Admin DTO |
| updatedAt | updated_at | Timestamptz(3) | no | now() | - | Absolute UTC event timestamp | PRIVATE / owner or authorized Admin DTO |

## AuditLog -> audit_logs

UI mapping: Admin audit projection.

| Prisma / TypeScript field | SQL column | PostgreSQL type | Nullable | Default | Constraints / indexes | Description | Classification / API exposure |
|---|---|---|---|---|---|---|---|
| id | id | Uuid | no | dbgenerated("gen_random_uuid()") | audit_logs_pkey, audit_logs_actor_user_id_fkey, audit_logs_actor_user_id_created_at_idx | Entity UUID primary identifier | PRIVATE / owner or authorized Admin DTO |
| actorUserId | actor_user_id | Uuid | yes | none | audit_logs_actor_user_id_fkey, audit_logs_actor_user_id_created_at_idx | Related entity UUID; see foreign key inventory | PRIVATE / owner or authorized Admin DTO |
| action | action | text | no | none | - | action | PRIVATE / owner or authorized Admin DTO |
| entityType | entity_type | text | no | none | - | entity type | PRIVATE / owner or authorized Admin DTO |
| entityId | entity_id | Uuid | yes | none | - | Related entity UUID; see foreign key inventory | PRIVATE / owner or authorized Admin DTO |
| metadata | metadata | JsonB | no | "{}" | - | Allowlisted audit context; exclude secrets | PRIVATE / owner or authorized Admin DTO |
| createdAt | created_at | Timestamptz(3) | no | now() | audit_logs_actor_user_id_created_at_idx | Absolute UTC event timestamp | PRIVATE / owner or authorized Admin DTO |

## Phase 03 technical addition

AuthSession.familyId -> auth_sessions.family_id: UUID, NOT NULL, default gen_random_uuid(), internal-only refresh lineage identifier. Indexed with user_id; never exposed to UI. Rotation retains this identifier across replacement sessions so replay can revoke only the affected device family. See migration 202611270003_session_family and docs/backend/AUTHENTICATION.md.

## Full-stack technical additions (unapplied, not verified)

004 adds nullable publishing_task_items.lease_owner (text), lease_expires_at and lease_heartbeat_at (timestamptz(3)) for worker fencing/recovery; progress remains derived. 005 adds META_OAUTH_STATE purpose and extension_devices.token_expires_at (timestamptz(3), default now()+30 days). Nineteen tables retained. No migration executed.
