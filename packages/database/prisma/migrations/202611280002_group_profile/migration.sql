-- Associate saved Facebook groups with their owning FacebookAccount when known,
-- while preserving existing unassigned/manual groups and case-insensitive uniqueness.
DROP INDEX "groups_user_id_group_uid_key";
DROP INDEX "groups_user_id_group_url_key";

ALTER TABLE "groups" ADD COLUMN "facebook_account_id" UUID;
ALTER TABLE "groups" ADD CONSTRAINT "groups_facebook_account_id_user_id_fkey"
  FOREIGN KEY ("facebook_account_id", "user_id") REFERENCES "facebook_accounts"("id", "user_id")
  ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE INDEX "groups_facebook_account_id_user_id_idx" ON "groups"("facebook_account_id", "user_id");
CREATE UNIQUE INDEX "groups_user_id_facebook_account_id_group_uid_key" ON "groups"("user_id", "facebook_account_id", "group_uid");
CREATE UNIQUE INDEX "groups_user_id_facebook_account_id_group_url_key" ON "groups"("user_id", "facebook_account_id", "group_url");

CREATE UNIQUE INDEX "groups_unassigned_url" ON "groups"("user_id", lower("group_url")) WHERE "facebook_account_id" IS NULL;
CREATE UNIQUE INDEX "groups_unassigned_uid" ON "groups"("user_id", "group_uid") WHERE "facebook_account_id" IS NULL AND "group_uid" IS NOT NULL;
CREATE UNIQUE INDEX "groups_account_url_ci" ON "groups"("user_id", "facebook_account_id", lower("group_url")) WHERE "facebook_account_id" IS NOT NULL;
