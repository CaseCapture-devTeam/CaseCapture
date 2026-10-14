import { sql } from 'drizzle-orm';
import { SHARE_VISIT_RETENTION_DAYS, type ShareBeaconBody } from '@casecapture/shared';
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
 * The row holds a random id the visitor's browser made up, times, two small numbers and a button name. No IP, no account, no case.
 */

/** Record the first visit of this browser to this link. False when the link is not alive (answered as "gone"). */
export async function recordVisit(db: Db, shareId: string, visitor: string, now: number): Promise<boolean> {
  const items: BatchItem<'sqlite'>[] = [
    guard(db, sql`exists (select 1 from share_links where id = ${shareId} and ${aliveSql(now)})`),
    db.run(sql`insert into share_visits (id, share_id, visitor, owner_user_id, opened_at, last_seen_at)
      select ${crypto.randomUUID()}, ${shareId}, ${visitor}, user_id, ${now}, ${now} from share_links where id = ${shareId}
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
  await db.run(sql`update share_visits set seconds = max(seconds, ${body.seconds}), scroll_pct = max(scroll_pct, ${body.scroll}), cta = coalesce(${body.cta ?? null}, cta), last_seen_at = ${now}
    where share_id = ${shareId} and visitor = ${body.visitor}`);
}

/** The delete statement for visit rows past their retention (180 days). Run inside the Insights batch. */
export const purgeOldVisitsSql = (now: number) => sql`delete from share_visits where opened_at < ${now - SHARE_VISIT_RETENTION_DAYS * DAY_MS}`;
