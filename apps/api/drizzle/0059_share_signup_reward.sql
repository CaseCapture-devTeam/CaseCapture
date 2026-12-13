-- SHARE A CASE, PAID: a colleague who joined from a dentist's shared case can pay that dentist free cases (engagement.referrals.shareCredits). The reward is a
-- row in `referral_rewards` like an invite reward (one row per new colleague, ever: an invite code and a share can never both pay); `source` says which.
-- Additive: every existing row is an invite reward.
ALTER TABLE `referral_rewards` ADD `source` text DEFAULT 'invite' NOT NULL;
