-- Operational buckets for serverless API authentication/pairing throttling.
-- Additive only: no accepted business tables, history or custom checks change.
CREATE TABLE "api_rate_limits" (
  "key" TEXT PRIMARY KEY,
  "hits" INTEGER NOT NULL,
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "api_rate_limits_hits_check" CHECK ("hits" >= 0),
  CONSTRAINT "api_rate_limits_key_check" CHECK ("key" ~ '^[a-f0-9]{64}$')
);
CREATE INDEX "api_rate_limits_expires_at_idx" ON "api_rate_limits" ("expires_at");
ALTER TABLE "api_rate_limits" ENABLE ROW LEVEL SECURITY;
-- Migration also works on guarded local PostgreSQL without Supabase roles.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON "api_rate_limits" FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON "api_rate_limits" FROM authenticated;
  END IF;
END $$;
