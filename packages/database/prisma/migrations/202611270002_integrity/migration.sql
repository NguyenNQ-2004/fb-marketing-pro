-- Prisma cannot express these CHECKs, partial indexes and relational triggers.
-- Never replace migrations with db push: that omits these integrity rules.
ALTER TABLE users ADD CONSTRAINT users_email_normalized CHECK (email = lower(btrim(email)) AND email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$');
ALTER TABLE users ADD CONSTRAINT users_password_hash CHECK (password_hash ~ '^\$(argon2id|2[aby]|scrypt)\$');
ALTER TABLE users ADD CONSTRAINT users_name CHECK (length(btrim(display_name)) >= 2);
ALTER TABLE auth_sessions ADD CONSTRAINT auth_sessions_expiry CHECK (expires_at > created_at);
ALTER TABLE auth_challenges ADD CONSTRAINT auth_challenges_expiry CHECK (expires_at > created_at AND (used_at IS NULL OR used_at >= created_at));
ALTER TABLE auth_sessions ADD CONSTRAINT auth_sessions_hash CHECK (refresh_token_hash ~ '^[a-f0-9]{64}$');
ALTER TABLE auth_challenges ADD CONSTRAINT auth_challenges_hash CHECK (token_hash ~ '^[a-f0-9]{64}$');
ALTER TABLE extension_devices ADD CONSTRAINT extension_devices_hash CHECK (device_token_hash ~ '^[a-f0-9]{64}$');
ALTER TABLE groups ADD CONSTRAINT groups_member_count CHECK (member_count IS NULL OR member_count >= 0);
ALTER TABLE groups ADD CONSTRAINT groups_uid CHECK (group_uid IS NULL OR group_uid ~ '^[0-9]+$');
ALTER TABLE group_collections ADD CONSTRAINT collections_name CHECK (length(btrim(name)) > 0);
ALTER TABLE posts ADD CONSTRAINT posts_slot_shape CHECK (
  (status = 'DRAFT' AND slot_number IS NOT NULL AND slot_number BETWEEN 1 AND 10) OR
  (status = 'SAVED' AND slot_number IS NULL AND saved_name IS NOT NULL AND length(btrim(saved_name)) > 0)
);
ALTER TABLE media_files ADD CONSTRAINT media_files_size CHECK (size_bytes >= 0 AND size_bytes <= 9007199254740991);
ALTER TABLE post_media ADD CONSTRAINT post_media_sort CHECK (sort_order >= 0);
ALTER TABLE task_item_media ADD CONSTRAINT task_item_media_sort CHECK (sort_order >= 0);
ALTER TABLE publishing_tasks ADD CONSTRAINT tasks_mode CHECK (
  (target_type = 'GROUP' AND execution_mode = 'MANUAL_GROUP') OR
  (target_type = 'PAGE' AND execution_mode = 'META_PAGE_API' AND facebook_account_id IS NOT NULL)
);
ALTER TABLE publishing_tasks ADD CONSTRAINT tasks_scheduled CHECK (status <> 'SCHEDULED' OR scheduled_at IS NOT NULL);
ALTER TABLE publishing_tasks ADD CONSTRAINT tasks_idempotency_key CHECK (length(btrim(idempotency_key)) > 0);
ALTER TABLE publishing_task_items ADD CONSTRAINT items_destination_xor CHECK ((group_id IS NULL) <> (page_id IS NULL));
ALTER TABLE publishing_task_items ADD CONSTRAINT items_attempt_count CHECK (attempt_count >= 0);
ALTER TABLE publishing_task_items ADD CONSTRAINT items_success_confirmation CHECK (status <> 'SUCCESS' OR confirmation_type IS NOT NULL);
ALTER TABLE plans ADD CONSTRAINT plans_prices_quotas CHECK (monthly_price_vnd >= 0 AND yearly_price_vnd >= 0 AND max_facebook_accounts >= 0 AND max_saved_groups >= 0 AND max_scheduled_tasks >= 0);
ALTER TABLE plans ADD CONSTRAINT plans_code CHECK (code = upper(btrim(code)) AND length(code) > 0);
ALTER TABLE subscriptions ADD CONSTRAINT subscriptions_period CHECK (expires_at > starts_at);
ALTER TABLE payment_orders ADD CONSTRAINT payment_amount CHECK (amount_vnd >= 0);
ALTER TABLE payment_orders ADD CONSTRAINT payment_paid CHECK ((status = 'PAID') = (paid_at IS NOT NULL));
ALTER TABLE payment_orders ADD CONSTRAINT payment_applied CHECK (subscription_applied_at IS NULL OR (status = 'PAID' AND paid_at IS NOT NULL));
ALTER TABLE facebook_accounts ADD CONSTRAINT accounts_manual_credential CHECK (connection_type <> 'MANUAL_PROFILE' OR (credential_encrypted IS NULL AND status IN ('UNVERIFIED', 'DISCONNECTED')));
ALTER TABLE facebook_pages ADD CONSTRAINT pages_publish_credential CHECK (NOT can_publish OR (credential_encrypted IS NOT NULL AND length(credential_encrypted) > 0));
CREATE UNIQUE INDEX subscriptions_one_active ON subscriptions(user_id) WHERE status = 'ACTIVE';
CREATE UNIQUE INDEX payment_provider_once ON payment_orders(payment_method, provider_reference) WHERE provider_reference IS NOT NULL;

CREATE FUNCTION normalize_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.email := lower(btrim(NEW.email));
  RETURN NEW;
END $$;
CREATE TRIGGER users_normalize BEFORE INSERT OR UPDATE OF email ON users FOR EACH ROW EXECUTE FUNCTION normalize_identity();

CREATE FUNCTION normalize_group_url() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parts text[];
BEGIN
  parts := regexp_match(btrim(NEW.group_url), '^(?:https?://)?(?:(?:www|m|mbasic|web)\.)?(?:facebook|fb)\.com/groups/([^/?#]+)', 'i');
  IF parts IS NULL THEN RAISE EXCEPTION 'Invalid Facebook group URL' USING ERRCODE = '23514'; END IF;
  NEW.group_url := 'https://www.facebook.com/groups/' || btrim(parts[1]);
  NEW.group_uid := nullif(btrim(NEW.group_uid), '');
  IF NEW.group_uid IS NULL AND parts[1] ~ '^[0-9]+$' THEN NEW.group_uid := parts[1]; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER groups_normalize BEFORE INSERT OR UPDATE OF group_url, group_uid ON groups FOR EACH ROW EXECUTE FUNCTION normalize_group_url();

CREATE FUNCTION immutable_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW)->'user_id') IS DISTINCT FROM (to_jsonb(OLD)->'user_id') OR
     (to_jsonb(NEW)->'id') IS DISTINCT FROM (to_jsonb(OLD)->'id') THEN
    RAISE EXCEPTION 'IDs and ownership are immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['users','auth_sessions','auth_challenges','facebook_accounts','facebook_pages','groups','group_collections','group_collection_items','posts','media_files','post_media','publishing_tasks','publishing_task_items','task_item_media','extension_devices','subscriptions','payment_orders'] LOOP
    EXECUTE format('CREATE TRIGGER immutable_owner BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION immutable_owner()', t);
  END LOOP;
