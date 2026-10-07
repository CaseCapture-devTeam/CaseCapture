import { sql } from 'drizzle-orm';
import type { PulseResponse } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { selectBatch } from '../db/atomic.js';
import { supportSummaryFrom, supportSummaryQueries } from './support.js';
import { subscriptionsFingerprintSql } from './subscriptions.js';

/**
 * The pulse (GET /v1/me/pulse): a handful of short fingerprints that tell an open app WHICH part of the account changed, so it refreshes only that part.
 * Every dentist's open app asks every ~20 seconds, so the whole answer is ONE database call (one batch of selects) and nothing is written.
 *
 * A fingerprint is built in SQL as text (sums of millisecond times can pass what a JavaScript number holds exactly) and is only ever compared for
 * equality. Each one must MOVE whenever the data behind it changes, and stay identical when nothing did:
 *  - a count alone misses an edit, a latest-time alone misses a row that was written with an OLD time (a backdated preference) or deleted, so the
 *    fingerprints combine a count, the latest time and a sum of times;
 *  - account-level facts only (counts and times of the account's own rows). Nothing about a case, and nothing readable.
 * The owner's global settings are not part of it (the app already refreshes those every few minutes).
 */

type Row = Record<string, unknown>;
const fp = (rows: readonly Row[] | undefined): string => {
  const v = rows?.[0]?.fp;
  return v === null || v === undefined ? '0' : String(v);
};

/**
 * `prefs`: every row of `user_prefs` of the account. That is the synced preferences AND the two server-internal rows (the clinic logo and the
 * library file), so a logo or library change moves it as well.
 */
const prefsQuery = (userId: string) =>
  sql`select count(*) || ':' || coalesce(max(updated_at), 0) || ':' || coalesce(sum(updated_at), 0) as fp from user_prefs where user_id = ${userId}`;

/**
 * `profile`: what the app shows about the account. Every write path (profile answers, Google Drive hint, e-mail verification, password, staff
 * actions, marketing choice) sets `updated_at`; the two time columns are listed as well because they are what the app reads from the row.
 */
const profileQuery = (userId: string) =>
  sql`select updated_at || ':' || coalesce(email_verified_at, 0) || ':' || coalesce(drive_connected_at, 0) as fp from users where id = ${userId}`;

/**
 * `licence`: every PER-ACCOUNT input of the licence card (`issueLicence`): the subscriptions (count, dates, statuses, last change), the wallet balance,
 * the owner's trial-limit override for this dentist, the cases and patient pages charged (`quota_ledger`, and how many of its rows are free first pages: that is what the licence's `patientPages.freeLeft` is made of), the wallet movements (`wallet_ledger`: top-ups, gifts,
 * charges) and the extra-case packs (`bonus_credits`). The global settings it also reads (prices, features, trial size) are left out.
 */
const licenceQuery = (userId: string) =>
  sql`select ${subscriptionsFingerprintSql(userId)}
    || ',' || (select coalesce(max(updated_at), 0) from subscriptions where user_id = ${userId})
    || ',' || (select wallet_balance || ':' || coalesce(trial_limit_override, -1) from users where id = ${userId})
    || ',' || (select count(*) from quota_ledger where user_id = ${userId})
    || ',' || (select count(*) from quota_ledger where user_id = ${userId} and source = 'free_page')
    || ',' || (select count(*) from quota_ledger where user_id = ${userId} and source = 'free_team')
    || ',' || (select count(*) || ':' || coalesce(sum(amount), 0) from wallet_ledger where user_id = ${userId})
    || ',' || (select count(*) || ':' || coalesce(sum(cases), 0) from bonus_credits where user_id = ${userId}) as fp`;

/** `bell`: how many notifications there are, the newest one's time, and how many are still unread (reading one moves the last number). */
const bellQuery = (userId: string) =>
  sql`select count(*) || ':' || coalesce(max(created_at), 0) || ':' || coalesce(sum(case when read_at is null then 1 else 0 end), 0) as fp from notifications where user_id = ${userId}`;

/** How many cases of the account are counted on any device and not deleted (anonymous rows: a random id and totals, see case_fingerprints). */
const casesQuery = (userId: string) => sql`select count(*) as n from case_fingerprints where user_id = ${userId} and deleted_at is null`;

/**
 * The pulse of one account. `build` is the id of the running deployment (config BUILD_ID). `_now` is part of the signature so a part that depends
 * on the clock can be added without changing the callers; today every part depends on stored data only.
 */
export async function getPulse(db: Db, userId: string, _now: number, build: string): Promise<PulseResponse> {
  const [prefs, profile, licence, bell, settingsRows, threadRows, cases] = await selectBatch(db, [
    prefsQuery(userId),
    profileQuery(userId),
    licenceQuery(userId),
    bellQuery(userId),
    ...supportSummaryQueries(userId),
    casesQuery(userId),
  ]);
  return {
    build,
    prefs: fp(prefs),
    profile: fp(profile),
    licence: fp(licence),
    bell: fp(bell),
    support: supportSummaryFrom(settingsRows!, threadRows!),
    casesElsewhere: Number(cases?.[0]?.n ?? 0),
  };
}
