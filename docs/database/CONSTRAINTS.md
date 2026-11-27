# Constraints and index inventory

Captured from migrated PostgreSQL 17.12 catalogs. The schema, initial migration and integrity migration are the managed source of truth. This inventory includes technical _prisma_migrations constraints.

## Primary keys, unique constraints, foreign keys and CHECK constraints

| Table | Name | Definition |
|---|---|---|
| _prisma_migrations | _prisma_migrations_pkey | `PRIMARY KEY (id)` |
| audit_logs | audit_logs_actor_user_id_fkey | `FOREIGN KEY (actor_user_id) REFERENCES users(id) ON UPDATE RESTRICT ON DELETE RESTRICT` |
| audit_logs | audit_logs_pkey | `PRIMARY KEY (id)` |
| auth_challenges | auth_challenges_expiry | `CHECK (((expires_at > created_at) AND ((used_at IS NULL) OR (used_at >= created_at))))` |
| auth_challenges | auth_challenges_hash | `CHECK ((token_hash ~ '^[a-f0-9]{64}$'::text))` |
| auth_challenges | auth_challenges_user_id_fkey | `FOREIGN KEY (user_id) REFERENCES users(id) ON UPDATE RESTRICT ON DELETE RESTRICT` |
| auth_challenges | auth_challenges_pkey | `PRIMARY KEY (id)` |
| auth_sessions | auth_sessions_expiry | `CHECK ((expires_at > created_at))` |
| auth_sessions | auth_sessions_hash | `CHECK ((refresh_token_hash ~ '^[a-f0-9]{64}$'::text))` |
| auth_sessions | auth_sessions_user_id_fkey | `FOREIGN KEY (user_id) REFERENCES users(id) ON UPDATE RESTRICT ON DELETE RESTRICT` |
| auth_sessions | auth_sessions_pkey | `PRIMARY KEY (id)` |
| extension_devices | extension_devices_hash | `CHECK ((device_token_hash ~ '^[a-f0-9]{64}$'::text))` |
| extension_devices | extension_devices_user_id_fkey | `FOREIGN KEY (user_id) REFERENCES users(id) ON UPDATE RESTRICT ON DELETE RESTRICT` |
| extension_devices | extension_devices_pkey | `PRIMARY KEY (id)` |
| facebook_accounts | accounts_manual_credential | `CHECK (((connection_type <> 'MANUAL_PROFILE'::"FacebookConnectionType") OR ((credential_encrypted IS NULL) AND (status = ANY (ARRAY['UNVERIFIED'::"FacebookAccountStatus", 'DISCONNECTED'::"FacebookAccountStatus"])))))` |
| facebook_accounts | facebook_accounts_user_id_fkey | `FOREIGN KEY (user_id) REFERENCES users(id) ON UPDATE RESTRICT ON DELETE RESTRICT` |
| facebook_accounts | facebook_accounts_pkey | `PRIMARY KEY (id)` |
| facebook_pages | pages_publish_credential | `CHECK (((NOT can_publish) OR ((credential_encrypted IS NOT NULL) AND (length(credential_encrypted) > 0))))` |
| facebook_pages | facebook_pages_facebook_account_id_user_id_fkey | `FOREIGN KEY (facebook_account_id, user_id) REFERENCES facebook_accounts(id, user_id) ON UPDATE RESTRICT ON DELETE RESTRICT` |
| facebook_pages | facebook_pages_user_id_fkey | `FOREIGN KEY (user_id) REFERENCES users(id) ON UPDATE RESTRICT ON DELETE RESTRICT` |
| facebook_pages | facebook_pages_pkey | `PRIMARY KEY (id)` |
| group_collection_items | group_collection_items_collection_id_user_id_fkey | `FOREIGN KEY (collection_id, user_id) REFERENCES group_collections(id, user_id) ON UPDATE RESTRICT ON DELETE CASCADE` |
| group_collection_items | group_collection_items_group_id_user_id_fkey | `FOREIGN KEY (group_id, user_id) REFERENCES groups(id, user_id) ON UPDATE RESTRICT ON DELETE CASCADE` |
| group_collection_items | group_collection_items_pkey | `PRIMARY KEY (collection_id, group_id)` |
| group_collections | collections_name | `CHECK ((length(btrim(name)) > 0))` |
| group_collections | group_collections_user_id_fkey | `FOREIGN KEY (user_id) REFERENCES users(id) ON UPDATE RESTRICT ON DELETE RESTRICT` |
| group_collections | group_collections_pkey | `PRIMARY KEY (id)` |
| groups | groups_member_count | `CHECK (((member_count IS NULL) OR (member_count >= 0)))` |
| groups | groups_uid | `CHECK (((group_uid IS NULL) OR (group_uid ~ '^[0-9]+$'::text)))` |
| groups | groups_user_id_fkey | `FOREIGN KEY (user_id) REFERENCES users(id) ON UPDATE RESTRICT ON DELETE RESTRICT` |
| groups | groups_pkey | `PRIMARY KEY (id)` |
| media_files | media_files_size | `CHECK (((size_bytes >= 0) AND (size_bytes <= '9007199254740991'::bigint)))` |
| media_files | media_files_user_id_fkey | `FOREIGN KEY (user_id) REFERENCES users(id) ON UPDATE RESTRICT ON DELETE RESTRICT` |
| media_files | media_files_pkey | `PRIMARY KEY (id)` |
| payment_orders | payment_amount | `CHECK ((amount_vnd >= 0))` |
| payment_orders | payment_applied | `CHECK (((subscription_applied_at IS NULL) OR ((status = 'PAID'::"PaymentOrderStatus") AND (paid_at IS NOT NULL))))` |
| payment_orders | payment_paid | `CHECK (((status = 'PAID'::"PaymentOrderStatus") = (paid_at IS NOT NULL)))` |
| payment_orders | payment_orders_plan_id_fkey | `FOREIGN KEY (plan_id) REFERENCES plans(id) ON UPDATE RESTRICT ON DELETE RESTRICT` |
| payment_orders | payment_orders_user_id_fkey | `FOREIGN KEY (user_id) REFERENCES users(id) ON UPDATE RESTRICT ON DELETE RESTRICT` |
| payment_orders | payment_orders_pkey | `PRIMARY KEY (id)` |
| plans | plans_code | `CHECK (((code = upper(btrim(code))) AND (length(code) > 0)))` |
| plans | plans_prices_quotas | `CHECK (((monthly_price_vnd >= 0) AND (yearly_price_vnd >= 0) AND (max_facebook_accounts >= 0) AND (max_saved_groups >= 0) AND (max_scheduled_tasks >= 0)))` |
| plans | plans_pkey | `PRIMARY KEY (id)` |
| post_media | post_media_sort | `CHECK ((sort_order >= 0))` |
| post_media | post_media_media_id_user_id_fkey | `FOREIGN KEY (media_id, user_id) REFERENCES media_files(id, user_id) ON UPDATE RESTRICT ON DELETE RESTRICT` |
| post_media | post_media_post_id_user_id_fkey | `FOREIGN KEY (post_id, user_id) REFERENCES posts(id, user_id) ON UPDATE RESTRICT ON DELETE CASCADE` |
| post_media | post_media_pkey | `PRIMARY KEY (post_id, media_id)` |
| posts | posts_slot_shape | `CHECK ((((status = 'DRAFT'::"PostStatus") AND (slot_number IS NOT NULL) AND ((slot_number >= 1) AND (slot_number <= 10))) OR ((status = 'SAVED'::"PostStatus") AND (slot_number IS NULL) AND (saved_name IS NOT NULL) AND (length(btrim(saved_name)) > 0))))` |
| posts | posts_user_id_fkey | `FOREIGN KEY (user_id) REFERENCES users(id) ON UPDATE RESTRICT ON DELETE RESTRICT` |
| posts | posts_pkey | `PRIMARY KEY (id)` |
| publishing_task_items | items_attempt_count | `CHECK ((attempt_count >= 0))` |
| publishing_task_items | items_destination_xor | `CHECK (((group_id IS NULL) <> (page_id IS NULL)))` |
| publishing_task_items | items_success_confirmation | `CHECK (((status <> 'SUCCESS'::"TaskItemStatus") OR (confirmation_type IS NOT NULL)))` |
| publishing_task_items | publishing_task_items_group_id_user_id_fkey | `FOREIGN KEY (group_id, user_id) REFERENCES groups(id, user_id) ON UPDATE RESTRICT ON DELETE RESTRICT` |
| publishing_task_items | publishing_task_items_page_id_user_id_fkey | `FOREIGN KEY (page_id, user_id) REFERENCES facebook_pages(id, user_id) ON UPDATE RESTRICT ON DELETE RESTRICT` |
| publishing_task_items | publishing_task_items_source_post_id_fkey | `FOREIGN KEY (source_post_id) REFERENCES posts(id) ON UPDATE RESTRICT ON DELETE SET NULL` |
| publishing_task_items | publishing_task_items_task_id_user_id_fkey | `FOREIGN KEY (task_id, user_id) REFERENCES publishing_tasks(id, user_id) ON UPDATE RESTRICT ON DELETE RESTRICT` |
| publishing_task_items | publishing_task_items_pkey | `PRIMARY KEY (id)` |
| publishing_tasks | tasks_idempotency_key | `CHECK ((length(btrim(idempotency_key)) > 0))` |
| publishing_tasks | tasks_mode | `CHECK ((((target_type = 'GROUP'::"TaskTargetType") AND (execution_mode = 'MANUAL_GROUP'::"TaskExecutionMode")) OR ((target_type = 'PAGE'::"TaskTargetType") AND (execution_mode = 'META_PAGE_API'::"TaskExecutionMode") AND (facebook_account_id IS NOT NULL))))` |
| publishing_tasks | tasks_scheduled | `CHECK (((status <> 'SCHEDULED'::"TaskStatus") OR (scheduled_at IS NOT NULL)))` |
| publishing_tasks | publishing_tasks_facebook_account_id_user_id_fkey | `FOREIGN KEY (facebook_account_id, user_id) REFERENCES facebook_accounts(id, user_id) ON UPDATE RESTRICT ON DELETE RESTRICT` |
| publishing_tasks | publishing_tasks_user_id_fkey | `FOREIGN KEY (user_id) REFERENCES users(id) ON UPDATE RESTRICT ON DELETE RESTRICT` |
| publishing_tasks | publishing_tasks_pkey | `PRIMARY KEY (id)` |
| subscriptions | subscriptions_period | `CHECK ((expires_at > starts_at))` |
| subscriptions | subscriptions_plan_id_fkey | `FOREIGN KEY (plan_id) REFERENCES plans(id) ON UPDATE RESTRICT ON DELETE RESTRICT` |
| subscriptions | subscriptions_user_id_fkey | `FOREIGN KEY (user_id) REFERENCES users(id) ON UPDATE RESTRICT ON DELETE RESTRICT` |
| subscriptions | subscriptions_pkey | `PRIMARY KEY (id)` |
| task_item_media | task_item_media_sort | `CHECK ((sort_order >= 0))` |
| task_item_media | task_item_media_media_id_user_id_fkey | `FOREIGN KEY (media_id, user_id) REFERENCES media_files(id, user_id) ON UPDATE RESTRICT ON DELETE RESTRICT` |
| task_item_media | task_item_media_task_item_id_user_id_fkey | `FOREIGN KEY (task_item_id, user_id) REFERENCES publishing_task_items(id, user_id) ON UPDATE RESTRICT ON DELETE RESTRICT` |
| task_item_media | task_item_media_pkey | `PRIMARY KEY (task_item_id, media_id)` |
| users | users_email_normalized | `CHECK (((email = lower(btrim(email))) AND (email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'::text)))` |
| users | users_name | `CHECK ((length(btrim(display_name)) >= 2))` |
| users | users_password_hash | `CHECK ((password_hash ~ '^\$(argon2id&#124;2[aby]&#124;scrypt)\$'::text))` |
| users | users_pkey | `PRIMARY KEY (id)` |

