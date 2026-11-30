-- A technical refresh-token lineage enables replay revocation without storing plaintext.
-- Existing sessions receive independent families; no rows are reset or removed.
ALTER TABLE auth_sessions ADD COLUMN family_id UUID NOT NULL DEFAULT gen_random_uuid();
CREATE INDEX auth_sessions_user_id_family_id_idx ON auth_sessions(user_id, family_id);
