-- Team cases, round 7 "the team as a network": colleague suggestions, invitations by e-mail and the one-e-mail-per-case-per-day guard (see packages/shared/src/teamCase.ts). Nothing here is readable about a patient or a case: ids, e-mail addresses of dentists, a role, a status, times and one ciphertext stage grant.
--   * team_suggestions: a member suggests a dentist (by account OR by e-mail), the lead approves or declines. One open suggestion per (case, target user) and per (case, target e-mail); exactly one target kind per row.
--   * team_email_invites: an invitation sent by e-mail (lower-cased). One invitation that is neither accepted nor revoked per (case, e-mail). The e-mail holds no case key.
--   * team_mail_log: (user id or "email:<address>", case, UTC day) primary key. No foreign keys on purpose: a row never blocks the deletion of a case or an account.
-- SQLite cannot change a CHECK in place, so the notifications table is rebuilt with the three new notice types (shared_turn, shared_mention, shared_suggested), the way migration 0023 did: every existing notice is copied with every column (actor_id included) and both indexes are created again.
-- It only ADDS three tables and widens one CHECK, so a Worker that does not know these tables yet keeps working on the same database.
CREATE TABLE `team_email_invites` (
	`id` text PRIMARY KEY NOT NULL,
	`team_case_id` text NOT NULL,
	`email` text NOT NULL,
	`role` text NOT NULL,
	`stage_grant` text,
	`by_user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`accepted_user_id` text,
	`accepted_at` integer,
	`revoked_at` integer,
	FOREIGN KEY (`team_case_id`) REFERENCES `team_cases`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`accepted_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "team_email_invites_role_check" CHECK("team_email_invites"."role" IN ('contributor', 'viewer'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `team_email_invites_live_unique` ON `team_email_invites` (`team_case_id`,`email`) WHERE "team_email_invites"."accepted_at" IS NULL AND "team_email_invites"."revoked_at" IS NULL;--> statement-breakpoint
CREATE INDEX `team_email_invites_email_idx` ON `team_email_invites` (`email`);--> statement-breakpoint
CREATE TABLE `team_mail_log` (
	`user_key` text NOT NULL,
	`team_case_id` text NOT NULL,
	`day` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`user_key`, `team_case_id`, `day`)
);
--> statement-breakpoint
CREATE TABLE `team_suggestions` (
	`id` text PRIMARY KEY NOT NULL,
	`team_case_id` text NOT NULL,
	`by_user_id` text NOT NULL,
	`target_user_id` text,
	`target_email` text,
	`status` text DEFAULT 'open' NOT NULL,
	`created_at` integer NOT NULL,
	`decided_at` integer,
	FOREIGN KEY (`team_case_id`) REFERENCES `team_cases`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`target_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "team_suggestions_status_check" CHECK("team_suggestions"."status" IN ('open', 'approved', 'declined')),
	CONSTRAINT "team_suggestions_target_check" CHECK(("team_suggestions"."target_user_id" IS NOT NULL) + ("team_suggestions"."target_email" IS NOT NULL) = 1)
);
--> statement-breakpoint
CREATE INDEX `team_suggestions_case_status_idx` ON `team_suggestions` (`team_case_id`,`status`);--> statement-breakpoint
CREATE UNIQUE INDEX `team_suggestions_open_user_unique` ON `team_suggestions` (`team_case_id`,`target_user_id`) WHERE "team_suggestions"."status" = 'open' AND "team_suggestions"."target_user_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `team_suggestions_open_email_unique` ON `team_suggestions` (`team_case_id`,`target_email`) WHERE "team_suggestions"."status" = 'open' AND "team_suggestions"."target_email" IS NOT NULL;--> statement-breakpoint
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
	CONSTRAINT "notifications_type_check" CHECK("__new_notifications"."type" IN ('payment_request_submitted', 'payment_approved', 'payment_rejected', 'subscription_expiring', 'level_reached', 'referral_reward', 'team_promoted', 'stage_specialist', 'shared_joined', 'shared_activity', 'shared_removed', 'shared_invited', 'shared_turn', 'shared_mention', 'shared_suggested'))
);
--> statement-breakpoint
INSERT INTO `__new_notifications`("id", "user_id", "type", "data", "read_at", "created_at", "actor_id") SELECT "id", "user_id", "type", "data", "read_at", "created_at", "actor_id" FROM `notifications`;--> statement-breakpoint
DROP TABLE `notifications`;--> statement-breakpoint
ALTER TABLE `__new_notifications` RENAME TO `notifications`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `notifications_user_read_idx` ON `notifications` (`user_id`,`read_at`);--> statement-breakpoint
CREATE INDEX `notifications_actor_idx` ON `notifications` (`actor_id`,`type`,`created_at`);