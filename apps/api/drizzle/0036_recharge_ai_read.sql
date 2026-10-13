-- Recharge: the payment screenshot is read by an AI service on OUR server. Only additions: one nullable column on payment_requests (what the reader said) and one new table (one numbers-only row per read, for the hourly limit, the daily AI budget and the usage lines). Nothing existing changes.
CREATE TABLE `receipt_reads` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`request_id` text,
	`source` text NOT NULL,
	`provider` text NOT NULL,
	`model` text,
	`ok` integer NOT NULL,
	`reason` text,
	`ms` integer DEFAULT 0 NOT NULL,
	`input_tokens` integer,
	`output_tokens` integer,
	`cost_micro_usd` integer,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "receipt_reads_source_check" CHECK("receipt_reads"."source" IN ('submit', 'reread'))
);
--> statement-breakpoint
CREATE INDEX `receipt_reads_created_idx` ON `receipt_reads` (`created_at`);--> statement-breakpoint
CREATE INDEX `receipt_reads_user_created_idx` ON `receipt_reads` (`user_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `payment_requests` ADD `ai_json` text;