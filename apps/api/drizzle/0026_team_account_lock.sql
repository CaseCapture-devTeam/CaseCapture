-- Team cases, the account lock: one key pair per ACCOUNT, so the cases shared with a dentist open on any device right after they sign in (see packages/shared/src/teamCase.ts).
--   * team_account_keys: one row per account. `public_key` is the PUBLIC half of the pair (RSA-OAEP 2048, SPKI, base64url; it is also listed in team_devices under the reserved device id, so boxes for the account work like device boxes).
--   * `wrapped_key` is the PRIVATE half, locked on the dentist's device with a key derived from their password (PBKDF2-SHA256 with `salt` and `iterations`, then AES-256-GCM). It is CIPHERTEXT the server cannot open: it only stores and hands it back to its owner.
-- It only ADDS one table; a Worker that does not know account locks yet keeps working on the same database.
CREATE TABLE `team_account_keys` (
	`user_id` text PRIMARY KEY NOT NULL,
	`public_key` text NOT NULL,
	`wrapped_key` text NOT NULL,
	`salt` text NOT NULL,
	`iterations` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "team_account_keys_public_key_check" CHECK(length("team_account_keys"."public_key") BETWEEN 380 AND 420),
	CONSTRAINT "team_account_keys_wrapped_key_check" CHECK(length("team_account_keys"."wrapped_key") BETWEEN 1500 AND 2400),
	CONSTRAINT "team_account_keys_salt_check" CHECK(length("team_account_keys"."salt") = 22)
);
