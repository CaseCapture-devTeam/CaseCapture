CREATE TABLE `support_attachments` (
	`id` text PRIMARY KEY NOT NULL,
	`message_id` integer NOT NULL,
	`thread_id` text NOT NULL,
	`storage_key` text NOT NULL,
	`mime` text NOT NULL,
	`size` integer NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	FOREIGN KEY (`message_id`) REFERENCES `support_messages`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`thread_id`) REFERENCES `support_threads`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "support_attachments_mime_check" CHECK("support_attachments"."mime" IN ('image/jpeg', 'image/png'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `support_attachments_message_unique` ON `support_attachments` (`message_id`);--> statement-breakpoint
CREATE INDEX `support_attachments_thread_idx` ON `support_attachments` (`thread_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `support_threads` ADD `resolved_at` integer;