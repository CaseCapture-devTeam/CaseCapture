DROP INDEX `campaign_deliveries_campaign_user_unique`;--> statement-breakpoint
ALTER TABLE `campaign_deliveries` ADD `window_start` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `campaign_deliveries` ADD `contacted_at` integer;--> statement-breakpoint
ALTER TABLE `campaign_deliveries` ADD `contacted_by` text REFERENCES users(id) ON DELETE set null;--> statement-breakpoint
CREATE UNIQUE INDEX `campaign_deliveries_campaign_user_unique` ON `campaign_deliveries` (`campaign_id`,`user_id`,`window_start`);--> statement-breakpoint
ALTER TABLE `automation_rules` ADD `audience_rule` text;--> statement-breakpoint
ALTER TABLE `automation_rules` ADD `monthly_gift_cap` integer;--> statement-breakpoint
ALTER TABLE `automation_rules` ADD `campaign_id` text REFERENCES campaigns(id) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `users` ADD `no_whatsapp` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `campaigns_whatsapp_segment_unique` ON `campaigns` (`segment_id`) WHERE "campaigns"."kind" = 'whatsapp';