-- Yearly pool: a yearly subscription gives the whole year's cases as ONE pool (cases per month x 12 + the plan's yearly bonus cases).
-- plans.yearly_bonus_cases: the bonus a plan adds to its yearly pool (0 = none, so every existing plan is unchanged).
-- subscriptions.pool_cases: the pool of ONE subscription, fixed when it is bought. NULL = no pool: the cases reset every month exactly as before
-- (every existing subscription, monthly or yearly, keeps NULL and so keeps its monthly resets until it ends). Two plain ADD COLUMN statements, no data steps.
ALTER TABLE `plans` ADD `yearly_bonus_cases` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `subscriptions` ADD `pool_cases` integer;
