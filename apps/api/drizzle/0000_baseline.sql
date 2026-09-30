CREATE TABLE `admin_audit_log` (
	`id` text PRIMARY KEY NOT NULL,
	`actor_id` text,
	`action` text NOT NULL,
	`target_type` text NOT NULL,
	`target_id` text NOT NULL,
	`before` text,
	`after` text,
	`data` text DEFAULT '{}' NOT NULL,
	`ip` text,
	`user_agent` text,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `admin_audit_log_target_idx` ON `admin_audit_log` (`target_type`,`target_id`);--> statement-breakpoint
CREATE INDEX `admin_audit_log_created_idx` ON `admin_audit_log` (`created_at`);--> statement-breakpoint
CREATE INDEX `admin_audit_log_actor_idx` ON `admin_audit_log` (`actor_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `admin_audit_log_action_idx` ON `admin_audit_log` (`action`,`created_at`);--> statement-breakpoint
CREATE TABLE `admin_notes` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`author_id` text,
	`text` text NOT NULL,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`author_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "admin_notes_text_check" CHECK(length("admin_notes"."text") BETWEEN 1 AND 2000)
);
--> statement-breakpoint
CREATE INDEX `admin_notes_user_idx` ON `admin_notes` (`user_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `app_settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`updated_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `atomic_guard` (
	`ok` integer NOT NULL,
	CONSTRAINT "atomic_guard_failed" CHECK("atomic_guard"."ok" = 1)
);
--> statement-breakpoint
CREATE TABLE `auth_events` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text,
	`type` text NOT NULL,
	`ip` text,
	`user_agent` text,
	`device_label` text,
	`identifier_hash` text,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "auth_events_type_check" CHECK("auth_events"."type" IN ('login', 'login_failed', 'logout', 'refresh', 'password_reset', 'mfa_enabled', 'mfa_failed'))
);
--> statement-breakpoint
CREATE INDEX `auth_events_user_created_idx` ON `auth_events` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `auth_events_type_created_idx` ON `auth_events` (`type`,`created_at`);--> statement-breakpoint
CREATE TABLE `bonus_credits` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`cases` integer NOT NULL,
	`source` text NOT NULL,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "bonus_credits_cases_check" CHECK("bonus_credits"."cases" > 0)
);
--> statement-breakpoint
CREATE INDEX `bonus_credits_user_idx` ON `bonus_credits` (`user_id`);--> statement-breakpoint
CREATE TABLE `case_fingerprints` (
	`user_id` text NOT NULL,
	`case_uuid` text NOT NULL,
	`specialty` text,
	`case_type_index` integer,
	`status` text DEFAULT 'draft' NOT NULL,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`first_exported_at` integer,
	`last_exported_at` integer,
	`export_count` integer DEFAULT 0 NOT NULL,
	`formats` text DEFAULT '[]' NOT NULL,
	`photo_count` integer DEFAULT 0 NOT NULL,
	`slide_count` integer DEFAULT 0 NOT NULL,
	`deleted_at` integer,
	`updated_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	PRIMARY KEY(`user_id`, `case_uuid`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "case_fingerprints_status_check" CHECK("case_fingerprints"."status" IN ('draft', 'active', 'completed', 'archived'))
);
--> statement-breakpoint
CREATE INDEX `case_fingerprints_specialty_idx` ON `case_fingerprints` (`specialty`);--> statement-breakpoint
CREATE TABLE `content_drafts` (
	`id` text PRIMARY KEY DEFAULT 'main' NOT NULL,
	`doc` text NOT NULL,
	`updated_by` text,
	`updated_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `content_versions` (
	`version` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`doc` text NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`published_by` text,
	`published_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`is_rollback_of` integer,
	FOREIGN KEY (`published_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "content_versions_note_check" CHECK(length("content_versions"."note") <= 300),
	CONSTRAINT "content_versions_rollback_check" CHECK("content_versions"."is_rollback_of" IS NULL OR "content_versions"."is_rollback_of" >= 1)
);
--> statement-breakpoint
CREATE TABLE `email_verifications` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `email_verifications_token_hash_unique` ON `email_verifications` (`token_hash`);--> statement-breakpoint
CREATE INDEX `email_verifications_user_id_idx` ON `email_verifications` (`user_id`);--> statement-breakpoint
CREATE TABLE `files` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_user_id` text NOT NULL,
	`purpose` text NOT NULL,
	`mime` text NOT NULL,
	`size` integer NOT NULL,
	`sha256` text NOT NULL,
	`storage_key` text NOT NULL,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "files_purpose_check" CHECK("files"."purpose" IN ('receipt', 'qr')),
	CONSTRAINT "files_size_check" CHECK("files"."size" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `files_storage_key_unique` ON `files` (`storage_key`);--> statement-breakpoint
CREATE INDEX `files_owner_idx` ON `files` (`owner_user_id`);--> statement-breakpoint
CREATE TABLE `notifications` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`type` text NOT NULL,
	`data` text NOT NULL,
	`read_at` integer,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "notifications_type_check" CHECK("notifications"."type" IN ('payment_request_submitted', 'payment_approved', 'payment_rejected', 'subscription_expiring'))
);
--> statement-breakpoint
CREATE INDEX `notifications_user_read_idx` ON `notifications` (`user_id`,`read_at`);--> statement-breakpoint
CREATE TABLE `packs` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`name_en` text NOT NULL,
	`name_ar` text NOT NULL,
	`cases` integer NOT NULL,
	`price` integer NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`sort` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	CONSTRAINT "packs_cases_check" CHECK("packs"."cases" > 0),
	CONSTRAINT "packs_price_check" CHECK("packs"."price" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `packs_code_unique` ON `packs` (`code`);--> statement-breakpoint
CREATE TABLE `password_resets` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `password_resets_token_hash_unique` ON `password_resets` (`token_hash`);--> statement-breakpoint
CREATE INDEX `password_resets_user_id_idx` ON `password_resets` (`user_id`);--> statement-breakpoint
CREATE TABLE `payment_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`plan_id` text,
	`billing` text,
	`pack_id` text,
	`amount` integer NOT NULL,
	`method` text NOT NULL,
	`reference_code` text NOT NULL,
	`client_request_id` text,
	`sender_phone` text NOT NULL,
	`transaction_ref` text NOT NULL,
	`receipt_file_id` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`admin_note` text,
	`decided_by` text,
	`decided_at` integer,
	`current_plan_snapshot` text NOT NULL,
	`preview` text NOT NULL,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`plan_id`) REFERENCES `plans`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`pack_id`) REFERENCES `packs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`receipt_file_id`) REFERENCES `files`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`decided_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "payment_requests_kind_check" CHECK("payment_requests"."kind" IN ('plan', 'pack')),
	CONSTRAINT "payment_requests_billing_check" CHECK("payment_requests"."billing" IS NULL OR "payment_requests"."billing" IN ('monthly', 'yearly')),
	CONSTRAINT "payment_requests_method_check" CHECK("payment_requests"."method" IN ('instapay', 'vodafone_cash')),
	CONSTRAINT "payment_requests_status_check" CHECK("payment_requests"."status" IN ('pending', 'approved', 'rejected', 'cancelled')),
	CONSTRAINT "payment_requests_amount_check" CHECK("payment_requests"."amount" >= 0),
	CONSTRAINT "payment_requests_transaction_ref_check" CHECK(length("payment_requests"."transaction_ref") BETWEEN 1 AND 64),
	CONSTRAINT "payment_requests_target_check" CHECK(("payment_requests"."kind" = 'plan' AND "payment_requests"."plan_id" IS NOT NULL AND "payment_requests"."billing" IS NOT NULL AND "payment_requests"."pack_id" IS NULL) OR ("payment_requests"."kind" = 'pack' AND "payment_requests"."pack_id" IS NOT NULL AND "payment_requests"."plan_id" IS NULL AND "payment_requests"."billing" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `payment_requests_reference_code_unique` ON `payment_requests` (`reference_code`);--> statement-breakpoint
CREATE UNIQUE INDEX `payment_requests_user_client_request_unique` ON `payment_requests` (`user_id`,`client_request_id`);--> statement-breakpoint
CREATE INDEX `payment_requests_status_created_idx` ON `payment_requests` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `payment_requests_user_created_idx` ON `payment_requests` (`user_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `plans` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`name_en` text NOT NULL,
	`name_ar` text NOT NULL,
	`desc_en` text DEFAULT '' NOT NULL,
	`desc_ar` text DEFAULT '' NOT NULL,
	`price_monthly` integer NOT NULL,
	`price_yearly` integer NOT NULL,
	`cases_per_month` integer,
	`features` text NOT NULL,
	`badge` text,
	`sort` integer DEFAULT 0 NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	CONSTRAINT "plans_price_monthly_check" CHECK("plans"."price_monthly" >= 0),
	CONSTRAINT "plans_price_yearly_check" CHECK("plans"."price_yearly" >= 0),
	CONSTRAINT "plans_cases_per_month_check" CHECK("plans"."cases_per_month" IS NULL OR "plans"."cases_per_month" > 0),
	CONSTRAINT "plans_badge_check" CHECK("plans"."badge" IS NULL OR "plans"."badge" IN ('popular'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `plans_code_unique` ON `plans` (`code`);--> statement-breakpoint
CREATE TABLE `quota_ledger` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`case_uuid` text NOT NULL,
	`event_id` text NOT NULL,
	`source` text NOT NULL,
	`period_start` integer,
	`counted_at` integer NOT NULL,
	`overage` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "quota_ledger_source_check" CHECK("quota_ledger"."source" IN ('trial', 'plan', 'bonus'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `quota_ledger_user_case_unique` ON `quota_ledger` (`user_id`,`case_uuid`);--> statement-breakpoint
CREATE INDEX `quota_ledger_user_counted_idx` ON `quota_ledger` (`user_id`,`counted_at`);--> statement-breakpoint
CREATE TABLE `role_permissions` (
	`role` text PRIMARY KEY NOT NULL,
	`permissions` text DEFAULT '[]' NOT NULL,
	`updated_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	CONSTRAINT "role_permissions_role_check" CHECK("role_permissions"."role" IN ('owner', 'manager', 'payments', 'support', 'content', 'marketing', 'viewer'))
);
--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`family_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`device_label` text,
	`user_agent` text,
	`ip` text,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`last_used_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`expires_at` integer NOT NULL,
	`revoked_at` integer,
	`replaced_by` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sessions_token_hash_unique` ON `sessions` (`token_hash`);--> statement-breakpoint
CREATE INDEX `sessions_user_id_idx` ON `sessions` (`user_id`);--> statement-breakpoint
CREATE INDEX `sessions_family_id_idx` ON `sessions` (`family_id`);--> statement-breakpoint
CREATE TABLE `staff_invites` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`name` text NOT NULL,
	`role` text NOT NULL,
	`token_hash` text NOT NULL,
	`expires_at` integer NOT NULL,
	`invited_by` text,
	`accepted_at` integer,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	FOREIGN KEY (`invited_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "staff_invites_role_check" CHECK("staff_invites"."role" IN ('owner', 'manager', 'payments', 'support', 'content', 'marketing', 'viewer'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `staff_invites_token_hash_unique` ON `staff_invites` (`token_hash`);--> statement-breakpoint
CREATE INDEX `staff_invites_email_idx` ON `staff_invites` (lower("email"));--> statement-breakpoint
CREATE TABLE `staff_recovery_codes` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`code_hash` text NOT NULL,
	`used_at` integer,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `staff_recovery_codes_user_idx` ON `staff_recovery_codes` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `staff_recovery_codes_hash_unique` ON `staff_recovery_codes` (`user_id`,`code_hash`);--> statement-breakpoint
CREATE TABLE `staff_totp` (
	`user_id` text PRIMARY KEY NOT NULL,
	`secret_enc` text NOT NULL,
	`enabled_at` integer,
	`last_used_step` integer,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `subscriptions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`plan_id` text NOT NULL,
	`billing` text NOT NULL,
	`status` text NOT NULL,
	`starts_at` integer NOT NULL,
	`ends_at` integer NOT NULL,
	`price_paid` integer NOT NULL,
	`extra_days` integer DEFAULT 0 NOT NULL,
	`source_request_id` text,
	`ended_reason` text,
	`source` text DEFAULT 'payment' NOT NULL,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`plan_id`) REFERENCES `plans`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`source_request_id`) REFERENCES `payment_requests`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "subscriptions_source_check" CHECK("subscriptions"."source" IN ('payment', 'admin')),
	CONSTRAINT "subscriptions_billing_check" CHECK("subscriptions"."billing" IN ('monthly', 'yearly')),
	CONSTRAINT "subscriptions_status_check" CHECK("subscriptions"."status" IN ('active', 'scheduled', 'expired', 'cancelled')),
	CONSTRAINT "subscriptions_price_paid_check" CHECK("subscriptions"."price_paid" >= 0),
	CONSTRAINT "subscriptions_extra_days_check" CHECK("subscriptions"."extra_days" >= 0),
	CONSTRAINT "subscriptions_dates_check" CHECK("subscriptions"."ends_at" >= "subscriptions"."starts_at")
);
--> statement-breakpoint
CREATE INDEX `subscriptions_user_starts_idx` ON `subscriptions` (`user_id`,`starts_at`);--> statement-breakpoint
CREATE INDEX `subscriptions_status_ends_idx` ON `subscriptions` (`status`,`ends_at`);--> statement-breakpoint
CREATE TABLE `usage_events` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`event_id` text NOT NULL,
	`type` text NOT NULL,
	`occurred_at` integer NOT NULL,
	`received_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`device_id` text NOT NULL,
	`data` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "usage_events_type_check" CHECK("usage_events"."type" IN ('app_opened', 'case_created', 'case_exported', 'case_counted', 'case_deleted', 'case_status_changed', 'feature_used'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `usage_events_user_event_unique` ON `usage_events` (`user_id`,`event_id`);--> statement-breakpoint
CREATE INDEX `usage_events_user_occurred_idx` ON `usage_events` (`user_id`,`occurred_at`);--> statement-breakpoint
CREATE INDEX `usage_events_type_occurred_idx` ON `usage_events` (`type`,`occurred_at`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`phone` text NOT NULL,
	`password_hash` text NOT NULL,
	`role` text DEFAULT 'user' NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`email_verified_at` integer,
	`last_login_at` integer,
	`governorate` text,
	`city` text,
	`main_specialty` text,
	`clinic_type` text,
	`marketing_opt_in` integer DEFAULT true NOT NULL,
	`trial_limit_override` integer,
	`suspended_reason` text,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	CONSTRAINT "users_role_check" CHECK("users"."role" IN ('user', 'owner', 'manager', 'payments', 'support', 'content', 'marketing', 'viewer')),
	CONSTRAINT "users_status_check" CHECK("users"."status" IN ('active', 'suspended')),
	CONSTRAINT "users_governorate_check" CHECK("users"."governorate" IS NULL OR "users"."governorate" IN ('cairo', 'giza', 'alexandria', 'dakahlia', 'red_sea', 'beheira', 'fayoum', 'gharbia', 'ismailia', 'menofia', 'minya', 'qaliubiya', 'new_valley', 'suez', 'aswan', 'assiut', 'beni_suef', 'port_said', 'damietta', 'sharkia', 'south_sinai', 'kafr_el_sheikh', 'matrouh', 'luxor', 'qena', 'north_sinai', 'sohag', 'other')),
	CONSTRAINT "users_clinic_type_check" CHECK("users"."clinic_type" IS NULL OR "users"."clinic_type" IN ('private', 'center', 'hospital', 'university', 'other')),
	CONSTRAINT "users_trial_limit_override_check" CHECK("users"."trial_limit_override" IS NULL OR "users"."trial_limit_override" > 0),
	CONSTRAINT "users_city_check" CHECK("users"."city" IS NULL OR length("users"."city") BETWEEN 1 AND 60)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_unique` ON `users` (`email`);--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_lower_unique` ON `users` (lower("email"));--> statement-breakpoint
CREATE UNIQUE INDEX `users_phone_unique` ON `users` (`phone`);--> statement-breakpoint
CREATE INDEX `users_created_idx` ON `users` (`created_at`);