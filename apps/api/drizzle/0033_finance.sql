CREATE TABLE `finance_categories` (
	`id` text PRIMARY KEY NOT NULL,
	`name_en` text NOT NULL,
	`name_ar` text NOT NULL,
	`sort` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `finance_expenses` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`category` text NOT NULL,
	`kind` text NOT NULL,
	`amount` integer NOT NULL,
	`currency` text NOT NULL,
	`starts_on` text NOT NULL,
	`ends_on` text,
	`note` text,
	`source` text DEFAULT 'owner' NOT NULL,
	`created_by` text,
	`created_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	FOREIGN KEY (`category`) REFERENCES `finance_categories`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "finance_expenses_kind_check" CHECK("finance_expenses"."kind" IN ('once', 'monthly', 'yearly')),
	CONSTRAINT "finance_expenses_currency_check" CHECK("finance_expenses"."currency" IN ('EGP', 'USD')),
	CONSTRAINT "finance_expenses_source_check" CHECK("finance_expenses"."source" IN ('owner', 'meter')),
	CONSTRAINT "finance_expenses_amount_check" CHECK("finance_expenses"."amount" > 0)
);
--> statement-breakpoint
CREATE INDEX `finance_expenses_starts_idx` ON `finance_expenses` (`starts_on`);--> statement-breakpoint
CREATE TABLE `finance_rates` (
	`month` text PRIMARY KEY NOT NULL,
	`egp_per_usd` integer NOT NULL,
	`set_by` text,
	`set_at` integer DEFAULT (cast((julianday('now') - 2440587.5) * 86400000 as integer)) NOT NULL,
	FOREIGN KEY (`set_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "finance_rates_rate_check" CHECK("finance_rates"."egp_per_usd" > 0)
);
--> statement-breakpoint
-- Owner Console "Finance": expenses, the exchange rate kept per month, and the four ready-made expense groups. Only additions (three new tables); nothing existing changes.
INSERT INTO `finance_categories` (`id`, `name_en`, `name_ar`, `sort`) VALUES
	('server', 'Server and tools', 'الخادم والأدوات', 10),
	('marketing', 'Marketing', 'التسويق', 20),
	('people', 'People', 'الفريق', 30),
	('fees', 'Payment and bank fees', 'رسوم الدفع والبنك', 40);
