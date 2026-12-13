import { randomUUID } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { DENTIST_SEARCH_LIMIT, STAGE_NOTICE_DAILY_MAX, type DentistMatch, type StageNoticeResponse } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { runAtomicProbe, type BatchItem } from '../db/atomic.js';
import { likeCi, likePattern, num } from '../db/sql.js';
import { noticePushStmt } from './pushNotify.js';
import { emitPush } from './pushOutbox.js';
import { ApiError } from '../lib/errors.js';
import { emitNudge } from './live.js';

/**
 * The colleague search behind the "Specialist" field of a treatment stage, and "Notify" for a colleague picked there.
 *
 * Who can be found: an ACTIVE account with the plain dentist role (`role = 'user'`: every console role is staff, never listed), who is not the
 * caller, and whose name contains the typed text. Every such dentist is found: there is no switch to hide from the search. What is shown: the id, the
 * name, the specialty code and the governorate code, nothing else (the SELECT lists exactly these four columns, so a phone number or an e-mail address
 * cannot slip into an answer).
 *
 * ONE database call. Best matches first: the name starts with the text, then a word of the name starts with it, then it appears inside a word.
 */

/**
 * THE one definition of "a colleague": an active account with the plain dentist role who is not `callerId`. `alias` is the users table alias in the
 * surrounding query. The search, the stage notice and an in-app team invite all use it, so "who can be found", "who can be notified" and "who can be
 * invited" can never disagree.
 */
export function activeColleagueSql(alias: string, callerId: string): SQL {
  const u = sql.raw(alias);
  return sql`(${u}.role = 'user' and ${u}.status = 'active' and ${u}.id <> ${callerId})`;
}

interface Row {
  id: string;
  name: string;
  specialty: string | null;
  governorate: string | null;
}

export async function searchDentists(db: Db, callerId: string, text: string): Promise<DentistMatch[]> {
  // `contains` is `%text%` with the LIKE wildcards of the text escaped; cutting the first `%` gives "starts with", and a space in front "a word starts with".
  const contains = likePattern(text);
  const prefix = contains.slice(1);
  const wordStart = `% ${prefix}`;
  const name = sql`u.name`;
  const rows = (await db.all(sql`
    select u.id as id, u.name as name, u.main_specialty as specialty, u.governorate as governorate
    from users u
    where ${activeColleagueSql('u', callerId)}
      and ${likeCi(name, contains)}
    order by
      case when ${likeCi(name, prefix)} then 0 when ${likeCi(name, wordStart)} then 1 else 2 end,
      length(u.name), lower(u.name), u.id
    limit ${DENTIST_SEARCH_LIMIT}`)) as unknown as Row[];
  return rows.map((r) => ({ id: r.id, name: r.name, specialty: r.specialty || null, governorate: r.governorate || null }));
}

const DAY_MS = 86_400_000;

/**
 * "Notify" for a picked specialist: ONE bell notice for `targetId`, "Dr <your name> named you specialist for the <stage title> stage of a case".
 *
 * PRIVACY. The notice's `data` is exactly `{ fromName, stageTitle }` (the sender's account name, read inside the same statement, and the clinical
 * stage title). Nothing about a patient or a case reaches this function. Who sent it is recorded in the `actor_id` column of the notice row, which only
 * this service reads: the notifications API lists the columns it returns, so the recipient never sees it (a test pins that).
 *
 * Answers: 404 `dentist_not_found` (one answer for "no such account", "cannot be found", "not active", "staff" and "yourself", so accounts cannot be
 * probed); `{ sent: false }` when this dentist already notified that colleague today (UTC day; nothing is written); 429 `stage_notice_limit` after
 * STAGE_NOTICE_DAILY_MAX notices in a rolling 24 hours; otherwise `{ sent: true }`.
 *
 * ONE database call, ONE guarded batch: a select that reports what the batch finds (the sender, the target, today's duplicate, the day's count), then an
 * INSERT ... SELECT that writes the row only when every condition holds. A batch cannot be interleaved with another request, so the select and the
 * insert see the same data: two taps at once cannot beat the rules, and the select tells us exactly why the insert wrote nothing.
 */
export async function sendStageNotice(db: Db, senderId: string, targetId: string, stageTitle: string, now: number): Promise<StageNoticeResponse> {
  const dayStart = now - (now % DAY_MS);
  const targetOk = sql`exists (select 1 from users t where t.id = ${targetId} and ${activeColleagueSql('t', senderId)})`;
  const alreadyToday = sql`exists (select 1 from notifications n where n.actor_id = ${senderId} and n.user_id = ${targetId} and n.type = 'stage_specialist' and n.created_at >= ${dayStart} and n.created_at < ${dayStart + DAY_MS})`;
  const sentInDay = sql`(select count(*) from notifications n where n.actor_id = ${senderId} and n.type = 'stage_specialist' and n.created_at > ${now - DAY_MS})`;

  const items: BatchItem<'sqlite'>[] = [
    db.all(sql`select (select count(*) from users s where s.id = ${senderId} and s.status = 'active') as sender_ok, ${targetOk} as target_ok, ${alreadyToday} as already_today, ${sentInDay} as sent_in_day`),
    db.run(sql`insert into notifications (id, user_id, type, data, created_at, actor_id)
      select ${randomUUID()}, ${targetId}, 'stage_specialist', json_object('fromName', s.name, 'stageTitle', ${stageTitle}), ${now}, s.id
      from users s
      where s.id = ${senderId} and s.status = 'active' and ${targetOk} and not ${alreadyToday} and ${sentInDay} < ${STAGE_NOTICE_DAILY_MAX}`),
    // The phone notice rides in the same batch. It selects the sender's NAME only: the stage title never leaves the notice row (see pushNotify.ts).
    noticePushStmt(db, { now, actor: senderId, recipient: targetId, types: ['stage_specialist'] }),
  ];
  const result = await runAtomicProbe(db, items, 0, { extraProbeIndex: 2 });
  if (result.ok) emitPush(result.extra);
  const found = result.ok ? result.probe[0] : undefined;
  if (!found || !num(found.sender_ok)) throw new ApiError(403, 'forbidden', 'This account cannot send notices.');
  if (!num(found.target_ok)) throw new ApiError(404, 'dentist_not_found', 'This colleague was not found.');
  if (num(found.already_today)) return { sent: false };
  if (num(found.sent_in_day) >= STAGE_NOTICE_DAILY_MAX) throw new ApiError(429, 'stage_notice_limit', 'You have sent the most notices allowed today. Please try again tomorrow.');
  emitNudge(targetId, 'bell');
  return { sent: true };
}
