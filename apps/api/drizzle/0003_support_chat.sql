CREATE TABLE `support_messages` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`thread_id` text NOT NULL,
	`sender` text NOT NULL,
	`author_id` text,
	`body` text NOT NULL,
	`kind` text DEFAULT 'text' NOT NULL,
	`meta` text,
	`bot_key` text,
	`client_id` text,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	FOREIGN KEY (`thread_id`) REFERENCES `support_threads`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`author_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "support_messages_sender_check" CHECK("support_messages"."sender" IN ('user', 'staff', 'bot')),
	CONSTRAINT "support_messages_kind_check" CHECK("support_messages"."kind" IN ('text', 'quick_replies')),
	CONSTRAINT "support_messages_body_check" CHECK(length("support_messages"."body") >= 1 AND length("support_messages"."body") <= 2000)
);
--> statement-breakpoint
CREATE INDEX `support_messages_thread_idx` ON `support_messages` (`thread_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `support_messages_client_unique` ON `support_messages` (`thread_id`,`client_id`);--> statement-breakpoint
CREATE TABLE `support_threads` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`needs_human` integer DEFAULT false NOT NULL,
	`last_message_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`last_user_message_at` integer,
	`unread_staff` integer DEFAULT 0 NOT NULL,
	`unread_user` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "support_threads_status_check" CHECK("support_threads"."status" IN ('open', 'resolved')),
	CONSTRAINT "support_threads_unread_check" CHECK("support_threads"."unread_staff" >= 0 AND "support_threads"."unread_user" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `support_threads_user_unique` ON `support_threads` (`user_id`);--> statement-breakpoint
CREATE INDEX `support_threads_inbox_idx` ON `support_threads` (`status`,`last_message_at`);--> statement-breakpoint
-- Existing databases already hold permission rows for the roles: give the two roles that answer dentists the new permission.
UPDATE `role_permissions` SET `permissions` = json_insert(`permissions`, '$[#]', 'support.reply') WHERE `role` IN ('manager', 'support') AND NOT EXISTS (SELECT 1 FROM json_each(`role_permissions`.`permissions`) WHERE `value` = 'support.reply');
