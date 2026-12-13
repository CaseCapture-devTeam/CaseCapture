ALTER TABLE `campaign_deliveries` ADD `sent_at` integer;--> statement-breakpoint
ALTER TABLE `campaign_deliveries` ADD `failed_at` integer;--> statement-breakpoint
ALTER TABLE `campaign_deliveries` ADD `error_code` text;--> statement-breakpoint
ALTER TABLE `campaign_deliveries` ADD `attempts` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `campaign_deliveries` ADD `attempted_at` integer;--> statement-breakpoint
ALTER TABLE `campaign_deliveries` ADD `claim_token` text;--> statement-breakpoint
CREATE INDEX `campaign_deliveries_attempted_idx` ON `campaign_deliveries` (`attempted_at`);--> statement-breakpoint
ALTER TABLE `users` ADD `marketing_opt_in_at` integer;--> statement-breakpoint
UPDATE `users` SET `marketing_opt_in` = 0 WHERE `marketing_opt_in_at` IS NULL;