-- Share counter and medal: which dentist's shared case brought a new dentist in, and a bell notice for it. Only additions.
--   * users.signup_share_owner: the sharer (a dentist id) of the link whose sign-up button the new dentist tapped; set once, at sign-up, in the same batch that creates the account. It is what the sharer's COUNT is made of (verified, active accounts only): the new dentist's name never leaves the server. Indexed for that count.
--   * notifications: the `share_signup` notice type ("a colleague joined from a case you shared": no name, no case). SQLite cannot change a CHECK in place, so the table is rebuilt with the wider `notifications_type_check`, the way migrations 0023 and 0027 did: every notice is copied with every column (actor_id included) and both indexes are created again.
-- A Worker that does not know the new notice yet keeps working on the same database; a NEW Worker needs this migration applied first.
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
	CONSTRAINT "notifications_type_check" CHECK("__new_notifications"."type" IN ('payment_request_submitted', 'payment_approved', 'payment_rejected', 'subscription_expiring', 'level_reached', 'referral_reward', 'team_promoted', 'stage_specialist', 'shared_joined', 'shared_activity', 'shared_removed', 'shared_invited', 'shared_turn', 'shared_mention', 'shared_suggested', 'share_signup'))
);
--> statement-breakpoint
INSERT INTO `__new_notifications`("id", "user_id", "type", "data", "read_at", "created_at", "actor_id") SELECT "id", "user_id", "type", "data", "read_at", "created_at", "actor_id" FROM `notifications`;--> statement-breakpoint
DROP TABLE `notifications`;--> statement-breakpoint
ALTER TABLE `__new_notifications` RENAME TO `notifications`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `notifications_user_read_idx` ON `notifications` (`user_id`,`read_at`);--> statement-breakpoint
CREATE INDEX `notifications_actor_idx` ON `notifications` (`actor_id`,`type`,`created_at`);--> statement-breakpoint
ALTER TABLE `users` ADD `signup_share_owner` text;--> statement-breakpoint
CREATE INDEX `users_signup_share_owner_idx` ON `users` (`signup_share_owner`);