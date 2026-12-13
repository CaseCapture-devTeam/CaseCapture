-- Owner Console Finance, the smart parts: THREE NEW tables and nothing else (no existing table or row changes, no data step). It must be applied BEFORE the Worker that uses it is deployed.
-- finance_proposals: a price change the owner proposed, approved, scheduled, applied, undid, cancelled or rejected (before / after as validated JSON, the estimate, the start, the dentists' notice and who did each step when).
-- finance_scenarios: the owner's saved what-ifs of the forecast. finance_goals: the owner's goals (one per kind).
CREATE TABLE `finance_goals` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`kind` text NOT NULL,
	`target` integer NOT NULL,
	`by_date` text,
	`currency` text,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "finance_goals_kind_check" CHECK("finance_goals"."kind" IN ('paying_dentists', 'keep_per_100', 'profit_month')),
	CONSTRAINT "finance_goals_currency_check" CHECK("finance_goals"."currency" IS NULL OR "finance_goals"."currency" IN ('EGP', 'USD'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `finance_goals_owner_kind_unique` ON `finance_goals` (`owner_id`,`kind`);--> statement-breakpoint
CREATE TABLE `finance_proposals` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`status` text DEFAULT 'proposed' NOT NULL,
	`direction` text NOT NULL,
	`before_json` text NOT NULL,
	`after_json` text NOT NULL,
	`reason_json` text,
	`effect_json` text,
	`starts_at` integer,
	`notice_on` integer DEFAULT false NOT NULL,
	`notice_json` text,
	`notice_campaign_id` text,
	`proposed_by` text,
	`proposed_at` integer NOT NULL,
	`decided_by` text,
	`decided_at` integer,
	`cancelled_by` text,
	`cancelled_at` integer,
	`applied_by` text,
	`applied_at` integer,
	`applied_via` text,
	`undone_by` text,
	`undone_at` integer,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	FOREIGN KEY (`notice_campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`proposed_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`decided_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`cancelled_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`applied_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`undone_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "finance_proposals_kind_check" CHECK("finance_proposals"."kind" IN ('price_per_case', 'plan', 'trial_cases')),
	CONSTRAINT "finance_proposals_status_check" CHECK("finance_proposals"."status" IN ('proposed', 'scheduled', 'applied', 'cancelled', 'undone', 'rejected')),
	CONSTRAINT "finance_proposals_direction_check" CHECK("finance_proposals"."direction" IN ('rise', 'cut')),
	CONSTRAINT "finance_proposals_via_check" CHECK("finance_proposals"."applied_via" IS NULL OR "finance_proposals"."applied_via" IN ('job', 'console'))
);
--> statement-breakpoint
CREATE INDEX `finance_proposals_status_starts_idx` ON `finance_proposals` (`status`,`starts_at`);--> statement-breakpoint
CREATE INDEX `finance_proposals_proposed_idx` ON `finance_proposals` (`proposed_at`);--> statement-breakpoint
CREATE TABLE `finance_scenarios` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`name` text NOT NULL,
	`inputs_json` text NOT NULL,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "finance_scenarios_name_check" CHECK(length("finance_scenarios"."name") BETWEEN 1 AND 40)
);
--> statement-breakpoint
CREATE INDEX `finance_scenarios_owner_idx` ON `finance_scenarios` (`owner_id`,`created_at`);