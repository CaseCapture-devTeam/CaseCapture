-- CaseCapture: Egypt price list, October 2026 (owner decision 2026-10-15). For the TEST database.
--
--   Free start ............ 3 cases
--   Wallet ................ 20 EGP per credit (1 credit = 1 case), recharge from 100 EGP, chips 100 / 200 / 500,
--                           a 500 EGP recharge adds 50 EGP free (27 cases)
--   Basic ................. 150 EGP a month, 10 cases a month; yearly 1,500 EGP (2 months free)
--   Pro ................... 300 EGP a month, 25 cases a month; yearly 3,000 EGP; badge "Most popular"
--   The old "monthly" plan  archived (hidden from dentists, kept for history; restorable in Console -> Plans)
--   Packs ................. all removed (as before)
--
-- Safe to run twice: the second run changes nothing. Subscribers on an old plan keep it until it ends.
-- Apply (the owner or the builder decides when):
--   wrangler d1 execute <test-db-name> --remote --env preview --file apps/api/scripts/pricing-egypt-2026-10.sql
-- Money is in piasters (100 piasters = 1 EGP). The settings are read with a short delay (a few minutes) by the live app.
--
-- Made from apps/api/src/services/simplifyCatalog.ts; apps/api/src/scripts/pricingEgyptSql.test.ts checks that this file does the same thing.


INSERT INTO plans (id, code, name_en, name_ar, desc_en, desc_ar, price_monthly, price_yearly, cases_per_month, yearly_bonus_cases, features, badge, sort, active, removed_at, created_at, updated_at)
VALUES ('0b8c2d1e-6a4f-4c5b-9d3e-1f2a3b4c5d01', 'basic', 'Basic', 'أساسي', '10 cases every month. Unused cases do not carry over.', '10 حالات كل شهر. الحالات غير المستخدمة لا تُرحَّل.', 15000, 150000, 10, 0, '{"formats":["pptx","pdf","html"],"watermark":false,"branding":true,"driveBackup":true,"templates":true,"maxDevices":2,"prioritySupport":false}', NULL, 1, 1, NULL, (CAST(strftime('%s', 'now') AS INTEGER) * 1000), (CAST(strftime('%s', 'now') AS INTEGER) * 1000))
ON CONFLICT(code) DO UPDATE SET name_en = 'Basic', name_ar = 'أساسي', desc_en = '10 cases every month. Unused cases do not carry over.', desc_ar = '10 حالات كل شهر. الحالات غير المستخدمة لا تُرحَّل.', price_monthly = 15000, price_yearly = 150000, cases_per_month = 10, yearly_bonus_cases = 0, features = '{"formats":["pptx","pdf","html"],"watermark":false,"branding":true,"driveBackup":true,"templates":true,"maxDevices":2,"prioritySupport":false}', badge = NULL, sort = 1, active = 1, removed_at = NULL, updated_at = (CAST(strftime('%s', 'now') AS INTEGER) * 1000)
WHERE NOT (plans.name_en = 'Basic' AND plans.name_ar = 'أساسي' AND plans.desc_en = '10 cases every month. Unused cases do not carry over.' AND plans.desc_ar = '10 حالات كل شهر. الحالات غير المستخدمة لا تُرحَّل.' AND plans.price_monthly = 15000 AND plans.price_yearly = 150000 AND plans.cases_per_month IS 10 AND plans.yearly_bonus_cases = 0 AND plans.features = '{"formats":["pptx","pdf","html"],"watermark":false,"branding":true,"driveBackup":true,"templates":true,"maxDevices":2,"prioritySupport":false}' AND plans.badge IS NULL AND plans.sort = 1 AND plans.active = 1 AND plans.removed_at IS NULL);

