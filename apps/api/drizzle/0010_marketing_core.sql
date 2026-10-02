CREATE TABLE `automation_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`enabled` integer DEFAULT false NOT NULL,
	`segment_id` text,
	`builtin_id` text,
	`kind` text DEFAULT 'announcement' NOT NULL,
	`content` text NOT NULL,
	`gift_credits` integer DEFAULT 0 NOT NULL,
	`cooldown_days` integer DEFAULT 30 NOT NULL,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	FOREIGN KEY (`segment_id`) REFERENCES `segments`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "automation_rules_kind_check" CHECK("automation_rules"."kind" IN ('announcement', 'gift')),
	CONSTRAINT "automation_rules_gift_check" CHECK("automation_rules"."gift_credits" >= 0),
	CONSTRAINT "automation_rules_cooldown_check" CHECK("automation_rules"."cooldown_days" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `automation_rules_key_unique` ON `automation_rules` (`key`);--> statement-breakpoint
CREATE TABLE `campaign_deliveries` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`user_id` text NOT NULL,
	`delivered_at` integer NOT NULL,
	`seen_at` integer,
	`clicked_at` integer,
	`dismissed_at` integer,
	`gifted_at` integer,
	`gift_amount` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "campaign_deliveries_gift_amount_check" CHECK("campaign_deliveries"."gift_amount" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `campaign_deliveries_campaign_user_unique` ON `campaign_deliveries` (`campaign_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `campaign_deliveries_user_idx` ON `campaign_deliveries` (`user_id`,`campaign_id`);--> statement-breakpoint
CREATE TABLE `campaigns` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`segment_id` text,
	`content` text NOT NULL,
	`gift_credits` integer DEFAULT 0 NOT NULL,
	`max_recipients` integer,
	`starts_at` integer NOT NULL,
	`ends_at` integer,
	`created_by` text,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	FOREIGN KEY (`segment_id`) REFERENCES `segments`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "campaigns_kind_check" CHECK("campaigns"."kind" IN ('announcement', 'gift', 'email', 'whatsapp', 'autopilot')),
	CONSTRAINT "campaigns_status_check" CHECK("campaigns"."status" IN ('draft', 'active', 'paused', 'ended')),
	CONSTRAINT "campaigns_name_check" CHECK(length("campaigns"."name") BETWEEN 1 AND 80),
	CONSTRAINT "campaigns_gift_check" CHECK(("campaigns"."kind" <> 'gift' OR "campaigns"."gift_credits" > 0) AND ("campaigns"."kind" = 'gift' OR "campaigns"."gift_credits" = 0)),
	CONSTRAINT "campaigns_max_recipients_check" CHECK("campaigns"."max_recipients" IS NULL OR "campaigns"."max_recipients" > 0),
	CONSTRAINT "campaigns_dates_check" CHECK("campaigns"."ends_at" IS NULL OR "campaigns"."ends_at" > "campaigns"."starts_at")
);
--> statement-breakpoint
CREATE INDEX `campaigns_status_starts_idx` ON `campaigns` (`status`,`starts_at`);--> statement-breakpoint
CREATE INDEX `campaigns_segment_idx` ON `campaigns` (`segment_id`);--> statement-breakpoint
CREATE TABLE `segments` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`rule` text NOT NULL,
	`builtin_id` text,
	`created_by` text,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "segments_name_check" CHECK(length("segments"."name") BETWEEN 1 AND 80),
	CONSTRAINT "segments_description_check" CHECK("segments"."description" IS NULL OR length("segments"."description") <= 300)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `segments_builtin_unique` ON `segments` (`builtin_id`) WHERE "segments"."builtin_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `segments_deleted_idx` ON `segments` (`deleted_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `wallet_ledger_campaign_gift_unique` ON `wallet_ledger` (`user_id`,`reason`) WHERE "wallet_ledger"."kind" = 'bonus' AND "wallet_ledger"."reason" LIKE 'campaign:%';--> statement-breakpoint
-- The six built-in groups of the Insights page become read-only segment rows (their rule is a placeholder: the real
-- definition is in services/insightOpportunities.ts). Fixed ids, so a campaign can point at one on every database.
INSERT OR IGNORE INTO `segments` (`id`, `name`, `rule`, `builtin_id`) VALUES
	('5e6d0c00-0000-4000-8000-000000000001', 'Used every free case, never paid', '{"all":[]}', 'trial_used_up_unpaid'),
	('5e6d0c00-0000-4000-8000-000000000002', 'Plan ends within 7 days', '{"all":[]}', 'plan_ends_7d'),
	('5e6d0c00-0000-4000-8000-000000000003', 'Credits would cost more than a monthly plan', '{"all":[]}', 'credits_would_save_on_monthly'),
	('5e6d0c00-0000-4000-8000-000000000004', 'One credit left', '{"all":[]}', 'one_credit_left'),
	('5e6d0c00-0000-4000-8000-000000000005', 'Quiet for 14 days', '{"all":[]}', 'quiet_14d'),
	('5e6d0c00-0000-4000-8000-000000000006', 'Signed up, never created a case', '{"all":[]}', 'never_created_case');