-- These tables use the application's custom JWT/session authorization through
-- Prisma. They must not inherit Supabase Data API anonymous/authenticated grants.
-- The server database owner keeps access; no public RLS policies are introduced.
DO $$
DECLARE app_table TEXT;
BEGIN
  FOREACH app_table IN ARRAY ARRAY[
    'users', 'auth_sessions', 'auth_challenges', 'facebook_accounts',
    'facebook_pages', 'groups', 'group_collections', 'group_collection_items',
    'posts', 'media_files', 'post_media', 'publishing_tasks',
    'publishing_task_items', 'task_item_media', 'extension_devices',
    'plans', 'subscriptions', 'payment_orders', 'audit_logs', 'api_rate_limits'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', app_table);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', app_table);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', app_table);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE public._prisma_migrations FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE public._prisma_migrations FROM authenticated;
  END IF;
END $$;
