import { sql } from 'drizzle-orm';
import { SHARE_VISIT_RETENTION_DAYS, SHARE_ZOOM_LABELS_MAX, type ShareBeaconBody } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { guard, runAtomic, type BatchItem } from '../db/atomic.js';
import { DAY_MS } from '../lib/billingMath.js';
import { aliveSql } from './share.js';

/**
 * SHARE VISITS (the anonymous funnel of outsiders who open a share link). Two tiny writes, nothing else:
 *
 *   - `recordVisit`: the page was opened. ONE guarded batch: the guard checks the link is alive (unknown, expired and revoked are NOT told apart),
 *     then a row is inserted once per (link, browser id) - a repeat is ignored, so reloads never inflate anything. The owner of the link is copied
 *     onto the row (a dentist id, not case data), so the numbers survive the link being purged.
 *   - `recordBeacon`: the page reports how long it was open, how far it was scrolled and which button was tapped. ONE statement that can only
 *     RAISE the time and the scroll (max), so a late or replayed beacon cannot lower anything. A browser we never saw simply updates nothing.
 *
 * The row holds a random id the visitor's browser made up, times, two small numbers and a button name. No IP, no account, no case. Link insights (a Pro thing) add what Cloudflare itself says about the FIRST
 * request (the country code, the region and the city: `places`), the kind of screen the browser reported (phone / tablet / PC) and, in `share_zooms`, how often each picture GROUP was opened full screen (a plain
 * label such as "Frontal smile"). An IP address is not among them, here or anywhere else.
 */

/** Cloudflare's own facts about a request (`request.cf`), reduced to the three places we keep. Anything that does not look like a place name is dropped. */
export interface Place {
  country: string | null;
  region: string | null;
  city: string | null;
}
const placeWord = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const t = v.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60);
  return t || null;
};
export function placeOf(cf: unknown): Place {
  const o = (cf && typeof cf === 'object' ? cf : {}) as Record<string, unknown>;
  const country = typeof o.country === 'string' && /^[A-Za-z]{2}$/.test(o.country) ? o.country.toUpperCase() : null;
  return { country, region: placeWord(o.region), city: placeWord(o.city) };
}

/** Record the first visit of this browser to this link. False when the link is not alive (answered as "gone"). */
export async function recordVisit(db: Db, shareId: string, visitor: string, now: number, place: Place = { country: null, region: null, city: null }): Promise<boolean> {
  const items: BatchItem<'sqlite'>[] = [
    guard(db, sql`exists (select 1 from share_links where id = ${shareId} and ${aliveSql(now)})`),
    db.run(sql`insert into share_visits (id, share_id, visitor, owner_user_id, opened_at, last_seen_at, country, region, city)
      select ${crypto.randomUUID()}, ${shareId}, ${visitor}, user_id, ${now}, ${now}, ${place.country}, ${place.region}, ${place.city} from share_links where id = ${shareId}
      on conflict (share_id, visitor) do nothing`),
  ];
  return runAtomic(db, items);
}

/**
 * Raise this visit's time on the page / scroll and remember the button tapped. A visit that does not exist is ignored.
 * The LAST button tapped wins (`coalesce(new, cta)`, as it always did): a beacon without a button keeps what is stored, one with a button replaces it. So a visitor
 * who taps the end card and then the top bar is counted at the top bar; a visitor who taps "Log in" after a sign-up button is counted as login. The three sign-up
 * places, `login` and `forward` (the quiet "Forward" button) are stored as they are (migrations 0037 and 0038 widened the column's CHECK). `forward` is counted on its own in the funnel, never as a sign-up tap.
 */
export async function recordBeacon(db: Db, shareId: string, body: ShareBeaconBody, now: number): Promise<void> {
  // "Ask the doctor" and "Download the PDF" are NOT sign-up buttons: they never replace a sign-up tap in `cta` (the last sign-up tap stays counted); they are flags of their own.
  const side = body.cta === 'ask' || body.cta === 'download';
  const cta = side ? sql`coalesce(cta, ${body.cta})` : sql`coalesce(${body.cta ?? null}, cta)`;
  const update = sql`update share_visits set seconds = max(seconds, ${body.seconds}), scroll_pct = max(scroll_pct, ${body.scroll}), cta = ${cta},
      asked = max(asked, ${body.cta === 'ask' ? 1 : 0}), downloaded = max(downloaded, ${body.cta === 'download' ? 1 : 0}), device = coalesce(device, ${body.device ?? null}), last_seen_at = ${now}
    where share_id = ${shareId} and visitor = ${body.visitor}`;
  const labels = [...new Set((body.zoomed ?? []).map((l) => String(l).replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 40)).filter((l) => l.length > 0))];
  if (labels.length === 0) {
    await db.run(update);
    return;
  }
  // The pictures opened full screen since the last beacon: one counted row per picture group, at most 40 groups per link, only for a visit we know.
  const items: BatchItem<'sqlite'>[] = [
    db.run(update),
    ...labels.map((label) =>
      db.run(sql`insert into share_zooms (share_id, label, n)
        select ${shareId}, ${label}, 1 where exists (select 1 from share_visits where share_id = ${shareId} and visitor = ${body.visitor})
          and ((select count(*) from share_zooms where share_id = ${shareId}) < ${SHARE_ZOOM_LABELS_MAX} or exists (select 1 from share_zooms where share_id = ${shareId} and label = ${label}))
        on conflict (share_id, label) do update set n = n + 1`),
    ),
  ];
  await db.batch(items as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]]);
}

/** The delete statement for visit rows past their retention (180 days). Run inside the Insights batch. */
export const purgeOldVisitsSql = (now: number) => sql`delete from share_visits where opened_at < ${now - SHARE_VISIT_RETENTION_DAYS * DAY_MS}`;