INSERT INTO plans (id, code, name_en, name_ar, desc_en, desc_ar, price_monthly, price_yearly, cases_per_month, yearly_bonus_cases, features, badge, sort, active, removed_at, created_at, updated_at)
VALUES ('0b8c2d1e-6a4f-4c5b-9d3e-1f2a3b4c5d02', 'pro', 'Pro', 'احترافي', '25 cases every month. Unused cases do not carry over.', '25 حالة كل شهر. الحالات غير المستخدمة لا تُرحَّل.', 30000, 300000, 25, 0, '{"formats":["pptx","pdf","html"],"watermark":false,"branding":true,"driveBackup":true,"templates":true,"maxDevices":2,"prioritySupport":false}', 'popular', 2, 1, NULL, (CAST(strftime('%s', 'now') AS INTEGER) * 1000), (CAST(strftime('%s', 'now') AS INTEGER) * 1000))
ON CONFLICT(code) DO UPDATE SET name_en = 'Pro', name_ar = 'احترافي', desc_en = '25 cases every month. Unused cases do not carry over.', desc_ar = '25 حالة كل شهر. الحالات غير المستخدمة لا تُرحَّل.', price_monthly = 30000, price_yearly = 300000, cases_per_month = 25, yearly_bonus_cases = 0, features = '{"formats":["pptx","pdf","html"],"watermark":false,"branding":true,"driveBackup":true,"templates":true,"maxDevices":2,"prioritySupport":false}', badge = 'popular', sort = 2, active = 1, removed_at = NULL, updated_at = (CAST(strftime('%s', 'now') AS INTEGER) * 1000)
WHERE NOT (plans.name_en = 'Pro' AND plans.name_ar = 'احترافي' AND plans.desc_en = '25 cases every month. Unused cases do not carry over.' AND plans.desc_ar = '25 حالة كل شهر. الحالات غير المستخدمة لا تُرحَّل.' AND plans.price_monthly = 30000 AND plans.price_yearly = 300000 AND plans.cases_per_month IS 25 AND plans.yearly_bonus_cases = 0 AND plans.features = '{"formats":["pptx","pdf","html"],"watermark":false,"branding":true,"driveBackup":true,"templates":true,"maxDevices":2,"prioritySupport":false}' AND plans.badge IS 'popular' AND plans.sort = 2 AND plans.active = 1 AND plans.removed_at IS NULL);

-- Free start: 3 cases.
INSERT INTO app_settings (key, value, updated_at) VALUES ('trial_cases', '3', (CAST(strftime('%s', 'now') AS INTEGER) * 1000))
ON CONFLICT(key) DO UPDATE SET value = '3', updated_at = (CAST(strftime('%s', 'now') AS INTEGER) * 1000)
WHERE app_settings.value <> '3';

UPDATE plans SET active = 0, updated_at = (CAST(strftime('%s', 'now') AS INTEGER) * 1000) WHERE code NOT IN ('basic', 'pro') AND removed_at IS NULL AND active = 1;

UPDATE packs SET removed_at = (CAST(strftime('%s', 'now') AS INTEGER) * 1000), active = 0, updated_at = (CAST(strftime('%s', 'now') AS INTEGER) * 1000) WHERE removed_at IS NULL;

INSERT INTO app_settings (key, value, updated_at) VALUES ('credits', '{"enabled":true,"pricePerCase":2000,"tiers":[{"pay":50000,"bonus":5000}],"minTopup":10000,"topupAmounts":[10000,20000,50000],"freeWindowDays":30,"photoChangeThresholdPct":50}', (CAST(strftime('%s', 'now') AS INTEGER) * 1000))
ON CONFLICT(key) DO UPDATE SET value = json_set(app_settings.value, '$.pricePerCase', 2000, '$.tiers', json('[{"pay":50000,"bonus":5000}]'), '$.minTopup', 10000, '$.topupAmounts', json('[10000,20000,50000]')), updated_at = (CAST(strftime('%s', 'now') AS INTEGER) * 1000)
WHERE app_settings.value <> json_set(app_settings.value, '$.pricePerCase', 2000, '$.tiers', json('[{"pay":50000,"bonus":5000}]'), '$.minTopup', 10000, '$.topupAmounts', json('[10000,20000,50000]'));
