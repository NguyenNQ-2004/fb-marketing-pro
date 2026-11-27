-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('CUSTOMER', 'ADMIN');

-- CreateEnum
CREATE TYPE "UserStatus" AS ENUM ('ACTIVE', 'LOCKED');

-- CreateEnum
CREATE TYPE "AuthChallengePurpose" AS ENUM ('EMAIL_VERIFICATION', 'PASSWORD_RESET', 'DEVICE_PAIRING');

-- CreateEnum
CREATE TYPE "FacebookConnectionType" AS ENUM ('META_OAUTH', 'MANUAL_PROFILE');

-- CreateEnum
CREATE TYPE "FacebookAccountStatus" AS ENUM ('CONNECTED', 'DISCONNECTED', 'EXPIRED', 'ERROR', 'UNVERIFIED');

-- CreateEnum
CREATE TYPE "PostStatus" AS ENUM ('DRAFT', 'SAVED');

-- CreateEnum
CREATE TYPE "MediaType" AS ENUM ('IMAGE', 'VIDEO');

-- CreateEnum
CREATE TYPE "MediaStatus" AS ENUM ('PENDING', 'READY', 'FAILED');

-- CreateEnum
CREATE TYPE "TaskTargetType" AS ENUM ('GROUP', 'PAGE');

-- CreateEnum
CREATE TYPE "TaskExecutionMode" AS ENUM ('MANUAL_GROUP', 'META_PAGE_API');

-- CreateEnum
CREATE TYPE "TaskStatus" AS ENUM ('SCHEDULED', 'QUEUED', 'RUNNING', 'WAITING_CONFIRMATION', 'PAUSED', 'COMPLETED', 'PARTIAL_FAILED', 'FAILED', 'NEEDS_REVIEW', 'CANCELLED');

