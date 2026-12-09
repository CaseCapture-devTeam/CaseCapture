import { sql } from 'drizzle-orm';
import {
  PATIENT_TAPS,
  PATIENT_TAP_BITS,
  SHARE_INSIGHT_DAYS,
  SHARE_READ_TO_END_PCT,
  SHARE_VISIT_RETENTION_DAYS,
  type PatientBeaconBody,
  type PatientPageInsightsDto,
  type PatientReviewSummaryDto,
  type PatientTap,
} from '@casecapture/shared';
import { guard, rowsOfBatchEntry, runAtomic, type BatchItem } from '../db/atomic.js';
import type { Db } from '../db/client.js';
import { num } from '../db/sql.js';
import { ApiError } from '../lib/errors.js';
import { DAY_MS } from '../lib/billingMath.js';
import { aliveSql } from './patientPages.js';
import { planKindSql } from './shareLimits.js';
import { placeOf, type Place } from './shareVisits.js';

/**
 * PATIENT-PAGE VISITS (the anonymous counts behind a patient page's insights; the contract is packages/shared/src/patientInsights.ts). Two tiny public writes and one read for the owner:
 *
 *   - `recordPatientVisit`: the page was opened. ONE guarded batch: the guard checks the page is alive (unknown, stopped and expired are NOT told apart); a row is inserted once per (page, browser id), so reloads never
 *     inflate anything; old rows of this page (past 180 days) go; and a page holds at most 5000 rows. The country and region are Cloudflare's own facts about the request; an IP address is not kept anywhere.
 *   - `recordPatientBeacon`: how long the page stayed open, how far it was scrolled, what kind of screen, which card was tapped. ONE statement that can only RAISE the time and the scroll; a card tapped sets its bit
 *     (the NAME of a card, never what the patient typed); turning notifications off clears the notification bit. A browser we never saw updates nothing.
 *   - `patientPageInsights` (the owner only): ONE batch. Everyone gets the basics; the Pro details are only read for a Pro dentist.
 */

/** A page keeps at most this many visit rows (a patient page is opened by a handful of people). */
const PATIENT_VISITS_PER_PAGE_MAX = 5000;

/** Record the first visit of this browser to this page. False when the page is not alive (answered as "gone"). */
export async function recordPatientVisit(db: Db, pageId: string, visitor: string, now: number, place: Place = { country: null, region: null, city: null }): Promise<boolean> {
  const items: BatchItem<'sqlite'>[] = [
    guard(db, sql`exists (select 1 from patient_pages where id = ${pageId} and ${aliveSql(now)})`),
    db.run(sql`delete from patient_page_visits where page_id = ${pageId} and opened_at < ${now - SHARE_VISIT_RETENTION_DAYS * DAY_MS}`),
    db.run(sql`delete from patient_page_visits where page_id = ${pageId} and id in (select id from patient_page_visits where page_id = ${pageId} order by opened_at asc limit 1) and (select count(*) from patient_page_visits where page_id = ${pageId}) >= ${PATIENT_VISITS_PER_PAGE_MAX}`),
    db.run(sql`insert into patient_page_visits (id, page_id, visitor, opened_at, last_seen_at, country, region)
      select ${crypto.randomUUID()}, ${pageId}, ${visitor}, ${now}, ${now}, ${place.country}, ${place.region}
      on conflict (page_id, visitor) do nothing`),
  ];
  return runAtomic(db, items);
}

/** Raise this visit's time / scroll and remember the card tapped. A visit that does not exist is ignored. ONE statement. */
export async function recordPatientBeacon(db: Db, pageId: string, body: PatientBeaconBody, now: number): Promise<void> {
  const tap = body.tap;
  const set = tap && tap !== 'notify_off' ? PATIENT_TAP_BITS[tap] : 0;
  const clear = tap === 'notify_off' ? PATIENT_TAP_BITS.notify : 0;
  const scroll = body.scroll ?? null;
  await db.run(sql`update patient_page_visits set seconds = max(seconds, ${body.seconds}),
      scroll_pct = case when ${scroll} is null then scroll_pct else max(coalesce(scroll_pct, 0), ${scroll}) end,
      device = coalesce(device, ${body.device ?? null}),
      taps = (taps | ${set}) & ~${clear},
      last_seen_at = ${now}
    where page_id = ${pageId} and visitor = ${body.visitor}`);
}

export { placeOf };

/**
 * `GET /patient-pages/:id/insights`: the numbers of ONE page, in ONE batch. People are the distinct browsers that opened it; `opens` is the larger of the page's own counter and the people. 404 `page_gone` for a page that is
 * not theirs. Everyone gets the basics; a Pro dentist gets `details` too (device kinds, read to the end, which cards were tapped, places, the 14-day line). Old rows of this page are deleted on the way.
 */
