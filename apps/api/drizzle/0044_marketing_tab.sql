-- Owner Console "Marketing". Only ADDITIONS; no existing row changes and there is no data step. It must be applied BEFORE the Worker that uses it is deployed.
--   * finance_expenses gets a nullable `channel` (which Marketing channel the money was spent on), checked against the six known channels. ADD COLUMN, so no table is rebuilt; every existing expense reads as "no channel".
--   * marketing_tasks: the owner's ticks on the growth plan (a row exists only while a task is ticked).
--   * marketing_settings: the owner's beta start day and weekly cases-exported target (one row per owner).
ALTER TABLE `finance_expenses` ADD `channel` text CONSTRAINT "finance_expenses_channel_check" CHECK(`channel` IS NULL OR `channel` IN ('share', 'file', 'invite', 'team', 'portfolio', 'direct'));--> statement-breakpoint
CREATE TABLE `marketing_settings` (
	`owner_id` text PRIMARY KEY NOT NULL,
	`beta_start` text,
	`weekly_export_target` integer,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "marketing_settings_target_check" CHECK("marketing_settings"."weekly_export_target" IS NULL OR "marketing_settings"."weekly_export_target" > 0)
);
--> statement-breakpoint
CREATE TABLE `marketing_tasks` (
	`owner_id` text NOT NULL,
	`task_id` text NOT NULL,
	`done_at` integer NOT NULL,
	PRIMARY KEY(`owner_id`, `task_id`),
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "marketing_tasks_id_check" CHECK(length("marketing_tasks"."task_id") BETWEEN 1 AND 40)
);
