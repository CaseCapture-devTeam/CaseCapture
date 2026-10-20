-- Patient feedback overview (round 40). ADDITIVE for a Worker that does not know it yet, except the CHECK widening of `notifications`, which only ACCEPTS one more value:
--   * notifications.type also accepts 'patient_low' (the bell row "A patient needs your attention": no patient word, no number);
--   * portfolio_pages gains rating_on (the dentist's "Show my patient rating" switch, off by default) and rating_avg10 / rating_count (the overall rating the dentist's device worked out, in tenths and a patient count);
--   * portfolio_testimonials: the comments a patient allowed to be shown (ticked on their page) and the dentist chose; readable, no name, a month only; they go with the switch, the page or the account.
-- SQLite cannot change a CHECK in place, so notifications is rebuilt exactly like migrations 0048, 0043 and 0042: every row is copied unchanged with every column and both indexes are created again.
CREATE TABLE `portfolio_testimonials` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`source_id` text NOT NULL,
	`text` text NOT NULL,
	`month` text NOT NULL,
	`position` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `portfolio_pages`(`user_id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "portfolio_testimonials_check" CHECK(length("portfolio_testimonials"."text") BETWEEN 1 AND 280 AND "portfolio_testimonials"."position" BETWEEN 0 AND 5)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `portfolio_testimonials_user_source_unique` ON `portfolio_testimonials` (`user_id`,`source_id`);--> statement-breakpoint
CREATE INDEX `portfolio_testimonials_user_position_idx` ON `portfolio_testimonials` (`user_id`,`position`);--> statement-breakpoint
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
	CONSTRAINT "notifications_type_check" CHECK("__new_notifications"."type" IN ('payment_request_submitted', 'payment_approved', 'payment_rejected', 'subscription_expiring', 'level_reached', 'referral_reward', 'team_promoted', 'stage_specialist', 'shared_joined', 'shared_activity', 'shared_removed', 'shared_invited', 'shared_turn', 'shared_mention', 'shared_suggested', 'share_signup', 'portfolio_taken_down', 'share_updated', 'share_ask', 'patient_low'))
);
--> statement-breakpoint
INSERT INTO `__new_notifications`("id", "user_id", "type", "data", "read_at", "created_at", "actor_id") SELECT "id", "user_id", "type", "data", "read_at", "created_at", "actor_id" FROM `notifications`;--> statement-breakpoint
DROP TABLE `notifications`;--> statement-breakpoint
ALTER TABLE `__new_notifications` RENAME TO `notifications`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `notifications_user_read_idx` ON `notifications` (`user_id`,`read_at`);--> statement-breakpoint
CREATE INDEX `notifications_actor_idx` ON `notifications` (`actor_id`,`type`,`created_at`);--> statement-breakpoint
ALTER TABLE `portfolio_pages` ADD `rating_on` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `portfolio_pages` ADD `rating_avg10` integer;--> statement-breakpoint
ALTER TABLE `portfolio_pages` ADD `rating_count` integer;