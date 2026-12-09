-- Case video studio: removing the "Made with CaseCapture" line from a video costs one case, ONCE per case (re-making a clean video of the same case is free). It is one more row in quota_ledger:
--   * `kind` gains 'video_clean' (always cycle 1, reason 'first'); the uniqueness (user, case, kind, cycle) is unchanged, so one case can hold its export, page, team, video AND clean-video charges;
--   * `source` needs NO new word: there is no free first clean video, so a clean video is paid by trial, plan, extra pack or wallet like any other case.
-- It only WIDENS the kind CHECK: every value a Worker that does not know clean videos yet writes is still accepted, and its insert statements and conflict target (user, case, kind, cycle) are unchanged.
-- SQLite cannot change a CHECK in place, so quota_ledger is rebuilt exactly like migrations 0022, 0024 and 0042: every row is copied unchanged with every column, both indexes are created again, nothing else points at the table.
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
	CONSTRAINT "quota_ledger_kind_check" CHECK("__new_quota_ledger"."kind" IN ('export', 'patient_page', 'team_case', 'video', 'video_clean')),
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