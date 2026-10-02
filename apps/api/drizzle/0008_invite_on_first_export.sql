-- "Invite a colleague" now pays when the invited dentist exports their FIRST case (not on their first payment), the free
-- trial for NEW accounts is 1 case, and the invite reward is 2 credits for the inviter / 1 for the new dentist with a monthly cap.
-- No table changes. Three data steps, each safe on an empty database (every UPDATE matches no row) and on a database with data.
-- (a) Keep existing accounts at the trial size they have today: copy the CURRENT trial size (the stored `trial_cases` setting,
-- else the built-in 3) into `trial_limit_override` for every account that has no personal limit yet. An account that already has
-- an override keeps it. A stored size below 1 cannot be written (the column only allows values above 0) and is left alone.
-- This MUST run before step (b).
UPDATE `users`
SET `trial_limit_override` = coalesce((SELECT CASE WHEN json_valid(`value`) AND json_type(`value`) IN ('integer', 'real') THEN cast(json_extract(`value`, '$') AS integer) END FROM `app_settings` WHERE `key` = 'trial_cases'), 3)
WHERE `trial_limit_override` IS NULL
  AND coalesce((SELECT CASE WHEN json_valid(`value`) AND json_type(`value`) IN ('integer', 'real') THEN cast(json_extract(`value`, '$') AS integer) END FROM `app_settings` WHERE `key` = 'trial_cases'), 3) > 0;
--> statement-breakpoint
-- (b) New accounts get 1 free trial case. Only when the owner setting is stored (without a row the code default, now 1, applies).
UPDATE `app_settings`
SET `value` = '1', `updated_at` = cast((julianday('now') - 2440587.5) * 86400000 as integer)
WHERE `key` = 'trial_cases';
--> statement-breakpoint
-- (c) Invite reward defaults: inviter 2, new dentist 1, at most 10 rewarded invites per inviter per month. Only when the engagement
-- settings are stored AND contain a referrals object; `enabled` and every other setting stay as they are. (Without a stored row the
-- code defaults, now 2 / 1 / 10, apply.)
UPDATE `app_settings`
SET `value` = json_set(`value`, '$.referrals.inviterCredits', 2, '$.referrals.inviteeCredits', 1, '$.referrals.monthlyCap', 10),
    `updated_at` = cast((julianday('now') - 2440587.5) * 86400000 as integer)
WHERE `key` = 'engagement' AND CASE WHEN json_valid(`value`) THEN json_type(`value`, '$.referrals') = 'object' ELSE 0 END;
