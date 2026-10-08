-- Phone notifications (Web Push) for team cases: one row per phone/browser that allowed them (see packages/shared/src/push.ts). The endpoint is unique, so a device belongs to one account at a time. The keys here are the subscription's own (public key + auth secret of the push), never a login or a patient word.
-- It only ADDS one table, so a Worker that does not know it yet keeps working on the same database.
CREATE TABLE `push_subscriptions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`endpoint` text NOT NULL,
	`p256dh` text NOT NULL,
	`auth` text NOT NULL,
	`lang` text NOT NULL,
	`created_at` integer NOT NULL,
	`seen_at` integer NOT NULL,
	`failed_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "push_subscriptions_lang_check" CHECK("push_subscriptions"."lang" IN ('en', 'ar'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `push_subscriptions_endpoint_unique` ON `push_subscriptions` (`endpoint`);--> statement-breakpoint
CREATE INDEX `push_subscriptions_user_idx` ON `push_subscriptions` (`user_id`);