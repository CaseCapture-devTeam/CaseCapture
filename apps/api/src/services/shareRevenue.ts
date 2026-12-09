import { localDayNumber } from '@casecapture/shared';
import { and, eq, sql } from 'drizzle-orm';
import {
  SHARE_ASKS_PER_LINK_MAX,
  SHARE_ASKS_PER_OWNER_MAX,
  SHARE_ASK_RETENTION_DAYS,
  SHARE_EXTRA_DAYS,
  SHARE_INSIGHT_DAYS,
  SHARE_PDF_MAX_BYTES,
  SHARE_PW_BOX_RE,
  SHARE_READ_TO_END_PCT,
  isShareSlug,
  shareDownloadRef,
  sharePwRoundsOk,
  type BuyShareExtraBody,
  type ShareAskDto,
  type ShareDto,
  type ShareExtraDto,
  type ShareInsightsDto,
  type ShareOptionsBody,
} from '@casecapture/shared';
import { isUniqueViolation, queryRows, rowsOfBatchEntry, type BatchItem } from '../db/atomic.js';
import { shareLinks } from '../db/schema.js';
import { num } from '../db/sql.js';
import { ApiError } from '../lib/errors.js';
import { DAY_MS, endAfterDays } from '../lib/billingMath.js';
import { timeZoneValueSql, zoneFromValue } from './timeZone.js';
import { newStorageKey } from './files.js';
import { noticePushStmt, emitProbe } from './pushNotify.js';
import { emitNudge } from './live.js';
import { aliveSql, deleteShareBlobs, toShareDto, SHARE_ROW_COLUMNS, type ShareDeps, type ShareRow } from './share.js';
import { planKindSql } from './shareLimits.js';

/**
 * THE INCOME SIDE OF SHARE LINKS (round 37, set 6). Everything here keeps the privacy rule: the server stores ciphertext, counts and plain labels, never anything readable about a patient.
 *   - Pro options: a readable name (`/dr/<handle>/<slug>`), "no expiry", a password (the page key wrapped by a password-made key on the dentist's device; we store the wrapped key and can open nothing).
 *   - The viewer's PDF: a second encrypted file under the same link (a Pro link has it included; another dentist paid one credit for it, which the device charged first).
 *   - "One more link": the paid extra (the device charged 1 credit through `POST /v1/charges`; here it is registered, once per id).
 *   - Link insights and a viewer's question (a lead, locked in the viewer's browser with the dentist's account key).
 */

const MAX_EXTRAS_ALIVE = 20;

const mineAlive = (userId: string, id: string, now: number) => sql`id = ${id} and user_id = ${userId} and ${aliveSql(now)}`;

// ---------------------------------------------------------------- Pro options

/**
 * `PUT /share/:id/options`: the Pro-only choices of one link. 403 `share_pro_only` when the dentist is not on a Pro plan, 404 when the link is not theirs or is no longer alive, 409 `share_needs_handle` for a readable
 * name without a portfolio address and 409 `share_slug_taken` when the dentist already uses that name. Turning "no expiry" on writes the page's bytes again without an expiry in the file store (so they do not vanish while
 * nobody opens the link); the new bytes go under a new key first, like an update.
 */
