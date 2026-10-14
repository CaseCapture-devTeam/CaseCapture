import { sql } from 'drizzle-orm';
import { SHARE_ATTRIBUTION_DAILY_CAP, SHARE_ATTRIBUTION_DAYS, SHARE_NOTICE_COOLDOWN_MS } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import type { BatchItem } from '../db/atomic.js';
import { DAY_MS } from '../lib/billingMath.js';

/**
 * COLLEAGUES WHO JOINED FROM A DENTIST'S SHARES (the count behind the sharer medal, see packages/shared/src/shareMedal.ts).
 *
 * HOW A SIGN-UP IS CREDITED. A visitor who opens a shared case leaves a `share_visits` row (an anonymous browser id, the link's public id and, copied from the
 * link at that moment, the SHARING DENTIST's id: `owner_user_id`). That row is kept for 180 days, long after the link itself died (a link lives at most a day
 * after its first open), so the credit does NOT depend on the `share_links` row still existing. When the visitor taps a sign-up button the page puts the link's
 * public id (never its key) in the sign-up address; the register call sends that id and the browser's visit id, and `attributeShareStmt` resolves them to the
 * sharer INSIDE the batch that creates the account. The result is one column, `users.signup_share_owner`, written once and never changed.
 *
 * WHEN IT COUNTS. Only while the new account's e-mail is confirmed and the account is active (`joinedCountSql`): so an unconfirmed account, a suspended one
 * and a made-up address count for nothing. One account counts for one sharer (the first, the column is written once). Never the sharer's own account.
 *
 * WHAT THE SHARER LEARNS. A number, and a bell notice without a name and without a case. Never the new dentist's name, e-mail, phone or anything about the case.
 */

/**
 * The statement that credits the sharer, to put right after the user insert in the account-creation batch. It sets `signup_share_owner` only when ALL hold:
 *  - the visit (this link, this browser) exists, was opened within the last {@link SHARE_ATTRIBUTION_DAYS} days and knows its sharer;
 *  - the sharer is an active dentist whom the owner has not stopped from inviting (`referral_blocked`, the same switch the invite reward respects);
 *  - the sharer has been credited with fewer than {@link SHARE_ATTRIBUTION_DAILY_CAP} new accounts in the last 24 hours;
 *  - this browser has not already brought in another credited account (one browser, one colleague: no farming accounts from one device);
 *  - the new account is a dentist account, and its own id is not the sharer's.
 * A failed condition simply leaves the column empty: the account is created either way.
 */
export function attributeShareStmt(db: Db, o: { userId: string; shareId: string; visitor: string; now: number }): BatchItem<'sqlite'> {
  const since = o.now - SHARE_ATTRIBUTION_DAYS * DAY_MS;
  const dayAgo = o.now - DAY_MS;
  return db.run(sql`update users set signup_share_owner = (
      select v.owner_user_id from share_visits v
      join users s on s.id = v.owner_user_id and s.status = 'active' and s.role = 'user' and s.referral_blocked = 0 and s.id <> ${o.userId}
      where v.share_id = ${o.shareId} and v.visitor = ${o.visitor} and v.opened_at >= ${since}
        and (select count(*) from users c where c.signup_share_owner = s.id and c.created_at >= ${dayAgo}) < ${SHARE_ATTRIBUTION_DAILY_CAP}
    )
    where id = ${o.userId} and role = 'user' and signup_share_owner is null
      and not exists (select 1 from users b where b.signup_visitor = ${o.visitor} and b.id <> ${o.userId} and b.signup_share_owner is not null)`);
}

/** The count of colleagues who joined from `userId`'s shares: confirmed e-mail, active dentist account. One indexed read (`users_signup_share_owner_idx`). */
export const joinedCountSql = (userId: string) =>
  sql`select count(*) as v from users where signup_share_owner = ${userId} and email_verified_at is not null and status = 'active' and role = 'user'`;

/**
 * The bell notice "a colleague joined from a case you shared", as a statement for the batch that confirms the new account's e-mail. It must come BEFORE the
 * statement that sets `email_verified_at` (it only fires for an account that is not confirmed yet, so a second confirmation never repeats it). At most ONE such
 * notice per sharer per hour whatever the number of colleagues (the count itself is always exact). It carries no data: no name, no case, no actor.
 */
export function shareJoinedNoticeStmt(db: Db, userId: string, now: number): BatchItem<'sqlite'> {
  return db.run(sql`insert into notifications (id, user_id, type, data, created_at)
    select ${crypto.randomUUID()}, u.signup_share_owner, 'share_signup', '{}', ${now}
    from users u
    where u.id = ${userId} and u.email_verified_at is null and u.status = 'active' and u.role = 'user' and u.signup_share_owner is not null
      and exists (select 1 from users o where o.id = u.signup_share_owner and o.status = 'active' and o.role = 'user')
      and not exists (select 1 from notifications n where n.user_id = u.signup_share_owner and n.type = 'share_signup' and n.created_at > ${now - SHARE_NOTICE_COOLDOWN_MS})`);
}