export async function patientPageInsights(db: Db, userId: string, id: string, now: number): Promise<PatientPageInsightsDto> {
  const since = now - SHARE_INSIGHT_DAYS * DAY_MS + 1;
  const mine = sql`exists (select 1 from patient_pages where id = ${id} and user_id = ${userId})`;
  const bit = (t: PatientTap) => sql.raw(`coalesce(sum((taps & ${PATIENT_TAP_BITS[t]}) != 0), 0) as tap_${t}`);
  const raw = (await db.batch([
    db.run(sql`delete from patient_page_visits where page_id = ${id} and opened_at < ${now - SHARE_VISIT_RETENTION_DAYS * DAY_MS} and ${mine}`),
    db.all(sql`select ${planKindSql(userId, now)} as kind, (select engine_at from patient_pages where id = ${id} and user_id = ${userId}) as engine_at, (select open_count from patient_pages where id = ${id} and user_id = ${userId}) as opens,
        (select last_opened_at from patient_pages where id = ${id} and user_id = ${userId}) as last_at, ${mine} as there`),
    db.all(sql`select count(*) as people, coalesce(sum(device = 'phone'), 0) as phone, coalesce(sum(device = 'tablet'), 0) as tablet, coalesce(sum(device = 'pc'), 0) as pc,
        coalesce(sum(scroll_pct is not null), 0) as measured, coalesce(sum(scroll_pct >= ${SHARE_READ_TO_END_PCT}), 0) as read_end, ${sql.join(PATIENT_TAPS.map(bit), sql`, `)}
      from patient_page_visits where page_id = ${id} and ${mine}`),
    db.all(sql`select coalesce(nullif(region, ''), country) as name, country, count(*) as n from patient_page_visits
      where page_id = ${id} and ${mine} and coalesce(nullif(region, ''), country) is not null group by name, country order by n desc, name limit 3`),
    db.all(sql`select cast((opened_at - ${since}) / ${DAY_MS} as integer) as d, count(*) as n from patient_page_visits where page_id = ${id} and ${mine} and opened_at >= ${since} group by d`),
  ] as unknown as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]])) as unknown as unknown[];
  const head = rowsOfBatchEntry(raw[1])[0];
  if (!head || num(head.there) !== 1) throw new ApiError(404, 'page_gone', 'This page is no longer available.');
  const stats = rowsOfBatchEntry(raw[2])[0] ?? {};
  const people = num(stats.people);
  const lastAt = head.last_at === null || head.last_at === undefined ? null : num(head.last_at);
  const basics = { opens: Math.max(num(head.opens), people), lastOpenedAt: lastAt, people };
  // The details are Pro, or a page that used the free engine (services/patientEngine.ts).
  if (head.kind !== 'pro' && (head.engine_at === null || head.engine_at === undefined)) return { ...basics, pro: false, details: null };
  const days = Array.from({ length: SHARE_INSIGHT_DAYS }, () => 0);
  for (const r of rowsOfBatchEntry(raw[4])) {
    const d = num(r.d);
    if (d >= 0 && d < SHARE_INSIGHT_DAYS) days[d] = num(r.n);
  }
  const taps = Object.fromEntries(PATIENT_TAPS.map((t) => [t, num(stats[`tap_${t}`])])) as Record<PatientTap, number>;
  return {
    ...basics,
    pro: true,
    details: {
      devices: { phone: num(stats.phone), tablet: num(stats.tablet), pc: num(stats.pc) },
      measured: num(stats.measured),
      readToEnd: num(stats.read_end),
      taps,
      places: rowsOfBatchEntry(raw[3]).map((r) => ({ name: String(r.name), country: r.country ? String(r.country) : null, count: num(r.n) })),
      days,
    },
  };
}

/**
 * Review invitations opened since `since`, over all of the owner's patient pages: how many browsers tapped the Google and the Facebook button on a visit last seen since then. ONE statement. Everyone may ask; only a
 * Pro dentist (or one whose free engine cases are in use) gets numbers: the patient page offers the buttons only to those, so any other dentist's pages hold none.
 */
export async function patientReviewSummary(db: Db, userId: string, since: number, now: number): Promise<PatientReviewSummaryDto> {
  const rows = await db.all<Record<string, unknown>>(
    sql`select ${planKindSql(userId, now)} as kind, exists (select 1 from patient_pages where user_id = ${userId} and engine_at is not null) as used,
      coalesce((select sum((v.taps & ${PATIENT_TAP_BITS.review_google}) != 0) from patient_page_visits v join patient_pages p on p.id = v.page_id where p.user_id = ${userId} and v.last_seen_at >= ${since}), 0) as google,
      coalesce((select sum((v.taps & ${PATIENT_TAP_BITS.review_facebook}) != 0) from patient_page_visits v join patient_pages p on p.id = v.page_id where p.user_id = ${userId} and v.last_seen_at >= ${since}), 0) as facebook`,
  );
  const row = rows[0] ?? {};
  if (row.kind !== 'pro' && num(row.used) !== 1) return { pro: false, google: 0, facebook: 0 };
  return { pro: true, google: num(row.google), facebook: num(row.facebook) };
}