export async function setShareOptions(deps: ShareDeps, userId: string, id: string, body: ShareOptionsBody, now: number): Promise<ShareDto> {
  const { db, storage } = deps;
  if (body.slug !== undefined && body.slug !== null && !isShareSlug(body.slug)) throw new ApiError(422, 'share_slug_invalid', 'That name cannot be used in an address.');
  if (body.pwBox !== undefined && body.pwBox !== null && (!SHARE_PW_BOX_RE.test(body.pwBox) || !sharePwRoundsOk(body.pwBox))) throw new ApiError(422, 'share_pw_invalid', 'That password lock does not look right.');
  const [row] = await queryRows<Record<string, unknown>>(
    db,
    sql`select ${planKindSql(userId, now)} as kind, (select handle from portfolio_pages where user_id = ${userId}) as handle,
      (select storage_key from share_links where ${mineAlive(userId, id, now)}) as storage_key, (select no_expiry from share_links where ${mineAlive(userId, id, now)}) as no_expiry`,
  );
  if (row?.kind !== 'pro') throw new ApiError(403, 'share_pro_only', 'This is part of the Pro plan.');
  if (!row.storage_key) throw new ApiError(404, 'not_found', 'Share link not found.');
  if (typeof body.slug === 'string' && !row.handle) throw new ApiError(409, 'share_needs_handle', 'Choose your public address first.');

  const parts: ReturnType<typeof sql>[] = [];
  if (body.slug !== undefined) parts.push(sql`slug = ${body.slug}`);
  if (body.pwBox !== undefined) parts.push(sql`pw_box = ${body.pwBox}`);
  let newKey: string | null = null;
  if (body.noExpiry !== undefined) {
    parts.push(sql`no_expiry = ${body.noExpiry ? 1 : 0}`);
    if (body.noExpiry && num(row.no_expiry) !== 1) {
      // The bytes must not run out in the file store while an unopened link is still alive.
      const bytes = await storage.get(String(row.storage_key));
      if (bytes) {
        newKey = newStorageKey();
        await storage.put(newKey, bytes, 'application/octet-stream');
        parts.push(sql`storage_key = ${newKey}`);
      }
    }
  }
  let ok = false;
  try {
    if (parts.length > 0) {
      const done = await db.all<{ id: string }>(sql`update share_links set ${sql.join(parts, sql`, `)} where ${mineAlive(userId, id, now)} returning id`);
      if (done.length === 0) throw new ApiError(404, 'not_found', 'Share link not found.');
    }
    ok = true;
  } catch (e) {
    if (isUniqueViolation(e)) throw new ApiError(409, 'share_slug_taken', 'You already use that name for another link.');
    throw e;
  } finally {
    if (!ok && newKey) await deleteShareBlobs(storage, [newKey]);
  }
  if (newKey) await deleteShareBlobs(storage, [String(row.storage_key)]);
  const [fresh] = await queryRows<Record<string, unknown>>(db, sql`select ${SHARE_ROW_COLUMNS} from share_links where ${mineAlive(userId, id, now)}`);
  if (!fresh) throw new ApiError(404, 'not_found', 'Share link not found.');
  return toShareDto(fresh as unknown as ShareRow);
}

// ---------------------------------------------------------------- the viewer's PDF

/**
 * `PUT /share/:id/pdf`: store the case's PDF, encrypted on the device with the link's own key, as the link's second file. A Pro dentist always may; any other dentist must have paid the one credit of
 * this link (the device charged `share_download` first: the ledger row is the proof, like a patient page). The file has no expiry in the file store (the link's open renews only the page), and goes when the link goes.
 * 404 when the link is not theirs or no longer alive, 402 `share_download_unpaid` without Pro and without the credit, 413 over 15 MB.
 */
export async function putSharePdf(deps: ShareDeps, userId: string, id: string, bytes: Uint8Array, now: number): Promise<ShareDto> {
  const { db, storage } = deps;
  if (bytes.byteLength === 0) throw new ApiError(422, 'share_empty', 'There is nothing to share.');
  if (bytes.byteLength > SHARE_PDF_MAX_BYTES) throw new ApiError(413, 'share_pdf_too_large', 'This PDF is too large.');
  const ref = shareDownloadRef(id);
  const [row] = await queryRows<Record<string, unknown>>(
    db,
    sql`select ${planKindSql(userId, now)} as kind, exists (select 1 from quota_ledger where user_id = ${userId} and case_uuid = ${ref} and kind = 'share_download') as paid,
      (select pdf_key from share_links where ${mineAlive(userId, id, now)}) as pdf_key, exists (select 1 from share_links where ${mineAlive(userId, id, now)}) as there`,
  );
  if (!row || num(row.there) !== 1) throw new ApiError(404, 'not_found', 'Share link not found.');
  if (row.kind !== 'pro' && num(row.paid) !== 1) throw new ApiError(402, 'share_download_unpaid', 'A PDF download for this link has not been paid for.');
  const key = newStorageKey();
  await storage.put(key, bytes, 'application/octet-stream');
  let ok = false;
  try {
    const done = await db.all<{ id: string }>(sql`update share_links set pdf_key = ${key}, pdf_size = ${bytes.byteLength} where ${mineAlive(userId, id, now)} returning id`);
    if (done.length === 0) throw new ApiError(404, 'not_found', 'Share link not found.');
    ok = true;
  } finally {
    if (!ok) await deleteShareBlobs(storage, [key]);
  }
  if (row.pdf_key) await deleteShareBlobs(storage, [String(row.pdf_key)]);
  const [fresh] = await queryRows<Record<string, unknown>>(db, sql`select ${SHARE_ROW_COLUMNS} from share_links where ${mineAlive(userId, id, now)}`);
  if (!fresh) throw new ApiError(404, 'not_found', 'Share link not found.');
  return toShareDto(fresh as unknown as ShareRow);
}

