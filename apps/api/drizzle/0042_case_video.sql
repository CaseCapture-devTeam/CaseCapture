-- Case video: a short film made ON THE DENTIST'S DEVICE from a case (nothing of it ever reaches the server). Only the CHARGE is recorded: the first video of every dentist is free, then a video costs one case, once per case (making the same video again is free). It is one more row in quota_ledger:
--   * `kind` gains 'video' (always cycle 1, reason 'first'); the uniqueness (user, case, kind, cycle) is unchanged, so one case can hold its export, page, team AND video charges;
--   * `source` gains 'free_video' (one of the dentist's free first videos: "how many free videos were used" is a count of these).
-- It only WIDENS two CHECKs: every value a Worker that does not know videos yet writes is still accepted, and its insert statements and conflict target (user, case, kind, cycle) are unchanged.
-- SQLite cannot change a CHECK in place, so quota_ledger is rebuilt exactly like migrations 0022 and 0024: every row is copied unchanged with every column, both indexes are created again, nothing else points at the table.
-- The owner's "free case videos per dentist" setting (app_settings.video_free) has no row to create: a missing row means the default, 1.
PRAGMA foreign_keys=OFF;--> statement-breakpoint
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
	CONSTRAINT "quota_ledger_kind_check" CHECK("__new_quota_ledger"."kind" IN ('export', 'patient_page', 'team_case', 'video')),
	CONSTRAINT "quota_ledger_cycle_check" CHECK("__new_quota_ledger"."cycle" >= 1),
	CONSTRAINT "quota_ledger_reason_check" CHECK("__new_quota_ledger"."reason" IS NULL OR "__new_quota_ledger"."reason" IN ('first', 'window_expired', 'photos_replaced')),
	CONSTRAINT "quota_ledger_charged_check" CHECK("__new_quota_ledger"."charged" >= 0)
);
--> statement-breakpoint
INSERT INTO `__new_quota_ledger`("id", "user_id", "case_uuid", "event_id", "source", "period_start", "counted_at", "overage", "cycle", "reason", "charged", "event_at", "kind") SELECT "id", "user_id", "case_uuid", "event_id", "source", "period_start", "counted_at", "overage", "cycle", "reason", "charged", "event_at", "kind" FROM `quota_ledger`;--> statement-breakpoint
DROP TABLE `quota_ledger`;--> statement-breakpoint
ALTER TABLE `__new_quota_ledger` RENAME TO `quota_ledger`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `quota_ledger_user_case_kind_cycle_unique` ON `quota_ledger` (`user_id`,`case_uuid`,`kind`,`cycle`);--> statement-breakpoint
CREATE INDEX `quota_ledger_user_counted_idx` ON `quota_ledger` (`user_id`,`counted_at`);