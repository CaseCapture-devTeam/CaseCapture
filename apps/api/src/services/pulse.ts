import { sql } from 'drizzle-orm';
import { TEAM_CASE_DAYS, TEAM_CASE_SERVER_SLACK_DAYS, type PulseResponse } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { selectBatch } from '../db/atomic.js';
import { supportSummaryFrom, supportSummaryQueries } from './support.js';
import { subscriptionsFingerprintSql } from './subscriptions.js';
import { DRIVE_BEAT_KEY } from './prefs.js';
import { TIME_ZONE_KEY } from './timeZone.js';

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
 * `prefs`: every row of `user_prefs` of the account except the Drive beat and the time zone (a server-internal note that no device reads back). That is the synced preferences AND the two server-internal rows (the clinic logo and the
 * library file), so a logo or library change moves it as well. The beat has its own part (`drive`): a beat after every upload would otherwise make every device pull its preferences again.
 */
const prefsQuery = (userId: string) =>
  sql`select count(*) || ':' || coalesce(max(updated_at), 0) || ':' || coalesce(sum(updated_at), 0) as fp from user_prefs where user_id = ${userId} and key <> ${DRIVE_BEAT_KEY} and key <> ${TIME_ZONE_KEY}`;

/** `drive`: when a device last said "my Google Drive changed" (the server's clock; 0 when never). A time only. */
const driveQuery = (userId: string) => sql`select coalesce(max(updated_at), 0) as fp from user_prefs where user_id = ${userId} and key = ${DRIVE_BEAT_KEY}`;

/**
 * `profile`: what the app shows about the account. Every write path (profile answers, Google Drive hint, e-mail verification, password, staff
 * actions, marketing choice) sets `updated_at`; the two time columns are listed as well because they are what the app reads from the row.
 */
const profileQuery = (userId: string) =>
  sql`select updated_at || ':' || coalesce(email_verified_at, 0) || ':' || coalesce(drive_connected_at, 0) as fp from users where id = ${userId}`;

/**
 * `licence`: every PER-ACCOUNT input of the licence card (`issueLicence`): the subscriptions (count, dates, statuses, last change), the wallet balance,
 * the owner's trial-limit override for this dentist, the colleagues who joined from the dentist's shares (a count: the sharer medal is part of the card), the cases and patient pages charged (`quota_ledger`, and how many of its rows are free first pages: that is what the licence's `patientPages.freeLeft` is made of), the wallet movements (`wallet_ledger`: top-ups, gifts,
 * charges) and the extra-case packs (`bonus_credits`). The global settings it also reads (prices, features, trial size) are left out.
 */
const licenceQuery = (userId: string) =>
  sql`select ${subscriptionsFingerprintSql(userId)}
    || ',' || (select coalesce(max(updated_at), 0) from subscriptions where user_id = ${userId})
    || ',' || (select wallet_balance || ':' || coalesce(trial_limit_override, -1) from users where id = ${userId})
    || ',' || (select count(*) from quota_ledger where user_id = ${userId})
    || ',' || (select count(*) from quota_ledger where user_id = ${userId} and source = 'free_page')
    || ',' || (select count(*) from quota_ledger where user_id = ${userId} and source = 'free_team')
    || ',' || (select count(*) from quota_ledger where user_id = ${userId} and source = 'free_video')
    || ',' || (select count(*) || ':' || coalesce(sum(amount), 0) from wallet_ledger where user_id = ${userId})
    || ',' || (select count(*) || ':' || coalesce(sum(cases), 0) from bonus_credits where user_id = ${userId})
    || ',' || (select count(*) from users where signup_share_owner = ${userId} and email_verified_at is not null and status = 'active' and role = 'user') as fp`;

/** `bell`: how many notifications there are, the newest one's time, and how many are still unread (reading one moves the last number). */
const bellQuery = (userId: string) =>
  sql`select count(*) || ':' || coalesce(max(created_at), 0) || ':' || coalesce(sum(case when read_at is null then 1 else 0 end), 0) as fp from notifications where user_id = ${userId}`;

/**
 * `team`: the team cases the account leads or actively belongs to (alive ones): how many, the latest change and a sum of revisions and entry counts. A new
 * entry, a publish, a join, a removal or a role change moves it; a case that expires or is stopped drops out of it. The last part is the account's own device
 * boxes (how many, and the newest one's time; absent while there are none): a box stored for, or taken from, one of its devices moves it. Ids, counts and times only.
 */
const teamQuery = (userId: string, now: number) =>
  sql`select count(*) || ':' || coalesce(max(c.changed_at), 0) || ':' || coalesce(sum(c.body_rev + c.entry_count), 0)
    || coalesce((select ':' || b.n || '.' || b.newest from (select count(*) as n, max(kb.created_at) as newest from team_key_boxes kb where kb.user_id = ${userId}) b where b.n > 0), '') as fp from team_cases c
    where c.active_at > ${now - (TEAM_CASE_DAYS + TEAM_CASE_SERVER_SLACK_DAYS) * 86_400_000}
      and (c.lead_id = ${userId} or exists (select 1 from team_members tm where tm.team_case_id = c.id and tm.user_id = ${userId} and tm.removed_at is null))`;

/** How many cases of the account are counted on any device and not deleted (anonymous rows: a random id and totals, see case_fingerprints). */
const casesQuery = (userId: string) => sql`select count(*) as n from case_fingerprints where user_id = ${userId} and deleted_at is null`;

/**
 * The pulse of one account. `build` is the id of the running deployment (config BUILD_ID). `now` is used by the parts that depend on the clock
 * (a team case expires 180 days after its last activity); every other part depends on stored data only.
 */
export async function getPulse(db: Db, userId: string, now: number, build: string): Promise<PulseResponse> {
  const [prefs, drive, profile, licence, bell, settingsRows, threadRows, cases, team] = await selectBatch(db, [
    prefsQuery(userId),
    driveQuery(userId),
    profileQuery(userId),
    licenceQuery(userId),
    bellQuery(userId),
    ...supportSummaryQueries(userId),
    casesQuery(userId),
    teamQuery(userId, now),
  ]);
  return {
    build,
    prefs: fp(prefs),
    drive: fp(drive),
    profile: fp(profile),
    licence: fp(licence),
    bell: fp(bell),
    team: fp(team),
    support: supportSummaryFrom(settingsRows!, threadRows!),
    casesElsewhere: Number(cases?.[0]?.n ?? 0),
  };
}
