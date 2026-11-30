-- Allow explicit server-initiated user cleanup of task history and disconnected Facebook profiles
-- via transaction-local `app.allow_task_cleanup = 'true'`, while preserving strict append-only audit logs,
-- payment records, and default immutability for all non-cleanup writes.

CREATE OR REPLACE FUNCTION deny_task_history_unless_cleanup() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('app.allow_task_cleanup', true) = 'true' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Historical records are retained; mutation denied' USING ERRCODE = '23514';
END $$;

DROP TRIGGER IF EXISTS media_snapshot_immutable ON task_item_media;
CREATE TRIGGER media_snapshot_immutable BEFORE UPDATE OR DELETE ON task_item_media FOR EACH ROW EXECUTE FUNCTION deny_task_history_unless_cleanup();

DROP TRIGGER IF EXISTS tasks_retained ON publishing_tasks;
CREATE TRIGGER tasks_retained BEFORE DELETE ON publishing_tasks FOR EACH ROW EXECUTE FUNCTION deny_task_history_unless_cleanup();

DROP TRIGGER IF EXISTS items_retained ON publishing_task_items;
CREATE TRIGGER items_retained BEFORE DELETE ON publishing_task_items FOR EACH ROW EXECUTE FUNCTION deny_task_history_unless_cleanup();

CREATE OR REPLACE FUNCTION preserve_task_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.target_type, NEW.execution_mode, NEW.idempotency_key) IS DISTINCT FROM ROW(OLD.target_type, OLD.execution_mode, OLD.idempotency_key) THEN
    RAISE EXCEPTION 'Task execution identity is immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.facebook_account_id IS DISTINCT FROM OLD.facebook_account_id THEN
    IF NOT (NEW.facebook_account_id IS NULL AND OLD.target_type = 'GROUP' AND current_setting('app.allow_task_cleanup', true) = 'true') THEN
      RAISE EXCEPTION 'Task execution identity is immutable' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION validate_task_item() RETURNS trigger LANGUAGE plpgsql AS $$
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
  IF TG_OP = 'UPDATE' AND ROW(NEW.task_id,NEW.page_id,NEW.content_snapshot,NEW.link_snapshot,NEW.destination_name_snapshot,NEW.destination_url_snapshot)
    IS DISTINCT FROM ROW(OLD.task_id,OLD.page_id,OLD.content_snapshot,OLD.link_snapshot,OLD.destination_name_snapshot,OLD.destination_url_snapshot) THEN
    RAISE EXCEPTION 'Task snapshot is immutable' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.group_id IS DISTINCT FROM OLD.group_id THEN
    IF NOT (NEW.group_id IS NOT NULL AND current_setting('app.allow_task_cleanup', true) = 'true') THEN
      RAISE EXCEPTION 'Task snapshot is immutable' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.source_post_id IS DISTINCT FROM OLD.source_post_id AND NEW.source_post_id IS NOT NULL THEN
    RAISE EXCEPTION 'Source post reference may only be cleared' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
