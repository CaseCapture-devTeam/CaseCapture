-- Team cases: a case shared end-to-end encrypted with colleagues. Everything readable about a patient or a case is ciphertext made on a device; these tables hold only ids, roles, sizes, counts, times, an entry's kind and base64url ciphertext text (see packages/shared/src/teamCase.ts).
-- It only ADDS six tables and widens one CHECK, so a Worker that does not know team cases yet keeps working on the same database.
-- SQLite cannot change a CHECK in place, so the notifications table is rebuilt with the four new notice types (shared_joined, shared_activity, shared_removed, shared_invited): every existing notice is copied with every column (actor_id included) and both indexes are created again.
CREATE TABLE `team_cases` (
	`id` text PRIMARY KEY NOT NULL,
	`lead_id` text NOT NULL,
	`charge_ref` text NOT NULL,
	`body_key` text,
	`body_size` integer DEFAULT 0 NOT NULL,
	`body_rev` integer DEFAULT 0 NOT NULL,
	`teaser` text,
	`allow_export` integer DEFAULT true NOT NULL,
	`entry_count` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`active_at` integer NOT NULL,
	`changed_at` integer NOT NULL,
	FOREIGN KEY (`lead_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `team_cases_lead_charge_unique` ON `team_cases` (`lead_id`,`charge_ref`);--> statement-breakpoint
CREATE UNIQUE INDEX `team_cases_body_key_unique` ON `team_cases` (`body_key`);--> statement-breakpoint
CREATE INDEX `team_cases_active_idx` ON `team_cases` (`active_at`);--> statement-breakpoint
CREATE TABLE `team_members` (
	`team_case_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text NOT NULL,
	`stage_grant` text,
	`invite_id` text,
	`joined_at` integer NOT NULL,
	`removed_at` integer,
	PRIMARY KEY(`team_case_id`, `user_id`),
	FOREIGN KEY (`team_case_id`) REFERENCES `team_cases`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "team_members_role_check" CHECK("team_members"."role" IN ('contributor', 'viewer'))
);
--> statement-breakpoint
CREATE INDEX `team_members_user_idx` ON `team_members` (`user_id`,`removed_at`);--> statement-breakpoint
CREATE TABLE `team_invites` (
	`id` text PRIMARY KEY NOT NULL,
	`team_case_id` text NOT NULL,
	`role` text NOT NULL,
	`stage_grant` text,
	`for_user_id` text,
	`max_uses` integer DEFAULT 1 NOT NULL,
	`uses` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`revoked_at` integer,
	FOREIGN KEY (`team_case_id`) REFERENCES `team_cases`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`for_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "team_invites_role_check" CHECK("team_invites"."role" IN ('contributor', 'viewer')),
	CONSTRAINT "team_invites_max_uses_check" CHECK("team_invites"."max_uses" BETWEEN 1 AND 20)
);
--> statement-breakpoint
CREATE INDEX `team_invites_case_idx` ON `team_invites` (`team_case_id`);--> statement-breakpoint
CREATE TABLE `team_blobs` (
	`team_case_id` text NOT NULL,
	`id` text NOT NULL,
	`storage_key` text NOT NULL,
	`size` integer NOT NULL,
	`added_by` text,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`team_case_id`, `id`),
	FOREIGN KEY (`team_case_id`) REFERENCES `team_cases`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`added_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "team_blobs_size_check" CHECK("team_blobs"."size" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `team_blobs_storage_key_unique` ON `team_blobs` (`storage_key`);--> statement-breakpoint
CREATE TABLE `team_entries` (
	`seq` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`team_case_id` text NOT NULL,
	`id` text NOT NULL,
	`author_id` text NOT NULL,
	`kind` text NOT NULL,
	`data` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`team_case_id`) REFERENCES `team_cases`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`author_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "team_entries_kind_check" CHECK("team_entries"."kind" IN ('step', 'comment', 'proposal', 'decision', 'photo'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `team_entries_case_id_unique` ON `team_entries` (`team_case_id`,`id`);--> statement-breakpoint
CREATE INDEX `team_entries_case_seq_idx` ON `team_entries` (`team_case_id`,`seq`);--> statement-breakpoint
CREATE TABLE `team_trash` (
	`storage_key` text PRIMARY KEY NOT NULL,
	`queued_at` integer NOT NULL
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
	CONSTRAINT "notifications_type_check" CHECK("__new_notifications"."type" IN ('payment_request_submitted', 'payment_approved', 'payment_rejected', 'subscription_expiring', 'level_reached', 'referral_reward', 'team_promoted', 'stage_specialist', 'shared_joined', 'shared_activity', 'shared_removed', 'shared_invited'))
);
--> statement-breakpoint
INSERT INTO `__new_notifications`("id", "user_id", "type", "data", "read_at", "created_at", "actor_id") SELECT "id", "user_id", "type", "data", "read_at", "created_at", "actor_id" FROM `notifications`;--> statement-breakpoint
DROP TABLE `notifications`;--> statement-breakpoint
ALTER TABLE `__new_notifications` RENAME TO `notifications`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `notifications_user_read_idx` ON `notifications` (`user_id`,`read_at`);--> statement-breakpoint
CREATE INDEX `notifications_actor_idx` ON `notifications` (`actor_id`,`type`,`created_at`);