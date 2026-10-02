ALTER TABLE `referral_rewards` ADD `inviter_hold` text;--> statement-breakpoint
ALTER TABLE `users` ADD `referral_blocked` integer DEFAULT false NOT NULL;