/** `DELETE /share/:id/pdf`: switch the download off (the file goes). False when the link is not theirs / has no PDF. */
export async function deleteSharePdf(deps: ShareDeps, userId: string, id: string, now: number): Promise<boolean> {
  const { db, storage } = deps;
  const [row] = await queryRows<Record<string, unknown>>(db, sql`select pdf_key from share_links where ${mineAlive(userId, id, now)}`);
  if (!row?.pdf_key) return false;
  await db.run(sql`update share_links set pdf_key = null, pdf_size = null where ${mineAlive(userId, id, now)} and pdf_key = ${String(row.pdf_key)}`);
  await deleteShareBlobs(storage, [String(row.pdf_key)]);
  return true;
}

/** The encrypted PDF of an alive link, or null (no PDF, or the link is not alive: not told apart). ONE statement then the file store. A viewer's download counts nothing by itself (the page reports the tap). */
export async function openSharePdf(deps: ShareDeps, id: string, now: number): Promise<Uint8Array | null> {
  const { db, storage } = deps;
  const [row] = await db.select({ pdfKey: shareLinks.pdfKey }).from(shareLinks).where(and(eq(shareLinks.id, id), aliveSql(now))).limit(1);
  if (!row?.pdfKey) return null;
  return storage.get(row.pdfKey);
}

// ---------------------------------------------------------------- "One more link"

const toExtra = (r: Record<string, unknown>): ShareExtraDto => ({ id: String(r.id), shareId: r.share_id ? String(r.share_id) : null, startsAt: num(r.starts_at), endsAt: num(r.ends_at) });

/**
 * `POST /share/extras`: register an extra link the dentist paid for (the device charged 1 credit through `POST /v1/charges`, kind `share_extra`, with `id` as the case reference: the ledger row is the proof, like a
 * patient page's). Once per id (a retry returns the same extra and writes nothing more). Without `shareId` the extra is free to ride on the next link the dentist makes; with `shareId` it RENEWS that link's extra: the 30 days start
 * when the old extra ends (or now, when it already ended). At most 20 extras alive at once. 402 `share_extra_unpaid` without the credit, 404 for a link that is not theirs or no longer alive.
 */