## Indexes (including partial unique indexes)

| Table | Name | Definition |
|---|---|---|
| _prisma_migrations | _prisma_migrations_pkey | `CREATE UNIQUE INDEX _prisma_migrations_pkey ON public._prisma_migrations USING btree (id)` |
| audit_logs | audit_logs_actor_user_id_created_at_idx | `CREATE INDEX audit_logs_actor_user_id_created_at_idx ON public.audit_logs USING btree (actor_user_id, created_at)` |
| audit_logs | audit_logs_pkey | `CREATE UNIQUE INDEX audit_logs_pkey ON public.audit_logs USING btree (id)` |
| auth_challenges | auth_challenges_pkey | `CREATE UNIQUE INDEX auth_challenges_pkey ON public.auth_challenges USING btree (id)` |
| auth_challenges | auth_challenges_token_hash_key | `CREATE UNIQUE INDEX auth_challenges_token_hash_key ON public.auth_challenges USING btree (token_hash)` |
| auth_challenges | auth_challenges_user_id_purpose_expires_at_idx | `CREATE INDEX auth_challenges_user_id_purpose_expires_at_idx ON public.auth_challenges USING btree (user_id, purpose, expires_at)` |
| auth_sessions | auth_sessions_pkey | `CREATE UNIQUE INDEX auth_sessions_pkey ON public.auth_sessions USING btree (id)` |
| auth_sessions | auth_sessions_refresh_token_hash_key | `CREATE UNIQUE INDEX auth_sessions_refresh_token_hash_key ON public.auth_sessions USING btree (refresh_token_hash)` |
| auth_sessions | auth_sessions_user_id_expires_at_idx | `CREATE INDEX auth_sessions_user_id_expires_at_idx ON public.auth_sessions USING btree (user_id, expires_at)` |
| extension_devices | extension_devices_device_token_hash_key | `CREATE UNIQUE INDEX extension_devices_device_token_hash_key ON public.extension_devices USING btree (device_token_hash)` |
| extension_devices | extension_devices_pkey | `CREATE UNIQUE INDEX extension_devices_pkey ON public.extension_devices USING btree (id)` |
| extension_devices | extension_devices_user_id_last_seen_at_idx | `CREATE INDEX extension_devices_user_id_last_seen_at_idx ON public.extension_devices USING btree (user_id, last_seen_at)` |
| facebook_accounts | facebook_accounts_id_user_id_key | `CREATE UNIQUE INDEX facebook_accounts_id_user_id_key ON public.facebook_accounts USING btree (id, user_id)` |
| facebook_accounts | facebook_accounts_pkey | `CREATE UNIQUE INDEX facebook_accounts_pkey ON public.facebook_accounts USING btree (id)` |
| facebook_accounts | facebook_accounts_user_id_status_idx | `CREATE INDEX facebook_accounts_user_id_status_idx ON public.facebook_accounts USING btree (user_id, status)` |
| facebook_pages | facebook_pages_facebook_account_id_user_id_idx | `CREATE INDEX facebook_pages_facebook_account_id_user_id_idx ON public.facebook_pages USING btree (facebook_account_id, user_id)` |
| facebook_pages | facebook_pages_id_user_id_key | `CREATE UNIQUE INDEX facebook_pages_id_user_id_key ON public.facebook_pages USING btree (id, user_id)` |
| facebook_pages | facebook_pages_pkey | `CREATE UNIQUE INDEX facebook_pages_pkey ON public.facebook_pages USING btree (id)` |
| facebook_pages | facebook_pages_user_id_page_uid_key | `CREATE UNIQUE INDEX facebook_pages_user_id_page_uid_key ON public.facebook_pages USING btree (user_id, page_uid)` |
| group_collection_items | group_collection_items_group_id_user_id_idx | `CREATE INDEX group_collection_items_group_id_user_id_idx ON public.group_collection_items USING btree (group_id, user_id)` |
| group_collection_items | group_collection_items_pkey | `CREATE UNIQUE INDEX group_collection_items_pkey ON public.group_collection_items USING btree (collection_id, group_id)` |
| group_collections | group_collections_id_user_id_key | `CREATE UNIQUE INDEX group_collections_id_user_id_key ON public.group_collections USING btree (id, user_id)` |
| group_collections | group_collections_pkey | `CREATE UNIQUE INDEX group_collections_pkey ON public.group_collections USING btree (id)` |
| group_collections | group_collections_user_id_created_at_idx | `CREATE INDEX group_collections_user_id_created_at_idx ON public.group_collections USING btree (user_id, created_at)` |
| groups | groups_id_user_id_key | `CREATE UNIQUE INDEX groups_id_user_id_key ON public.groups USING btree (id, user_id)` |
| groups | groups_pkey | `CREATE UNIQUE INDEX groups_pkey ON public.groups USING btree (id)` |
| groups | groups_user_id_group_name_idx | `CREATE INDEX groups_user_id_group_name_idx ON public.groups USING btree (user_id, group_name)` |
| groups | groups_user_id_group_uid_key | `CREATE UNIQUE INDEX groups_user_id_group_uid_key ON public.groups USING btree (user_id, group_uid)` |
| groups | groups_user_id_group_url_key | `CREATE UNIQUE INDEX groups_user_id_group_url_key ON public.groups USING btree (user_id, group_url)` |
| media_files | media_files_id_user_id_key | `CREATE UNIQUE INDEX media_files_id_user_id_key ON public.media_files USING btree (id, user_id)` |
| media_files | media_files_pkey | `CREATE UNIQUE INDEX media_files_pkey ON public.media_files USING btree (id)` |
| media_files | media_files_storage_key_key | `CREATE UNIQUE INDEX media_files_storage_key_key ON public.media_files USING btree (storage_key)` |
| media_files | media_files_user_id_created_at_idx | `CREATE INDEX media_files_user_id_created_at_idx ON public.media_files USING btree (user_id, created_at)` |
| payment_orders | payment_orders_order_code_key | `CREATE UNIQUE INDEX payment_orders_order_code_key ON public.payment_orders USING btree (order_code)` |
| payment_orders | payment_orders_pkey | `CREATE UNIQUE INDEX payment_orders_pkey ON public.payment_orders USING btree (id)` |
| payment_orders | payment_orders_plan_id_idx | `CREATE INDEX payment_orders_plan_id_idx ON public.payment_orders USING btree (plan_id)` |
| payment_orders | payment_orders_status_created_at_idx | `CREATE INDEX payment_orders_status_created_at_idx ON public.payment_orders USING btree (status, created_at)` |
| payment_orders | payment_orders_user_id_created_at_idx | `CREATE INDEX payment_orders_user_id_created_at_idx ON public.payment_orders USING btree (user_id, created_at)` |
| payment_orders | payment_provider_once | `CREATE UNIQUE INDEX payment_provider_once ON public.payment_orders USING btree (payment_method, provider_reference) WHERE (provider_reference IS NOT NULL)` |
| plans | plans_code_key | `CREATE UNIQUE INDEX plans_code_key ON public.plans USING btree (code)` |
| plans | plans_pkey | `CREATE UNIQUE INDEX plans_pkey ON public.plans USING btree (id)` |
| post_media | post_media_media_id_user_id_idx | `CREATE INDEX post_media_media_id_user_id_idx ON public.post_media USING btree (media_id, user_id)` |
| post_media | post_media_pkey | `CREATE UNIQUE INDEX post_media_pkey ON public.post_media USING btree (post_id, media_id)` |
| post_media | post_media_post_id_sort_order_key | `CREATE UNIQUE INDEX post_media_post_id_sort_order_key ON public.post_media USING btree (post_id, sort_order)` |
| posts | posts_id_user_id_key | `CREATE UNIQUE INDEX posts_id_user_id_key ON public.posts USING btree (id, user_id)` |
| posts | posts_pkey | `CREATE UNIQUE INDEX posts_pkey ON public.posts USING btree (id)` |
| posts | posts_user_id_slot_number_key | `CREATE UNIQUE INDEX posts_user_id_slot_number_key ON public.posts USING btree (user_id, slot_number)` |
| posts | posts_user_id_status_created_at_idx | `CREATE INDEX posts_user_id_status_created_at_idx ON public.posts USING btree (user_id, status, created_at)` |
| publishing_task_items | publishing_task_items_group_id_user_id_idx | `CREATE INDEX publishing_task_items_group_id_user_id_idx ON public.publishing_task_items USING btree (group_id, user_id)` |
| publishing_task_items | publishing_task_items_id_user_id_key | `CREATE UNIQUE INDEX publishing_task_items_id_user_id_key ON public.publishing_task_items USING btree (id, user_id)` |
| publishing_task_items | publishing_task_items_page_id_user_id_idx | `CREATE INDEX publishing_task_items_page_id_user_id_idx ON public.publishing_task_items USING btree (page_id, user_id)` |
| publishing_task_items | publishing_task_items_pkey | `CREATE UNIQUE INDEX publishing_task_items_pkey ON public.publishing_task_items USING btree (id)` |
| publishing_task_items | publishing_task_items_source_post_id_idx | `CREATE INDEX publishing_task_items_source_post_id_idx ON public.publishing_task_items USING btree (source_post_id)` |
| publishing_task_items | publishing_task_items_task_id_status_idx | `CREATE INDEX publishing_task_items_task_id_status_idx ON public.publishing_task_items USING btree (task_id, status)` |
| publishing_tasks | publishing_tasks_facebook_account_id_user_id_idx | `CREATE INDEX publishing_tasks_facebook_account_id_user_id_idx ON public.publishing_tasks USING btree (facebook_account_id, user_id)` |
| publishing_tasks | publishing_tasks_id_user_id_key | `CREATE UNIQUE INDEX publishing_tasks_id_user_id_key ON public.publishing_tasks USING btree (id, user_id)` |
| publishing_tasks | publishing_tasks_pkey | `CREATE UNIQUE INDEX publishing_tasks_pkey ON public.publishing_tasks USING btree (id)` |
| publishing_tasks | publishing_tasks_status_scheduled_at_idx | `CREATE INDEX publishing_tasks_status_scheduled_at_idx ON public.publishing_tasks USING btree (status, scheduled_at)` |
| publishing_tasks | publishing_tasks_user_id_idempotency_key_key | `CREATE UNIQUE INDEX publishing_tasks_user_id_idempotency_key_key ON public.publishing_tasks USING btree (user_id, idempotency_key)` |
| publishing_tasks | publishing_tasks_user_id_status_created_at_idx | `CREATE INDEX publishing_tasks_user_id_status_created_at_idx ON public.publishing_tasks USING btree (user_id, status, created_at)` |
| subscriptions | subscriptions_one_active | `CREATE UNIQUE INDEX subscriptions_one_active ON public.subscriptions USING btree (user_id) WHERE (status = 'ACTIVE'::"SubscriptionStatus")` |
| subscriptions | subscriptions_pkey | `CREATE UNIQUE INDEX subscriptions_pkey ON public.subscriptions USING btree (id)` |
| subscriptions | subscriptions_plan_id_idx | `CREATE INDEX subscriptions_plan_id_idx ON public.subscriptions USING btree (plan_id)` |
| subscriptions | subscriptions_user_id_expires_at_idx | `CREATE INDEX subscriptions_user_id_expires_at_idx ON public.subscriptions USING btree (user_id, expires_at)` |
| task_item_media | task_item_media_media_id_user_id_idx | `CREATE INDEX task_item_media_media_id_user_id_idx ON public.task_item_media USING btree (media_id, user_id)` |
| task_item_media | task_item_media_pkey | `CREATE UNIQUE INDEX task_item_media_pkey ON public.task_item_media USING btree (task_item_id, media_id)` |
| task_item_media | task_item_media_task_item_id_sort_order_key | `CREATE UNIQUE INDEX task_item_media_task_item_id_sort_order_key ON public.task_item_media USING btree (task_item_id, sort_order)` |
| users | users_email_key | `CREATE UNIQUE INDEX users_email_key ON public.users USING btree (email)` |
| users | users_pkey | `CREATE UNIQUE INDEX users_pkey ON public.users USING btree (id)` |