END $$;

CREATE FUNCTION validate_task_item() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent publishing_tasks%ROWTYPE; source_owner uuid; page_account uuid;
BEGIN
  SELECT * INTO parent FROM publishing_tasks WHERE id = NEW.task_id FOR KEY SHARE;
  IF NOT FOUND OR parent.user_id <> NEW.user_id THEN RAISE EXCEPTION 'Task ownership mismatch' USING ERRCODE = '23514'; END IF;
  IF (parent.target_type = 'GROUP' AND NEW.group_id IS NULL) OR (parent.target_type = 'PAGE' AND NEW.page_id IS NULL) THEN
    RAISE EXCEPTION 'Destination does not match parent target type' USING ERRCODE = '23514';
  END IF;
  IF NEW.source_post_id IS NOT NULL THEN
    SELECT user_id INTO source_owner FROM posts WHERE id = NEW.source_post_id FOR KEY SHARE;
    IF source_owner IS DISTINCT FROM NEW.user_id THEN RAISE EXCEPTION 'Source post ownership mismatch' USING ERRCODE = '23514'; END IF;
  END IF;
  IF NEW.page_id IS NOT NULL THEN
    SELECT facebook_account_id INTO page_account FROM facebook_pages WHERE id = NEW.page_id FOR KEY SHARE;
    IF page_account IS DISTINCT FROM parent.facebook_account_id THEN RAISE EXCEPTION 'Page account mismatch' USING ERRCODE = '23514'; END IF;
  END IF;
  IF NEW.confirmation_type IS NOT NULL AND
     ((parent.execution_mode = 'MANUAL_GROUP' AND NEW.confirmation_type <> 'USER') OR
      (parent.execution_mode = 'META_PAGE_API' AND NEW.confirmation_type <> 'API')) THEN
    RAISE EXCEPTION 'Invalid confirmation type for execution mode' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND ROW(NEW.task_id,NEW.group_id,NEW.page_id,NEW.content_snapshot,NEW.link_snapshot,NEW.destination_name_snapshot,NEW.destination_url_snapshot)
    IS DISTINCT FROM ROW(OLD.task_id,OLD.group_id,OLD.page_id,OLD.content_snapshot,OLD.link_snapshot,OLD.destination_name_snapshot,OLD.destination_url_snapshot) THEN
    RAISE EXCEPTION 'Task snapshot is immutable' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.source_post_id IS DISTINCT FROM OLD.source_post_id AND NEW.source_post_id IS NOT NULL THEN
    RAISE EXCEPTION 'Source post reference may only be cleared' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER validate_task_item BEFORE INSERT OR UPDATE ON publishing_task_items FOR EACH ROW EXECUTE FUNCTION validate_task_item();

