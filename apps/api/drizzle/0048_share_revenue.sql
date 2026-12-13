-- Shared links as income (round 37, set 6). Everything here is ADDITIVE for a Worker that does not know it yet, except the three CHECK widenings, which only ACCEPT more values:
--   * share_links gains slug (the readable name of a Pro link's address), no_expiry (Pro: no idle death), pw_box (the page key wrapped by a password made key on the device; we cannot open it), pdf_key + pdf_size (the viewer's PDF, a second encrypted file);
--   * share_extras: "One more link" (1 credit, 30 days), the link riding on it, its dates; share_asks: a viewer's question, LOCKED in the viewer's browser with the dentist's account key (ciphertext only);
--   * share_zooms: how often each picture group was opened full screen (a plain group name, never a patient's words);
--   * share_visits gains device / country / region / city (Cloudflare's own facts, never an IP address) and asked / downloaded flags; its cta CHECK also accepts 'ask' and 'download';
--   * quota_ledger.kind also accepts 'share_extra' and 'share_download'; notifications.type also accepts 'share_ask'.
-- SQLite cannot change a CHECK in place, so notifications, quota_ledger and share_visits are rebuilt exactly like migrations 0043 and 0042: every row is copied unchanged with every column and every index is created again. share_links is NOT rebuilt (it has children: its follows would be deleted with it), so its new columns carry no CHECK.
CREATE TABLE `share_asks` (
	`id` text PRIMARY KEY NOT NULL,
	`share_id` text NOT NULL,
	`owner_user_id` text NOT NULL,
	`box` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `share_asks_owner_idx` ON `share_asks` (`owner_user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `share_asks_share_idx` ON `share_asks` (`share_id`);--> statement-breakpoint
CREATE TABLE `share_extras` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`share_id` text,
	`starts_at` integer NOT NULL,
	`ends_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`share_id`) REFERENCES `share_links`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "share_extras_span_check" CHECK("share_extras"."ends_at" > "share_extras"."starts_at")
);
--> statement-breakpoint
CREATE INDEX `share_extras_user_idx` ON `share_extras` (`user_id`,`ends_at`);--> statement-breakpoint
CREATE INDEX `share_extras_share_idx` ON `share_extras` (`share_id`);--> statement-breakpoint
CREATE TABLE `share_zooms` (
	`share_id` text NOT NULL,
	`label` text NOT NULL,
	`n` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`share_id`, `label`),
	CONSTRAINT "share_zooms_n_check" CHECK("share_zooms"."n" >= 0)
);
--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_notifications` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`type` text NOT NULL,
	`data` text NOT NULL,
	`read_at` integer,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`actor_id` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "notifications_type_check" CHECK("__new_notifications"."type" IN ('payment_request_submitted', 'payment_approved', 'payment_rejected', 'subscription_expiring', 'level_reached', 'referral_reward', 'team_promoted', 'stage_specialist', 'shared_joined', 'shared_activity', 'shared_removed', 'shared_invited', 'shared_turn', 'shared_mention', 'shared_suggested', 'share_signup', 'portfolio_taken_down', 'share_updated', 'share_ask'))
);
--> statement-breakpoint
INSERT INTO `__new_notifications`("id", "user_id", "type", "data", "read_at", "created_at", "actor_id") SELECT "id", "user_id", "type", "data", "read_at", "created_at", "actor_id" FROM `notifications`;--> statement-breakpoint
DROP TABLE `notifications`;--> statement-breakpoint
ALTER TABLE `__new_notifications` RENAME TO `notifications`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `notifications_user_read_idx` ON `notifications` (`user_id`,`read_at`);--> statement-breakpoint
CREATE INDEX `notifications_actor_idx` ON `notifications` (`actor_id`,`type`,`created_at`);--> statement-breakpoint
CREATE TABLE `__new_quota_ledger` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`case_uuid` text NOT NULL,
	`event_id` text NOT NULL,
	`source` text NOT NULL,
	`period_start` integer,
	`counted_at` integer NOT NULL,
	`overage` integer DEFAULT false NOT NULL,
	`cycle` integer DEFAULT 1 NOT NULL,
	`reason` text,
	`charged` integer DEFAULT 0 NOT NULL,
	`event_at` integer,
	`kind` text DEFAULT 'export' NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "quota_ledger_source_check" CHECK("__new_quota_ledger"."source" IN ('trial', 'plan', 'bonus', 'wallet', 'free_page', 'grandfathered', 'free_team', 'free_video')),
	CONSTRAINT "quota_ledger_kind_check" CHECK("__new_quota_ledger"."kind" IN ('export', 'patient_page', 'team_case', 'video', 'video_clean', 'share_extra', 'share_download')),
	CONSTRAINT "quota_ledger_cycle_check" CHECK("__new_quota_ledger"."cycle" >= 1),
	CONSTRAINT "quota_ledger_reason_check" CHECK("__new_quota_ledger"."reason" IS NULL OR "__new_quota_ledger"."reason" IN ('first', 'window_expired', 'photos_replaced')),
	CONSTRAINT "quota_ledger_charged_check" CHECK("__new_quota_ledger"."charged" >= 0)
);
--> statement-breakpoint
INSERT INTO `__new_quota_ledger`("id", "user_id", "case_uuid", "event_id", "source", "period_start", "counted_at", "overage", "cycle", "reason", "charged", "event_at", "kind") SELECT "id", "user_id", "case_uuid", "event_id", "source", "period_start", "counted_at", "overage", "cycle", "reason", "charged", "event_at", "kind" FROM `quota_ledger`;--> statement-breakpoint
DROP TABLE `quota_ledger`;--> statement-breakpoint
ALTER TABLE `__new_quota_ledger` RENAME TO `quota_ledger`;--> statement-breakpoint
CREATE UNIQUE INDEX `quota_ledger_user_case_kind_cycle_unique` ON `quota_ledger` (`user_id`,`case_uuid`,`kind`,`cycle`);--> statement-breakpoint
CREATE INDEX `quota_ledger_user_counted_idx` ON `quota_ledger` (`user_id`,`counted_at`);--> statement-breakpoint
CREATE TABLE `__new_share_visits` (
	`id` text PRIMARY KEY NOT NULL,
	`share_id` text NOT NULL,
	`visitor` text NOT NULL,
	`owner_user_id` text,
	`opened_at` integer NOT NULL,
	`last_seen_at` integer NOT NULL,
	`seconds` integer DEFAULT 0 NOT NULL,
	`scroll_pct` integer DEFAULT 0 NOT NULL,
	`cta` text,
	`signup_user_id` text,
	`device` text,
	`country` text,
	`region` text,
	`city` text,
	`asked` integer DEFAULT 0 NOT NULL,
	`downloaded` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`owner_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`signup_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "share_visits_scroll_check" CHECK("__new_share_visits"."scroll_pct" BETWEEN 0 AND 100),
	CONSTRAINT "share_visits_seconds_check" CHECK("__new_share_visits"."seconds" >= 0),
	CONSTRAINT "share_visits_cta_check" CHECK("__new_share_visits"."cta" IS NULL OR "__new_share_visits"."cta" IN ('signup', 'login', 'signup_end', 'signup_nudge', 'forward', 'ask', 'download')),
	CONSTRAINT "share_visits_device_check" CHECK("__new_share_visits"."device" IS NULL OR "__new_share_visits"."device" IN ('phone', 'tablet', 'pc')),
	CONSTRAINT "share_visits_side_check" CHECK("__new_share_visits"."asked" IN (0, 1) AND "__new_share_visits"."downloaded" IN (0, 1))
);
--> statement-breakpoint
INSERT INTO `__new_share_visits`("id", "share_id", "visitor", "owner_user_id", "opened_at", "last_seen_at", "seconds", "scroll_pct", "cta", "signup_user_id") SELECT "id", "share_id", "visitor", "owner_user_id", "opened_at", "last_seen_at", "seconds", "scroll_pct", "cta", "signup_user_id" FROM `share_visits`;--> statement-breakpoint
DROP TABLE `share_visits`;--> statement-breakpoint
ALTER TABLE `__new_share_visits` RENAME TO `share_visits`;--> statement-breakpoint
CREATE UNIQUE INDEX `share_visits_share_visitor_unique` ON `share_visits` (`share_id`,`visitor`);--> statement-breakpoint
CREATE INDEX `share_visits_opened_idx` ON `share_visits` (`opened_at`);--> statement-breakpoint
CREATE INDEX `share_visits_signup_user_idx` ON `share_visits` (`signup_user_id`);--> statement-breakpoint
CREATE INDEX `share_visits_visitor_idx` ON `share_visits` (`visitor`);--> statement-breakpoint
CREATE INDEX `share_visits_owner_idx` ON `share_visits` (`owner_user_id`);--> statement-breakpoint
ALTER TABLE `share_links` ADD `slug` text;--> statement-breakpoint
ALTER TABLE `share_links` ADD `no_expiry` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `share_links` ADD `pw_box` text;--> statement-breakpoint
ALTER TABLE `share_links` ADD `pdf_key` text;--> statement-breakpoint
ALTER TABLE `share_links` ADD `pdf_size` integer;--> statement-breakpoint
CREATE UNIQUE INDEX `share_links_user_slug_unique` ON `share_links` (`user_id`,`slug`) WHERE "share_links"."slug" is not null;