## Triggers

| Table | Name | Definition |
|---|---|---|
| audit_logs | audit_append_only | `CREATE TRIGGER audit_append_only BEFORE DELETE OR UPDATE ON public.audit_logs FOR EACH ROW EXECUTE FUNCTION deny_history_mutation()` |
| audit_logs | audit_no_truncate | `CREATE TRIGGER audit_no_truncate BEFORE TRUNCATE ON public.audit_logs FOR EACH STATEMENT EXECUTE FUNCTION deny_history_mutation()` |
| auth_challenges | immutable_owner | `CREATE TRIGGER immutable_owner BEFORE UPDATE ON public.auth_challenges FOR EACH ROW EXECUTE FUNCTION immutable_owner()` |
| auth_sessions | immutable_owner | `CREATE TRIGGER immutable_owner BEFORE UPDATE ON public.auth_sessions FOR EACH ROW EXECUTE FUNCTION immutable_owner()` |
| extension_devices | device_revocation | `CREATE TRIGGER device_revocation BEFORE UPDATE ON public.extension_devices FOR EACH ROW EXECUTE FUNCTION sticky_revocation()` |
| extension_devices | immutable_owner | `CREATE TRIGGER immutable_owner BEFORE UPDATE ON public.extension_devices FOR EACH ROW EXECUTE FUNCTION immutable_owner()` |
| facebook_accounts | immutable_owner | `CREATE TRIGGER immutable_owner BEFORE UPDATE ON public.facebook_accounts FOR EACH ROW EXECUTE FUNCTION immutable_owner()` |
| facebook_pages | immutable_owner | `CREATE TRIGGER immutable_owner BEFORE UPDATE ON public.facebook_pages FOR EACH ROW EXECUTE FUNCTION immutable_owner()` |
| group_collection_items | immutable_owner | `CREATE TRIGGER immutable_owner BEFORE UPDATE ON public.group_collection_items FOR EACH ROW EXECUTE FUNCTION immutable_owner()` |
| group_collections | immutable_owner | `CREATE TRIGGER immutable_owner BEFORE UPDATE ON public.group_collections FOR EACH ROW EXECUTE FUNCTION immutable_owner()` |
| groups | groups_normalize | `CREATE TRIGGER groups_normalize BEFORE INSERT OR UPDATE OF group_url, group_uid ON public.groups FOR EACH ROW EXECUTE FUNCTION normalize_group_url()` |
| groups | immutable_owner | `CREATE TRIGGER immutable_owner BEFORE UPDATE ON public.groups FOR EACH ROW EXECUTE FUNCTION immutable_owner()` |
| media_files | immutable_owner | `CREATE TRIGGER immutable_owner BEFORE UPDATE ON public.media_files FOR EACH ROW EXECUTE FUNCTION immutable_owner()` |
| media_files | media_identity | `CREATE TRIGGER media_identity BEFORE UPDATE ON public.media_files FOR EACH ROW EXECUTE FUNCTION protect_media_metadata()` |
| payment_orders | immutable_owner | `CREATE TRIGGER immutable_owner BEFORE UPDATE ON public.payment_orders FOR EACH ROW EXECUTE FUNCTION immutable_owner()` |
| payment_orders | payment_immutable | `CREATE TRIGGER payment_immutable BEFORE UPDATE ON public.payment_orders FOR EACH ROW EXECUTE FUNCTION protect_payment()` |
| payment_orders | payments_retained | `CREATE TRIGGER payments_retained BEFORE DELETE ON public.payment_orders FOR EACH ROW EXECUTE FUNCTION deny_history_mutation()` |
| post_media | immutable_owner | `CREATE TRIGGER immutable_owner BEFORE UPDATE ON public.post_media FOR EACH ROW EXECUTE FUNCTION immutable_owner()` |
| posts | immutable_owner | `CREATE TRIGGER immutable_owner BEFORE UPDATE ON public.posts FOR EACH ROW EXECUTE FUNCTION immutable_owner()` |
| publishing_task_items | immutable_owner | `CREATE TRIGGER immutable_owner BEFORE UPDATE ON public.publishing_task_items FOR EACH ROW EXECUTE FUNCTION immutable_owner()` |
| publishing_task_items | items_retained | `CREATE TRIGGER items_retained BEFORE DELETE ON public.publishing_task_items FOR EACH ROW EXECUTE FUNCTION deny_history_mutation()` |
| publishing_task_items | validate_task_item | `CREATE TRIGGER validate_task_item BEFORE INSERT OR UPDATE ON public.publishing_task_items FOR EACH ROW EXECUTE FUNCTION validate_task_item()` |
| publishing_tasks | immutable_owner | `CREATE TRIGGER immutable_owner BEFORE UPDATE ON public.publishing_tasks FOR EACH ROW EXECUTE FUNCTION immutable_owner()` |
| publishing_tasks | preserve_task_identity | `CREATE TRIGGER preserve_task_identity BEFORE UPDATE ON public.publishing_tasks FOR EACH ROW EXECUTE FUNCTION preserve_task_identity()` |
| publishing_tasks | tasks_retained | `CREATE TRIGGER tasks_retained BEFORE DELETE ON public.publishing_tasks FOR EACH ROW EXECUTE FUNCTION deny_history_mutation()` |
| subscriptions | immutable_owner | `CREATE TRIGGER immutable_owner BEFORE UPDATE ON public.subscriptions FOR EACH ROW EXECUTE FUNCTION immutable_owner()` |
| task_item_media | immutable_owner | `CREATE TRIGGER immutable_owner BEFORE UPDATE ON public.task_item_media FOR EACH ROW EXECUTE FUNCTION immutable_owner()` |
| task_item_media | media_snapshot_immutable | `CREATE TRIGGER media_snapshot_immutable BEFORE DELETE OR UPDATE ON public.task_item_media FOR EACH ROW EXECUTE FUNCTION deny_history_mutation()` |
| users | immutable_owner | `CREATE TRIGGER immutable_owner BEFORE UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION immutable_owner()` |
| users | users_normalize | `CREATE TRIGGER users_normalize BEFORE INSERT OR UPDATE OF email ON public.users FOR EACH ROW EXECUTE FUNCTION normalize_identity()` |