CREATE FUNCTION preserve_task_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.target_type,NEW.execution_mode,NEW.facebook_account_id,NEW.idempotency_key) IS DISTINCT FROM ROW(OLD.target_type,OLD.execution_mode,OLD.facebook_account_id,OLD.idempotency_key) THEN
    RAISE EXCEPTION 'Task execution identity is immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER preserve_task_identity BEFORE UPDATE ON publishing_tasks FOR EACH ROW EXECUTE FUNCTION preserve_task_identity();

CREATE FUNCTION deny_history_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Historical records are retained; mutation denied' USING ERRCODE = '23514'; END $$;
CREATE TRIGGER audit_append_only BEFORE UPDATE OR DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION deny_history_mutation();
CREATE TRIGGER audit_no_truncate BEFORE TRUNCATE ON audit_logs FOR EACH STATEMENT EXECUTE FUNCTION deny_history_mutation();
CREATE TRIGGER media_snapshot_immutable BEFORE UPDATE OR DELETE ON task_item_media FOR EACH ROW EXECUTE FUNCTION deny_history_mutation();
CREATE TRIGGER tasks_retained BEFORE DELETE ON publishing_tasks FOR EACH ROW EXECUTE FUNCTION deny_history_mutation();
CREATE TRIGGER items_retained BEFORE DELETE ON publishing_task_items FOR EACH ROW EXECUTE FUNCTION deny_history_mutation();
CREATE TRIGGER payments_retained BEFORE DELETE ON payment_orders FOR EACH ROW EXECUTE FUNCTION deny_history_mutation();

CREATE FUNCTION protect_media_metadata() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.storage_key, NEW.original_name, NEW.mime_type, NEW.size_bytes, NEW.media_type) IS DISTINCT FROM ROW(OLD.storage_key, OLD.original_name, OLD.mime_type, OLD.size_bytes, OLD.media_type) THEN
    RAISE EXCEPTION 'Media identity is immutable; upload a new media file' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER media_identity BEFORE UPDATE ON media_files FOR EACH ROW EXECUTE FUNCTION protect_media_metadata();

CREATE FUNCTION protect_payment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.user_id,NEW.plan_id,NEW.order_code,NEW.amount_vnd,NEW.billing_period,NEW.payment_method,NEW.expires_at) IS DISTINCT FROM
     ROW(OLD.user_id,OLD.plan_id,OLD.order_code,OLD.amount_vnd,OLD.billing_period,OLD.payment_method,OLD.expires_at) THEN
    RAISE EXCEPTION 'Payment quote is immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD.status = 'PAID' AND ROW(NEW.status,NEW.paid_at,NEW.provider_reference) IS DISTINCT FROM ROW(OLD.status,OLD.paid_at,OLD.provider_reference) THEN
    RAISE EXCEPTION 'Paid result is immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD.subscription_applied_at IS NOT NULL AND NEW.subscription_applied_at IS DISTINCT FROM OLD.subscription_applied_at THEN
    RAISE EXCEPTION 'Payment application cannot be cleared or changed' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER payment_immutable BEFORE UPDATE ON payment_orders FOR EACH ROW EXECUTE FUNCTION protect_payment();

CREATE FUNCTION sticky_revocation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.revoked_at IS NOT NULL AND (NEW.revoked_at IS DISTINCT FROM OLD.revoked_at OR NEW.last_seen_at IS DISTINCT FROM OLD.last_seen_at OR NEW.device_token_hash IS DISTINCT FROM OLD.device_token_hash) THEN
    RAISE EXCEPTION 'Revoked device cannot be reactivated by heartbeat' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER device_revocation BEFORE UPDATE ON extension_devices FOR EACH ROW EXECUTE FUNCTION sticky_revocation();
