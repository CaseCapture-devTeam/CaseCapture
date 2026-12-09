-- Living share links. Only additions (and the notifications rebuild below).
--   * share_links.updated_at / rev: "Update the shared copy" replaces the encrypted page under the SAME link (same id, same key); rev counts the replacements.
--   * share_links.renewed_at: when the stored bytes last got a fresh expiry. An open renews it at most once a day, so an alive link's bytes never expire under it.
--   * share_follows: who follows which shared link (no key, no title, no text). It goes away with the link row, the follower's account, or an unfollow.
--   * notifications: the `share_updated` notice type ("Dr X updated a case you follow": no case data). SQLite cannot change a CHECK in place, so the table is rebuilt with the wider `notifications_type_check`, the way migrations 0039 and 0040 did: every notice is copied with every column and both indexes are created again.
-- A Worker that does not know the new columns keeps working on the same database (the old alive rule still reads first_opened_at); a NEW Worker needs this migration applied first.
CREATE TABLE `share_follows` (
	`share_id` text NOT NULL,
	`user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`share_id`, `user_id`),
	FOREIGN KEY (`share_id`) REFERENCES `share_links`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `share_follows_user_idx` ON `share_follows` (`user_id`,`created_at`);--> statement-breakpoint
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
	CONSTRAINT "notifications_type_check" CHECK("__new_notifications"."type" IN ('payment_request_submitted', 'payment_approved', 'payment_rejected', 'subscription_expiring', 'level_reached', 'referral_reward', 'team_promoted', 'stage_specialist', 'shared_joined', 'shared_activity', 'shared_removed', 'shared_invited', 'shared_turn', 'shared_mention', 'shared_suggested', 'share_signup', 'portfolio_taken_down', 'share_updated'))
);
--> statement-breakpoint
INSERT INTO `__new_notifications`("id", "user_id", "type", "data", "read_at", "created_at", "actor_id") SELECT "id", "user_id", "type", "data", "read_at", "created_at", "actor_id" FROM `notifications`;--> statement-breakpoint
DROP TABLE `notifications`;--> statement-breakpoint
ALTER TABLE `__new_notifications` RENAME TO `notifications`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `notifications_user_read_idx` ON `notifications` (`user_id`,`read_at`);--> statement-breakpoint
CREATE INDEX `notifications_actor_idx` ON `notifications` (`actor_id`,`type`,`created_at`);--> statement-breakpoint
ALTER TABLE `share_links` ADD `updated_at` integer;--> statement-breakpoint
ALTER TABLE `share_links` ADD `rev` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `share_links` ADD `renewed_at` integer;