-- CreateEnum
CREATE TYPE "TaskItemStatus" AS ENUM ('PENDING', 'PROCESSING', 'WAITING_CONFIRMATION', 'SUCCESS', 'FAILED', 'NEEDS_REVIEW', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ConfirmationType" AS ENUM ('USER', 'API');

-- CreateEnum
CREATE TYPE "BillingPeriod" AS ENUM ('MONTHLY', 'YEARLY');

-- CreateEnum
CREATE TYPE "SubscriptionStatus" AS ENUM ('ACTIVE', 'EXPIRED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PaymentOrderStatus" AS ENUM ('PENDING', 'PAID', 'FAILED', 'EXPIRED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('BANK_TRANSFER', 'VIETQR');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "display_name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "avatar_url" TEXT,
    "role" "UserRole" NOT NULL DEFAULT 'CUSTOMER',
    "status" "UserStatus" NOT NULL DEFAULT 'ACTIVE',
    "email_verified_at" TIMESTAMPTZ(3),
    "last_login_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth_sessions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "refresh_token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "revoked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auth_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth_challenges" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "purpose" "AuthChallengePurpose" NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "used_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auth_challenges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "facebook_accounts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "facebook_uid" TEXT,
    "display_name" TEXT NOT NULL,
    "avatar_url" TEXT,
    "connection_type" "FacebookConnectionType" NOT NULL,
    "status" "FacebookAccountStatus" NOT NULL DEFAULT 'UNVERIFIED',
    "credential_encrypted" TEXT,
    "last_connected_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "facebook_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "facebook_pages" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "facebook_account_id" UUID NOT NULL,
    "page_uid" TEXT NOT NULL,
    "page_name" TEXT NOT NULL,
    "avatar_url" TEXT,
    "page_url" TEXT NOT NULL,
    "can_publish" BOOLEAN NOT NULL DEFAULT false,
    "credential_encrypted" TEXT,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "facebook_pages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "groups" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "group_uid" TEXT,
    "group_name" TEXT NOT NULL,
    "group_url" TEXT NOT NULL,
    "avatar_url" TEXT,
    "member_count" INTEGER,
    "requires_approval" BOOLEAN,
    "notes" TEXT,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "group_collections" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "group_collections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "group_collection_items" (
    "collection_id" UUID NOT NULL,
    "group_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "group_collection_items_pkey" PRIMARY KEY ("collection_id","group_id")
);

-- CreateTable
CREATE TABLE "posts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "slot_number" INTEGER,
    "saved_name" TEXT,
    "content" TEXT NOT NULL DEFAULT '',
    "link_url" TEXT,
    "status" "PostStatus" NOT NULL DEFAULT 'DRAFT',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "posts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_files" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "original_name" TEXT NOT NULL,
    "storage_key" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" BIGINT NOT NULL,
    "media_type" "MediaType" NOT NULL,
    "status" "MediaStatus" NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "post_media" (
    "post_id" UUID NOT NULL,
    "media_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "sort_order" INTEGER NOT NULL,

    CONSTRAINT "post_media_pkey" PRIMARY KEY ("post_id","media_id")
);

-- CreateTable
CREATE TABLE "publishing_tasks" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "facebook_account_id" UUID,
    "target_type" "TaskTargetType" NOT NULL,
    "execution_mode" "TaskExecutionMode" NOT NULL,
    "scheduled_at" TIMESTAMPTZ(3),
    "status" "TaskStatus" NOT NULL DEFAULT 'QUEUED',
    "idempotency_key" TEXT NOT NULL,
    "started_at" TIMESTAMPTZ(3),
    "finished_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "publishing_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "publishing_task_items" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "task_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "source_post_id" UUID,
    "group_id" UUID,
    "page_id" UUID,
    "content_snapshot" TEXT NOT NULL,
    "link_snapshot" TEXT,
    "destination_name_snapshot" TEXT NOT NULL,
    "destination_url_snapshot" TEXT NOT NULL,
    "status" "TaskItemStatus" NOT NULL DEFAULT 'PENDING',
    "confirmation_type" "ConfirmationType",
    "result_post_url" TEXT,
    "external_post_id" TEXT,
    "error_code" TEXT,
    "error_message" TEXT,
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "started_at" TIMESTAMPTZ(3),
    "finished_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "publishing_task_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "task_item_media" (
    "task_item_id" UUID NOT NULL,
    "media_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "sort_order" INTEGER NOT NULL,

    CONSTRAINT "task_item_media_pkey" PRIMARY KEY ("task_item_id","media_id")
);

-- CreateTable
CREATE TABLE "extension_devices" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "device_name" TEXT NOT NULL,
    "extension_version" TEXT NOT NULL,
    "device_token_hash" TEXT NOT NULL,
    "last_seen_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "extension_devices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plans" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "monthly_price_vnd" INTEGER NOT NULL,
    "yearly_price_vnd" INTEGER NOT NULL,
    "max_facebook_accounts" INTEGER NOT NULL,
    "max_saved_groups" INTEGER NOT NULL,
    "max_scheduled_tasks" INTEGER NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscriptions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "billing_period" "BillingPeriod" NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "status" "SubscriptionStatus" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_orders" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "order_code" TEXT NOT NULL,
    "amount_vnd" INTEGER NOT NULL,
    "billing_period" "BillingPeriod" NOT NULL,
    "payment_method" "PaymentMethod" NOT NULL,
    "provider_reference" TEXT,
    "status" "PaymentOrderStatus" NOT NULL DEFAULT 'PENDING',
    "paid_at" TIMESTAMPTZ(3),
    "subscription_applied_at" TIMESTAMPTZ(3),
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "actor_user_id" UUID,
    "action" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" UUID,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "auth_sessions_refresh_token_hash_key" ON "auth_sessions"("refresh_token_hash");

-- CreateIndex
CREATE INDEX "auth_sessions_user_id_expires_at_idx" ON "auth_sessions"("user_id", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "auth_challenges_token_hash_key" ON "auth_challenges"("token_hash");

-- CreateIndex
CREATE INDEX "auth_challenges_user_id_purpose_expires_at_idx" ON "auth_challenges"("user_id", "purpose", "expires_at");

-- CreateIndex
CREATE INDEX "facebook_accounts_user_id_status_idx" ON "facebook_accounts"("user_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "facebook_accounts_id_user_id_key" ON "facebook_accounts"("id", "user_id");

-- CreateIndex
CREATE INDEX "facebook_pages_facebook_account_id_user_id_idx" ON "facebook_pages"("facebook_account_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "facebook_pages_id_user_id_key" ON "facebook_pages"("id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "facebook_pages_user_id_page_uid_key" ON "facebook_pages"("user_id", "page_uid");

-- CreateIndex
CREATE INDEX "groups_user_id_group_name_idx" ON "groups"("user_id", "group_name");

-- CreateIndex
CREATE UNIQUE INDEX "groups_id_user_id_key" ON "groups"("id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "groups_user_id_group_uid_key" ON "groups"("user_id", "group_uid");

-- CreateIndex
CREATE UNIQUE INDEX "groups_user_id_group_url_key" ON "groups"("user_id", "group_url");

-- CreateIndex
CREATE INDEX "group_collections_user_id_created_at_idx" ON "group_collections"("user_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "group_collections_id_user_id_key" ON "group_collections"("id", "user_id");

-- CreateIndex
CREATE INDEX "group_collection_items_group_id_user_id_idx" ON "group_collection_items"("group_id", "user_id");

-- CreateIndex
CREATE INDEX "posts_user_id_status_created_at_idx" ON "posts"("user_id", "status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "posts_id_user_id_key" ON "posts"("id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "posts_user_id_slot_number_key" ON "posts"("user_id", "slot_number");

-- CreateIndex
CREATE UNIQUE INDEX "media_files_storage_key_key" ON "media_files"("storage_key");

-- CreateIndex
CREATE INDEX "media_files_user_id_created_at_idx" ON "media_files"("user_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "media_files_id_user_id_key" ON "media_files"("id", "user_id");

-- CreateIndex
CREATE INDEX "post_media_media_id_user_id_idx" ON "post_media"("media_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "post_media_post_id_sort_order_key" ON "post_media"("post_id", "sort_order");

-- CreateIndex
CREATE INDEX "publishing_tasks_user_id_status_created_at_idx" ON "publishing_tasks"("user_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "publishing_tasks_status_scheduled_at_idx" ON "publishing_tasks"("status", "scheduled_at");

-- CreateIndex
CREATE INDEX "publishing_tasks_facebook_account_id_user_id_idx" ON "publishing_tasks"("facebook_account_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "publishing_tasks_id_user_id_key" ON "publishing_tasks"("id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "publishing_tasks_user_id_idempotency_key_key" ON "publishing_tasks"("user_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "publishing_task_items_task_id_status_idx" ON "publishing_task_items"("task_id", "status");

-- CreateIndex
CREATE INDEX "publishing_task_items_source_post_id_idx" ON "publishing_task_items"("source_post_id");

-- CreateIndex
CREATE INDEX "publishing_task_items_group_id_user_id_idx" ON "publishing_task_items"("group_id", "user_id");

-- CreateIndex
CREATE INDEX "publishing_task_items_page_id_user_id_idx" ON "publishing_task_items"("page_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "publishing_task_items_id_user_id_key" ON "publishing_task_items"("id", "user_id");

-- CreateIndex
CREATE INDEX "task_item_media_media_id_user_id_idx" ON "task_item_media"("media_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "task_item_media_task_item_id_sort_order_key" ON "task_item_media"("task_item_id", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "extension_devices_device_token_hash_key" ON "extension_devices"("device_token_hash");

-- CreateIndex
CREATE INDEX "extension_devices_user_id_last_seen_at_idx" ON "extension_devices"("user_id", "last_seen_at");

-- CreateIndex
CREATE UNIQUE INDEX "plans_code_key" ON "plans"("code");

-- CreateIndex
CREATE INDEX "subscriptions_user_id_expires_at_idx" ON "subscriptions"("user_id", "expires_at");

-- CreateIndex
CREATE INDEX "subscriptions_plan_id_idx" ON "subscriptions"("plan_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_orders_order_code_key" ON "payment_orders"("order_code");

-- CreateIndex
CREATE INDEX "payment_orders_user_id_created_at_idx" ON "payment_orders"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "payment_orders_status_created_at_idx" ON "payment_orders"("status", "created_at");

-- CreateIndex
CREATE INDEX "payment_orders_plan_id_idx" ON "payment_orders"("plan_id");

-- CreateIndex
CREATE INDEX "audit_logs_actor_user_id_created_at_idx" ON "audit_logs"("actor_user_id", "created_at");

-- AddForeignKey
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "auth_challenges" ADD CONSTRAINT "auth_challenges_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "facebook_accounts" ADD CONSTRAINT "facebook_accounts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "facebook_pages" ADD CONSTRAINT "facebook_pages_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "facebook_pages" ADD CONSTRAINT "facebook_pages_facebook_account_id_user_id_fkey" FOREIGN KEY ("facebook_account_id", "user_id") REFERENCES "facebook_accounts"("id", "user_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "groups" ADD CONSTRAINT "groups_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "group_collections" ADD CONSTRAINT "group_collections_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "group_collection_items" ADD CONSTRAINT "group_collection_items_collection_id_user_id_fkey" FOREIGN KEY ("collection_id", "user_id") REFERENCES "group_collections"("id", "user_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "group_collection_items" ADD CONSTRAINT "group_collection_items_group_id_user_id_fkey" FOREIGN KEY ("group_id", "user_id") REFERENCES "groups"("id", "user_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "posts" ADD CONSTRAINT "posts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "media_files" ADD CONSTRAINT "media_files_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "post_media" ADD CONSTRAINT "post_media_post_id_user_id_fkey" FOREIGN KEY ("post_id", "user_id") REFERENCES "posts"("id", "user_id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "post_media" ADD CONSTRAINT "post_media_media_id_user_id_fkey" FOREIGN KEY ("media_id", "user_id") REFERENCES "media_files"("id", "user_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "publishing_tasks" ADD CONSTRAINT "publishing_tasks_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "publishing_tasks" ADD CONSTRAINT "publishing_tasks_facebook_account_id_user_id_fkey" FOREIGN KEY ("facebook_account_id", "user_id") REFERENCES "facebook_accounts"("id", "user_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "publishing_task_items" ADD CONSTRAINT "publishing_task_items_task_id_user_id_fkey" FOREIGN KEY ("task_id", "user_id") REFERENCES "publishing_tasks"("id", "user_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "publishing_task_items" ADD CONSTRAINT "publishing_task_items_source_post_id_fkey" FOREIGN KEY ("source_post_id") REFERENCES "posts"("id") ON DELETE SET NULL ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "publishing_task_items" ADD CONSTRAINT "publishing_task_items_group_id_user_id_fkey" FOREIGN KEY ("group_id", "user_id") REFERENCES "groups"("id", "user_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "publishing_task_items" ADD CONSTRAINT "publishing_task_items_page_id_user_id_fkey" FOREIGN KEY ("page_id", "user_id") REFERENCES "facebook_pages"("id", "user_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "task_item_media" ADD CONSTRAINT "task_item_media_task_item_id_user_id_fkey" FOREIGN KEY ("task_item_id", "user_id") REFERENCES "publishing_task_items"("id", "user_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "task_item_media" ADD CONSTRAINT "task_item_media_media_id_user_id_fkey" FOREIGN KEY ("media_id", "user_id") REFERENCES "media_files"("id", "user_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "extension_devices" ADD CONSTRAINT "extension_devices_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "plans"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payment_orders" ADD CONSTRAINT "payment_orders_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payment_orders" ADD CONSTRAINT "payment_orders_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "plans"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;