export async function registerShareExtra(deps: ShareDeps, userId: string, body: BuyShareExtraBody, now: number): Promise<ShareExtraDto> {
  const { db } = deps;
  const [prior] = await queryRows<Record<string, unknown>>(db, sql`select id, user_id, share_id, starts_at, ends_at from share_extras where id = ${body.id}`);
  if (prior) {
    if (String(prior.user_id) !== userId) throw new ApiError(409, 'share_extra_exists', 'That extra link belongs to someone else.');
    return toExtra(prior);
  }
  let startsAt = now;
  if (body.shareId) {
    const [link] = await queryRows<Record<string, unknown>>(db, sql`select (select max(ends_at) from share_extras where share_id = ${body.shareId}) as last_end from share_links where ${mineAlive(userId, body.shareId, now)}`);
    if (!link) throw new ApiError(404, 'not_found', 'Share link not found.');
    startsAt = Math.max(now, num(link.last_end));
  }
  // 30 CALENDAR days at the same clock time on Egypt's calendar (the date "ends 18 Nov" the dentist reads), not 30 x 24 hours
  const endsAt = endAfterDays(startsAt, SHARE_EXTRA_DAYS);
  const items: BatchItem<'sqlite'>[] = [
    db.all(sql`insert into share_extras (id, user_id, share_id, starts_at, ends_at, created_at)
      select ${body.id}, ${userId}, ${body.shareId ?? null}, ${startsAt}, ${endsAt}, ${now}
      where exists (select 1 from quota_ledger where user_id = ${userId} and case_uuid = ${body.id} and kind = 'share_extra')
        and (select count(*) from share_extras where user_id = ${userId} and ends_at > ${now}) < ${MAX_EXTRAS_ALIVE}
      on conflict (id) do nothing returning id`),
  ];
  const raw = (await db.batch(items as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown as unknown[];
  if (rowsOfBatchEntry(raw[0]).length === 0) {
    const [again] = await queryRows<Record<string, unknown>>(db, sql`select id, user_id, share_id, starts_at, ends_at from share_extras where id = ${body.id}`);
    if (again && String(again.user_id) === userId) return toExtra(again);
    const [paid] = await queryRows<Record<string, unknown>>(db, sql`select exists (select 1 from quota_ledger where user_id = ${userId} and case_uuid = ${body.id} and kind = 'share_extra') as paid`);
    if (num(paid?.paid) !== 1) throw new ApiError(402, 'share_extra_unpaid', 'That extra link has not been paid for.');
    throw new ApiError(409, 'share_extras_full', 'You already have the most extra links allowed.');
  }
  return { id: body.id, shareId: body.shareId ?? null, startsAt, endsAt };
}

// ---------------------------------------------------------------- Pro: insights

/**
 * `GET /share/:id/insights` (Pro): the numbers of ONE link, in ONE batch. People are the distinct browsers that opened it; places come from Cloudflare's own facts about the first request (city, else region, with the
 * country; never an IP address, which is not stored anywhere); the device kind is what the visitor's browser reported; "read to the end" is a scroll of 90% or more; the pictures opened full screen are plain group names;
 * the 14-day line counts the people who first opened it on each day. 403 `share_pro_only` otherwise, 404 for a link that is not theirs (alive or not: the numbers outlive the link for a while, but only the owner sees them).
 */
export async function shareInsights(deps: ShareDeps, userId: string, id: string, now: number): Promise<ShareInsightsDto> {
  const { db } = deps;
  // The last 14 calendar days on the dentist's own calendar, today the last one. The rows are read from a little further back and put into days below, with the dentist's zone
  // (the database has no time zones), so a day is a real day even across a clock change.
  const since = now - (SHARE_INSIGHT_DAYS + 1) * DAY_MS;
  const raw = (await db.batch([
    db.all(sql`select ${planKindSql(userId, now)} as kind, ${timeZoneValueSql(sql`${userId}`)} as tz, (select open_count from share_links where id = ${id} and user_id = ${userId}) as opens, exists (select 1 from share_links where id = ${id} and user_id = ${userId}) as there`),
    db.all(sql`select count(*) as people, coalesce(sum(device = 'phone'), 0) as phone, coalesce(sum(device = 'tablet'), 0) as tablet, coalesce(sum(device = 'pc'), 0) as pc,
        coalesce(sum(scroll_pct >= ${SHARE_READ_TO_END_PCT}), 0) as read_end, coalesce(sum(asked), 0) as asked, coalesce(sum(downloaded), 0) as downloaded
      from share_visits where share_id = ${id} and owner_user_id = ${userId}`),
    db.all(sql`select coalesce(nullif(city, ''), nullif(region, '')) as name, country, count(*) as n from share_visits
      where share_id = ${id} and owner_user_id = ${userId} and coalesce(nullif(city, ''), nullif(region, '')) is not null group by name, country order by n desc, name limit 3`),
    db.all(sql`select label, n from share_zooms where share_id = ${id} and exists (select 1 from share_links where id = ${id} and user_id = ${userId}) order by n desc, label limit 3`),
    db.all(sql`select opened_at from share_visits where share_id = ${id} and owner_user_id = ${userId} and opened_at >= ${since} order by opened_at desc limit 5000`),
  ] as unknown as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown as unknown[];
  const head = rowsOfBatchEntry(raw[0])[0];
  if (head?.kind !== 'pro') throw new ApiError(403, 'share_pro_only', 'This is part of the Pro plan.');
  if (num(head.there) !== 1) throw new ApiError(404, 'not_found', 'Share link not found.');
  const stats = rowsOfBatchEntry(raw[1])[0] ?? {};
  const days = Array.from({ length: SHARE_INSIGHT_DAYS }, () => 0);
  const zone = zoneFromValue(head.tz);
  const today = localDayNumber(now, zone);
  for (const r of rowsOfBatchEntry(raw[4])) {
    const d = SHARE_INSIGHT_DAYS - 1 - (today - localDayNumber(num(r.opened_at), zone));
    if (d >= 0 && d < SHARE_INSIGHT_DAYS) days[d] = (days[d] ?? 0) + 1;
  }
  const devices = { phone: num(stats.phone), tablet: num(stats.tablet), pc: num(stats.pc) };
  return {
    opens: Math.max(num(head.opens), num(stats.people)),
    people: num(stats.people),
    places: rowsOfBatchEntry(raw[2]).map((r) => ({ name: String(r.name), country: r.country ? String(r.country) : null, count: num(r.n) })),
    devices,
    readToEnd: num(stats.read_end),
    zoomed: rowsOfBatchEntry(raw[3]).map((r) => ({ label: String(r.label), count: num(r.n) })),
    days,
    asked: num(stats.asked),
    downloaded: num(stats.downloaded),
  };
}

// ---------------------------------------------------------------- Pro: a viewer's question (a lead)

/** What the viewer's page needs to lock a question: the dentist's account public key, when the link is alive, its owner is on Pro and has an account lock. Null otherwise (one answer for all of those). ONE statement. */
export async function askKeyOf(deps: ShareDeps, shareId: string, now: number): Promise<string | null> {
  const [row] = await queryRows<Record<string, unknown>>(
    deps.db,
    sql`select ak.public_key as public_key from share_links join team_account_keys ak on ak.user_id = share_links.user_id
      where share_links.id = ${shareId} and ${aliveSql(now)} and ${planKindSql(sql`share_links.user_id`, now)} = 'pro'`,
  );
  return row?.public_key ? String(row.public_key) : null;
}

/**
 * Store one locked question. ONE guarded batch (one database call): the link must be alive and its owner on Pro with an account lock; a link keeps at most 50 questions and a dentist 200 (a full inbox refuses the new one);
 * questions older than 90 days are deleted; the row holds the box and nothing else; the owner gets ONE generic bell notice ("New question about a shared case": no text, no number) and a phone notice. The viewer's
 * browser made the box with the account public key, so we store ciphertext only. 'gone' = the link cannot take a question (answered like a dead link), 'full' = the inbox is full.
 */
export async function createShareAsk(deps: ShareDeps, shareId: string, box: string, now: number): Promise<'ok' | 'gone' | 'full'> {
  const { db } = deps;
  const askId = crypto.randomUUID();
  const ready = sql`share_links.id = ${shareId} and ${aliveSql(now)} and ${planKindSql(sql`share_links.user_id`, now)} = 'pro'`;
  const items: BatchItem<'sqlite'>[] = [
    db.run(sql`delete from share_asks where created_at < ${now - SHARE_ASK_RETENTION_DAYS * DAY_MS}`),
    db.all(sql`select 1 as ok from share_links join team_account_keys ak on ak.user_id = share_links.user_id where ${ready}`),
    db.run(sql`insert into share_asks (id, share_id, owner_user_id, box, created_at)
      select ${askId}, share_links.id, share_links.user_id, ${box}, ${now} from share_links join team_account_keys ak on ak.user_id = share_links.user_id
      where ${ready}
        and (select count(*) from share_asks where share_id = share_links.id) < ${SHARE_ASKS_PER_LINK_MAX}
        and (select count(*) from share_asks where owner_user_id = share_links.user_id) < ${SHARE_ASKS_PER_OWNER_MAX}`),
    db.run(sql`insert into notifications (id, user_id, type, data, created_at)
      select ${crypto.randomUUID()}, a.owner_user_id, 'share_ask', '{}', ${now} from share_asks a where a.id = ${askId}`),
    db.all(sql`select owner_user_id as owner from share_asks where id = ${askId}`),
    noticePushStmt(db, { now, recipientIn: sql`select owner_user_id from share_asks where id = ${askId}`, types: ['share_ask'] }),
  ];
  const raw = (await db.batch(items as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown as unknown[];
  if (rowsOfBatchEntry(raw[1]).length === 0) return 'gone';
  const stored = rowsOfBatchEntry(raw[4])[0];
  if (!stored) return 'full';
  emitProbe(raw[5]);
  emitNudge(String(stored.owner), 'bell');
  return 'ok';
}

/** The dentist's locked questions, newest first (their device opens each box with the account lock). One statement. */
export async function listShareAsks(deps: ShareDeps, userId: string, now: number): Promise<ShareAskDto[]> {
  const rows = await queryRows<Record<string, unknown>>(
    deps.db,
    sql`select id, share_id, box, created_at from share_asks where owner_user_id = ${userId} and created_at >= ${now - SHARE_ASK_RETENTION_DAYS * DAY_MS} order by created_at desc, id limit ${SHARE_ASKS_PER_OWNER_MAX}`,
  );
  return rows.map((r) => ({ id: String(r.id), shareId: String(r.share_id), box: String(r.box), createdAt: num(r.created_at) }));
}

/** Forget one question (their own only). Idempotent. */
export async function deleteShareAsk(deps: ShareDeps, userId: string, id: string): Promise<void> {
  await deps.db.run(sql`delete from share_asks where id = ${id} and owner_user_id = ${userId}`);
}

