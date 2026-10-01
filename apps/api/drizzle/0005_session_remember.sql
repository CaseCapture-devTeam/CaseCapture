ALTER TABLE `sessions` ADD `rotated_from` text;--> statement-breakpoint
ALTER TABLE `sessions` ADD `persistent` integer DEFAULT true NOT NULL;