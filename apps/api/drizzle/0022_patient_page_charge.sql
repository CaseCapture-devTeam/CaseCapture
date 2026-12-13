-- Patient page credit: a patient page costs one case, once per case (the dentist's first free pages aside). The charge is one more row in quota_ledger, so the ledger now says WHAT was charged:
--   * a new `kind` column ('export' = every row that exists today, 'patient_page'), and the uniqueness becomes (user, case, kind, cycle): one case can hold its export charge AND its page charge;
--   * the source list gains 'free_page' (one of the dentist's free first pages: "how many free pages were used" is a count of these) and 'grandfathered' (see the last statement).
-- SQLite cannot change a CHECK or a unique index in place, so quota_ledger is rebuilt: every row is copied unchanged (kind 'export'), both indexes are created again, nothing else points at the table.
-- The last statement keeps the promise "a page that exists now is never charged": for every patient page that exists when this runs it writes ONE 'grandfathered' token (no case, no cost). A device that
-- made its page before this change may swap one token for the right to make that case's page again (stop and make a new one) at no cost; with no token left the page is charged like any other.
-- The owner's "free patient pages per dentist" setting (app_settings.patient_page_free) has no row to create: a missing row means the default, 2.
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
	CONSTRAINT "quota_ledger_source_check" CHECK("__new_quota_ledger"."source" IN ('trial', 'plan', 'bonus', 'wallet', 'free_page', 'grandfathered')),
	CONSTRAINT "quota_ledger_kind_check" CHECK("__new_quota_ledger"."kind" IN ('export', 'patient_page')),
	CONSTRAINT "quota_ledger_cycle_check" CHECK("__new_quota_ledger"."cycle" >= 1),
	CONSTRAINT "quota_ledger_reason_check" CHECK("__new_quota_ledger"."reason" IS NULL OR "__new_quota_ledger"."reason" IN ('first', 'window_expired', 'photos_replaced')),
	CONSTRAINT "quota_ledger_charged_check" CHECK("__new_quota_ledger"."charged" >= 0)
);
--> statement-breakpoint
INSERT INTO `__new_quota_ledger`("id", "user_id", "case_uuid", "event_id", "source", "period_start", "counted_at", "overage", "cycle", "reason", "charged", "event_at") SELECT "id", "user_id", "case_uuid", "event_id", "source", "period_start", "counted_at", "overage", "cycle", "reason", "charged", "event_at" FROM `quota_ledger`;--> statement-breakpoint
DROP TABLE `quota_ledger`;--> statement-breakpoint
ALTER TABLE `__new_quota_ledger` RENAME TO `quota_ledger`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `quota_ledger_user_case_kind_cycle_unique` ON `quota_ledger` (`user_id`,`case_uuid`,`kind`,`cycle`);--> statement-breakpoint
CREATE INDEX `quota_ledger_user_counted_idx` ON `quota_ledger` (`user_id`,`counted_at`);--> statement-breakpoint
INSERT INTO `quota_ledger` (`id`, `user_id`, `case_uuid`, `event_id`, `source`, `counted_at`, `overage`, `cycle`, `reason`, `charged`, `kind`) SELECT lower(hex(randomblob(16))), `user_id`, 'legacy:' || `id`, lower(hex(randomblob(16))), 'grandfathered', cast((julianday('now') - 2440587.5) * 86400000 as integer), 0, 1, 'first', 0, 'patient_page' FROM `patient_pages`;