## Index strategy

Unique email supports normalized login. Account user/status supports account lists and active quota counts. Group user/UID and user/URL prevent duplicates; user/name supports ordered lists and prefix filtering (arbitrary substring search remains a future query/index decision). Collection user/createdAt supports lists. Post user/slotNumber locates 10 drafts; user/status/createdAt supports saved templates. Task user/status/createdAt serves dashboard filters, status/scheduledAt locates due work. Item task/status serves progress and selection. Subscription user/expiresAt serves validity lookup; partial ACTIVE uniqueness prevents concurrent conflicting records. Order user/createdAt and status/createdAt serve customer history and Admin payment queues. Device user/lastSeenAt serves device lists; audit actor/createdAt serves actor timeline. Relation reverse indexes support joins and FK delete checks; id/userId uniques provide composite ownership targets. Token/storage/order-code uniques support lookup/idempotency. No index on every field.

## Backend-only rules

See CONTRACT_AUDIT and TEST_REPORT deferred specifications. Authentication/authorization, quota locking, plan-change policy, content/media readiness, task aggregate state, transition guards, live Meta permission validation and payment webhook verification require services/transactions. Database shape constraints do not provide those services. Partial indexes, triggers and CHECK constraints are not fully represented by Prisma; db:drift checks Prisma-visible structure only. DB-27 checks custom object presence; behavior tests cover integrity and concurrency.

## Phase 03 incremental migration

202611270003_session_family adds auth_sessions.family_id UUID NOT NULL DEFAULT gen_random_uuid() and index auth_sessions_user_id_family_id_idx on (user_id, family_id). No existing constraint is removed or weakened; the catalog inventory above records the Phase 02 baseline. No new table is introduced.

## Queue/device additions (not applied or verified)

004 adds partial items_expired_lease index for PROCESSING items and lease_shape CHECK (owner/expiry both null or both nonnull). Conditional updates and task/user locks fence worker results. 005 adds purpose-specific OAuth state and bounded device expiry checked per request. Existing checks/triggers/history protections retained. DB-26 expects all five migration names. Above catalogs remain historical Phase 02 evidence.
