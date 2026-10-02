-- Google Drive backup is now ON for every dentist by default (the app does not read the flag yet; a later release does).
-- No table changes. Two data steps, each safe on an empty database (every UPDATE matches no row) and on one with data.
-- Only the one key `driveBackup` is touched: every other feature flag, price and setting stays exactly as stored.
-- (a) The trial features stored by the owner (app_settings.trial_features). Without a stored row the code default (now true) applies.
UPDATE `app_settings`
SET `value` = json_set(`value`, '$.driveBackup', json('true')),
    `updated_at` = cast((julianday('now') - 2440587.5) * 86400000 as integer)
WHERE `key` = 'trial_features' AND CASE WHEN json_valid(`value`) THEN json_type(`value`) = 'object' ELSE 0 END;
--> statement-breakpoint
-- (b) Every plan, including inactive and removed ones (so a plan switched on again later keeps the new default):
-- plans.features is a JSON object ({formats, watermark, branding, driveBackup, templates, maxDevices, prioritySupport}).
UPDATE `plans`
SET `features` = json_set(`features`, '$.driveBackup', json('true')),
    `updated_at` = cast((julianday('now') - 2440587.5) * 86400000 as integer)
WHERE CASE WHEN json_valid(`features`) THEN json_type(`features`) = 'object' ELSE 0 END;
