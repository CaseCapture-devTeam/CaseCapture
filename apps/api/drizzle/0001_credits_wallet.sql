CREATE TABLE `wallet_ledger` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`amount` integer NOT NULL,
	`case_ref` text,
	`cycle` integer,
	`payment_request_id` text,
	`actor_id` text,
	`reason` text,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`payment_request_id`) REFERENCES `payment_requests`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "wallet_ledger_kind_check" CHECK("wallet_ledger"."kind" IN ('topup', 'bonus', 'charge', 'adjustment', 'refund')),
	CONSTRAINT "wallet_ledger_amount_check" CHECK("wallet_ledger"."amount" <> 0),
	CONSTRAINT "wallet_ledger_sign_check" CHECK(("wallet_ledger"."kind" IN ('topup', 'bonus', 'refund') AND "wallet_ledger"."amount" > 0) OR ("wallet_ledger"."kind" = 'charge' AND "wallet_ledger"."amount" < 0) OR "wallet_ledger"."kind" = 'adjustment'),
	CONSTRAINT "wallet_ledger_charge_check" CHECK("wallet_ledger"."kind" <> 'charge' OR ("wallet_ledger"."case_ref" IS NOT NULL AND "wallet_ledger"."cycle" IS NOT NULL)),
	CONSTRAINT "wallet_ledger_reason_check" CHECK("wallet_ledger"."reason" IS NULL OR length("wallet_ledger"."reason") <= 300)
);
--> statement-breakpoint
CREATE INDEX `wallet_ledger_user_created_idx` ON `wallet_ledger` (`user_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `wallet_ledger_charge_unique` ON `wallet_ledger` (`user_id`,`case_ref`,`cycle`) WHERE "wallet_ledger"."kind" = 'charge';--> statement-breakpoint
CREATE UNIQUE INDEX `wallet_ledger_request_kind_unique` ON `wallet_ledger` (`payment_request_id`,`kind`) WHERE "wallet_ledger"."payment_request_id" IS NOT NULL AND "wallet_ledger"."kind" IN ('topup', 'bonus');--> statement-breakpoint
-- DROP TABLE payment_requests runs an implicit DELETE that fires "ON DELETE SET NULL" on subscriptions.source_request_id.
-- Keep the links aside and put them back once the rebuilt table exists (nothing else references payment_requests with data).
CREATE TABLE `__sub_request_backup` AS SELECT `id`, `source_request_id` FROM `subscriptions` WHERE `source_request_id` IS NOT NULL;--> statement-breakpoint
CREATE TABLE `__new_payment_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`plan_id` text,
	`billing` text,
	`pack_id` text,
	`amount` integer NOT NULL,
	`method` text NOT NULL,
	`reference_code` text NOT NULL,
	`topup_amount` integer,
	`topup_bonus` integer,
	`client_request_id` text,
	`sender_phone` text NOT NULL,
	`transaction_ref` text NOT NULL,
	`receipt_file_id` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`admin_note` text,
	`decided_by` text,
	`decided_at` integer,
	`current_plan_snapshot` text NOT NULL,
	`preview` text NOT NULL,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`plan_id`) REFERENCES `plans`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`pack_id`) REFERENCES `packs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`receipt_file_id`) REFERENCES `files`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`decided_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "payment_requests_kind_check" CHECK("__new_payment_requests"."kind" IN ('plan', 'pack', 'topup')),
	CONSTRAINT "payment_requests_billing_check" CHECK("__new_payment_requests"."billing" IS NULL OR "__new_payment_requests"."billing" IN ('monthly', 'yearly')),
	CONSTRAINT "payment_requests_method_check" CHECK("__new_payment_requests"."method" IN ('instapay', 'vodafone_cash')),
	CONSTRAINT "payment_requests_status_check" CHECK("__new_payment_requests"."status" IN ('pending', 'approved', 'rejected', 'cancelled')),
	CONSTRAINT "payment_requests_amount_check" CHECK("__new_payment_requests"."amount" >= 0),
	CONSTRAINT "payment_requests_transaction_ref_check" CHECK(length("__new_payment_requests"."transaction_ref") BETWEEN 1 AND 64),
	CONSTRAINT "payment_requests_target_check" CHECK(("__new_payment_requests"."kind" = 'plan' AND "__new_payment_requests"."plan_id" IS NOT NULL AND "__new_payment_requests"."billing" IS NOT NULL AND "__new_payment_requests"."pack_id" IS NULL AND "__new_payment_requests"."topup_amount" IS NULL) OR ("__new_payment_requests"."kind" = 'pack' AND "__new_payment_requests"."pack_id" IS NOT NULL AND "__new_payment_requests"."plan_id" IS NULL AND "__new_payment_requests"."billing" IS NULL AND "__new_payment_requests"."topup_amount" IS NULL) OR ("__new_payment_requests"."kind" = 'topup' AND "__new_payment_requests"."topup_amount" IS NOT NULL AND "__new_payment_requests"."topup_amount" > 0 AND "__new_payment_requests"."plan_id" IS NULL AND "__new_payment_requests"."pack_id" IS NULL AND "__new_payment_requests"."billing" IS NULL)),
	CONSTRAINT "payment_requests_topup_bonus_check" CHECK("__new_payment_requests"."topup_bonus" IS NULL OR "__new_payment_requests"."topup_bonus" >= 0)
);
--> statement-breakpoint
INSERT INTO `__new_payment_requests`("id", "user_id", "kind", "plan_id", "billing", "pack_id", "amount", "method", "reference_code", "client_request_id", "sender_phone", "transaction_ref", "receipt_file_id", "status", "admin_note", "decided_by", "decided_at", "current_plan_snapshot", "preview", "created_at", "updated_at") SELECT "id", "user_id", "kind", "plan_id", "billing", "pack_id", "amount", "method", "reference_code", "client_request_id", "sender_phone", "transaction_ref", "receipt_file_id", "status", "admin_note", "decided_by", "decided_at", "current_plan_snapshot", "preview", "created_at", "updated_at" FROM `payment_requests`;--> statement-breakpoint
DROP TABLE `payment_requests`;--> statement-breakpoint
ALTER TABLE `__new_payment_requests` RENAME TO `payment_requests`;--> statement-breakpoint
UPDATE `subscriptions` SET `source_request_id` = (SELECT b.`source_request_id` FROM `__sub_request_backup` b WHERE b.`id` = `subscriptions`.`id`) WHERE `id` IN (SELECT `id` FROM `__sub_request_backup`);--> statement-breakpoint
DROP TABLE `__sub_request_backup`;--> statement-breakpoint
CREATE UNIQUE INDEX `payment_requests_reference_code_unique` ON `payment_requests` (`reference_code`);--> statement-breakpoint
CREATE UNIQUE INDEX `payment_requests_user_client_request_unique` ON `payment_requests` (`user_id`,`client_request_id`);--> statement-breakpoint
CREATE INDEX `payment_requests_status_created_idx` ON `payment_requests` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `payment_requests_user_created_idx` ON `payment_requests` (`user_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `__new_quota_ledger` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`case_uuid` text NOT NULL,
	`event_id` text NOT NULL,
	`source` text NOT NULL,
	`period_start` integer,
	`counted_at` integer NOT NULL,
	`overage` integer DEFAULT false NOT NULL,
	`cycle` integer DEFAULT 1 NOT NULL,
	`reason` text,
	`charged` integer DEFAULT 0 NOT NULL,
	`event_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "quota_ledger_source_check" CHECK("__new_quota_ledger"."source" IN ('trial', 'plan', 'bonus', 'wallet')),
	CONSTRAINT "quota_ledger_cycle_check" CHECK("__new_quota_ledger"."cycle" >= 1),
	CONSTRAINT "quota_ledger_reason_check" CHECK("__new_quota_ledger"."reason" IS NULL OR "__new_quota_ledger"."reason" IN ('first', 'window_expired', 'photos_replaced')),
	CONSTRAINT "quota_ledger_charged_check" CHECK("__new_quota_ledger"."charged" >= 0)
);
--> statement-breakpoint
INSERT INTO `__new_quota_ledger`("id", "user_id", "case_uuid", "event_id", "source", "period_start", "counted_at", "overage") SELECT "id", "user_id", "case_uuid", "event_id", "source", "period_start", "counted_at", "overage" FROM `quota_ledger`;--> statement-breakpoint
DROP TABLE `quota_ledger`;--> statement-breakpoint
ALTER TABLE `__new_quota_ledger` RENAME TO `quota_ledger`;--> statement-breakpoint
CREATE UNIQUE INDEX `quota_ledger_user_case_cycle_unique` ON `quota_ledger` (`user_id`,`case_uuid`,`cycle`);--> statement-breakpoint
CREATE INDEX `quota_ledger_user_counted_idx` ON `quota_ledger` (`user_id`,`counted_at`);--> statement-breakpoint
ALTER TABLE `users` ADD `wallet_balance` integer DEFAULT 0 NOT NULL;