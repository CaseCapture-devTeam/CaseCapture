import { sql, type SQL } from 'drizzle-orm';
import {
  QUICK_REPLY_IDS,
  SUPPORT_ATTACHMENT_RETENTION_DAYS,
  SUPPORT_FOLLOWUP_AFTER_MS,
  SUPPORT_GREETING_QUIET_MS,
  SUPPORT_IMAGE_DAILY_LIMIT,
  SUPPORT_PAGE_SIZE,
  casesLeft,
  casesLeftText,
  clockIn,
  exportTipsText,
  firstNameOf,
  followupText,
  greetingText,
  humanText,
  passwordHelpText,
  paymentStatusText,
  quickLabel,
  quickOptions,
  supportHours,
  type AdminSupportSummary,
  type AdminSupportThreadItem,
  type AdminSupportThreadList,
  type AdminSupportThreadResponse,
  type AdminSupportUser,
  type CasesInfo,
  type PaymentLine,
  type QuickOption,
  type QuickReplyId,
  type SupportChatSettings,
  type SupportContextMeta,
  type SupportImageMime,
  type SupportLang,
  type SupportMessageDto,
  type SupportPollResponse,
  type SupportSendResponse,
  type SupportSender,
  type SupportStatus,
  type SupportSummaryResponse,
} from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { guard, guardExists, optimistic, queryRows, RETRY, runAtomic, selectBatch, type BatchItem } from '../db/atomic.js';
import { likeCi, likePattern, num } from '../db/sql.js';
import { ApiError } from '../lib/errors.js';
import { decodeOffsetCursor, encodeOffsetCursor } from '../lib/cursor.js';
import { auditStmt, type AuditCtx } from './audit.js';
import { runAtomicPush, supportReplyPushStmt } from './pushNotify.js';
import { newStorageKey, type FileStorage } from './files.js';
import { listOwnRequests } from './billing.js';
import { getCreditsSettings, getSupportSettings, parseSupportSettings } from './consoleSettings.js';
import { getEntitlement } from './entitlement.js';
import { getAppSettings } from './settings.js';
import { getCurrentSubscription } from './subscriptions.js';
import { getUsage } from './usage.js';
import { getWalletBalance } from './wallet.js';
import { emitNudge } from './live.js';

/**
 * Support chat service. Every write is ONE batch (no interactive transactions on D1) and every insert that could be
 * repeated by a retry or a second tab is guarded by the unique index on (thread, client_id):
 *   - a dentist's message keeps the id the app made for it; the greeting is "greeting:<that id>"; the answer to a
 *     quick question is "a:<id>"; the follow-up is "followup:<id of the message it follows up>".
 *   - counters (unread, last message) are updated by a statement that runs BEFORE the message insert and only when the
 *     message is not there yet, so a retry never counts twice.
 * Nothing here ever holds patient data; the privacy notice in the app asks dentists to keep it that way.
 */

// ---------------------------------------------------------------- shared SQL pieces

/** Messages from the dentist that need a person (typed text and the "talk to a person" choice); the other tapped choices are answered by the assistant. */
const NEEDS_PERSON = sql`(m.sender = 'user' and (m.bot_key is null or m.bot_key = 'qa:talk_to_human'))`;
/** Messages that count as an answer to the dentist: a staff reply or an assistant answer (not the greeting, not the hand-off note). */
const ANSWER = (alias: string) => sql.raw(`(${alias}.sender = 'staff' or (${alias}.sender = 'bot' and coalesce(${alias}.bot_key, '') not in ('greeting', 'qa:talk_to_human')))`);

interface MessageRow {
  id: number;
  sender: string;
  author_name: string | null;
  body: string;
  kind: string;
  meta: string | null;
  bot_key: string | null;
  client_id: string | null;
  created_at: number;
  att_id: string | null;
  att_mime: string | null;
  att_width: number | null;
  att_height: number | null;
  att_size: number | null;
}

const MESSAGE_SELECT = sql`select m.id, m.sender, u.name as author_name, m.body, m.kind, m.meta, m.bot_key, m.client_id, m.created_at,
    a.id as att_id, a.mime as att_mime, a.width as att_width, a.height as att_height, a.size as att_size
  from support_messages m left join users u on u.id = m.author_id left join support_attachments a on a.message_id = m.id`;

/** The body stored for a picture sent without a note (the table needs at least one character). */
const IMAGE_ONLY_BODY = ' ';

function toMessageDto(row: MessageRow): SupportMessageDto {
  let options: QuickOption[] | null = null;
  let context: SupportContextMeta | undefined;
  if (row.meta) {
    try {
      const parsed = JSON.parse(row.meta) as { options?: QuickOption[]; context?: SupportContextMeta };
      if (row.kind === 'quick_replies') options = Array.isArray(parsed.options) ? parsed.options : null;
      if (parsed.context && typeof parsed.context === 'object') context = parsed.context;
    } catch {
      options = null;
    }
  }
  const attachment = row.att_id
    ? { id: row.att_id, mime: row.att_mime as SupportImageMime, width: Number(row.att_width), height: Number(row.att_height), size: Number(row.att_size) }
    : undefined;
  return {
    id: Number(row.id),
    sender: row.sender as SupportSender,
    authorName: row.sender === 'staff' && row.author_name ? firstNameOf(row.author_name) || row.author_name : null,
    body: row.sender === 'user' && row.body === IMAGE_ONLY_BODY ? '' : row.body,
    kind: row.kind === 'quick_replies' ? 'quick_replies' : 'text',
    options,
    botKey: row.bot_key,
    clientId: row.client_id,
    createdAt: new Date(Number(row.created_at)).toISOString(),
    ...(attachment ? { attachment } : {}),
    ...(context ? { meta: context } : {}),
  };
}

/** The newest `limit` messages of a thread (or the next `limit` after a cursor), oldest first. */
async function loadMessages(db: Db, threadId: string, after: number | undefined, limit = SUPPORT_PAGE_SIZE): Promise<SupportMessageDto[]> {
  if (after !== undefined) {
    const rows = await queryRows<MessageRow>(db, sql`${MESSAGE_SELECT} where m.thread_id = ${threadId} and m.id > ${after} order by m.id asc limit ${limit}`);
    return rows.map(toMessageDto);
  }
  const rows = await queryRows<MessageRow>(db, sql`${MESSAGE_SELECT} where m.thread_id = ${threadId} order by m.id desc limit ${limit}`);
  return rows.reverse().map(toMessageDto);
}

async function loadByClientIds(db: Db, threadId: string, clientIds: string[]): Promise<SupportMessageDto[]> {
  const rows = await queryRows<MessageRow>(db, sql`${MESSAGE_SELECT} where m.thread_id = ${threadId} and m.client_id in (${sql.join(clientIds.map((c) => sql`${c}`), sql`, `)}) order by m.id asc`);
  return rows.map(toMessageDto);
}

interface ThreadRow {
  id: string;
  user_id: string;
  status: string;
  needs_human: number;
  unread_staff: number;
  unread_user: number;
  last_message_at: number;
  created_at: number;
}

async function threadOfUser(db: Db, userId: string): Promise<ThreadRow | undefined> {
  const [row] = await queryRows<ThreadRow>(db, sql`select id, user_id, status, needs_human, unread_staff, unread_user, last_message_at, created_at from support_threads where user_id = ${userId} limit 1`);
  return row;
}

const ensureThread = (db: Db, userId: string, now: number): BatchItem<'sqlite'> =>
  db.run(sql`insert into support_threads (id, user_id, status, last_message_at, created_at) values (${crypto.randomUUID()}, ${userId}, 'open', ${now}, ${now}) on conflict (user_id) do nothing`);

const asLang = (lang: string | undefined): SupportLang => (lang === 'ar' ? 'ar' : 'en');

export interface SupportDeps {
  db: Db;
  now: () => number;
  /** Where pictures are kept (needed to send, read and clean up pictures). */
  storage?: FileStorage;
}

/** A checked picture ready to store (the route has already verified type, size and dimensions). */
export interface SupportImageInput {
  bytes: Uint8Array;
  mime: SupportImageMime;
  width: number;
  height: number;
}

export interface SupportUser {
  id: string;
  name: string;
  email: string;
}

async function chatOf(db: Db): Promise<{ chat: SupportChatSettings; whatsapp: string | null }> {
  const s = await getSupportSettings(db);
  return { chat: s.chat, whatsapp: s.whatsapp || null };
}

// ---------------------------------------------------------------- dentist: poll

/**
 * One poll of the dentist's open chat. Besides reading news it does two tiny jobs so no scheduler is needed:
 * it adds the "we're on it" follow-up once when nobody answered for two minutes, and (with markRead) marks staff messages as read.
 */
export async function pollSupport(
  deps: SupportDeps,
  user: SupportUser,
  opts: { after?: number; markRead: boolean; lang?: string },
): Promise<SupportPollResponse> {
  const { db } = deps;
  const now = deps.now();
  const { chat, whatsapp } = await chatOf(db);
  const hours = supportHours(chat, now);
  const empty: SupportPollResponse = { thread: { status: 'open' }, messages: [], unread: 0, hours, whatsapp, enabled: chat.enabled };
  let thread = await threadOfUser(db, user.id);
  if (!thread) return empty;

  if (thread.status === 'open') await maybeFollowUp(db, thread.id, user, asLang(opts.lang), chat, now);

  const messages = await loadMessages(db, thread.id, opts.after);
  if (opts.markRead) {
    const lastId = messages.length > 0 ? messages[messages.length - 1]!.id : (opts.after ?? 0);
    await db.run(sql`update support_threads set unread_user = (select count(*) from support_messages m where m.thread_id = support_threads.id and m.sender = 'staff' and m.id > ${lastId}) where id = ${thread.id}`);
    thread = (await threadOfUser(db, user.id)) ?? thread;
    emitNudge(user.id, 'support');
  }
  return { thread: { status: thread.status as SupportStatus }, messages, unread: num(thread.unread_user), hours, whatsapp, enabled: chat.enabled };
}

/** Adds the follow-up once per unanswered message (idempotent: the client id is derived from the message it follows). */
async function maybeFollowUp(db: Db, threadId: string, user: SupportUser, lang: SupportLang, chat: SupportChatSettings, now: number): Promise<void> {
  const [last] = await queryRows<{ id: number; created_at: number; answered: number }>(
    db,
    sql`select m.id, m.created_at,
          exists (select 1 from support_messages a where a.thread_id = m.thread_id and a.id > m.id and ${ANSWER('a')}) as answered
        from support_messages m
        where m.thread_id = ${threadId} and ${NEEDS_PERSON}
        order by m.id desc limit 1`,
  );
  if (!last || num(last.answered) === 1 || num(last.created_at) > now - SUPPORT_FOLLOWUP_AFTER_MS) return;
  const body = followupText(lang, { name: firstNameOf(user.name), hours: supportHours(chat, now) });
  // The guard repeats the "nobody answered yet" check in SQL: a staff reply that landed a moment ago wins.
  await db.run(sql`insert or ignore into support_messages (thread_id, sender, body, kind, bot_key, client_id, created_at)
    select ${threadId}, 'bot', ${body}, 'text', 'followup', ${`followup:${last.id}`}, ${now}
    where not exists (select 1 from support_messages a where a.thread_id = ${threadId} and a.id > ${last.id} and ${ANSWER('a')})`);
}

/**
 * The two selects behind a dentist's support summary (the owner's support settings, and the dentist's unread count), so the summary and the pulse
 * (which asks for the same three facts inside its own single batch) can never drift apart. Answer them with {@link supportSummaryFrom}.
 */
export const supportSummaryQueries = (userId: string): [SQL, SQL] => [
  sql`select value from app_settings where key = 'support'`,
  sql`select unread_user from support_threads where user_id = ${userId} limit 1`,
];

/** The summary, from the rows of {@link supportSummaryQueries} (the settings value is JSON text; no row = the defaults). */
export function supportSummaryFrom(settingsRows: readonly Record<string, unknown>[], threadRows: readonly Record<string, unknown>[]): SupportSummaryResponse {
  const text = settingsRows[0]?.value;
  let stored: unknown;
  try {
    stored = typeof text === 'string' ? JSON.parse(text) : text;
  } catch {
    stored = undefined;
  }
  const s = parseSupportSettings(stored);
  return { unread: num(threadRows[0]?.unread_user), enabled: s.chat.enabled, whatsapp: s.whatsapp || null };
}

export async function supportSummary(db: Db, userId: string): Promise<SupportSummaryResponse> {
  const [settingsRows, threadRows] = await selectBatch(db, supportSummaryQueries(userId));
  return supportSummaryFrom(settingsRows!, threadRows!);
}

// ---------------------------------------------------------------- dentist: send

/**
 * Save a typed message. Safe to repeat (same clientId): the copy is ignored and the existing messages are returned.
 * The first message, or one after six quiet hours, is followed by the assistant's greeting with the quick-question chips;
 * the greeting's own guard ("nothing else was said in the last six hours") makes two simultaneous messages greet once.
 */
export async function sendUserMessage(
  deps: SupportDeps,
  user: SupportUser,
  input: { body: string; clientId: string; lang?: string; context?: SupportContextMeta },
  image?: SupportImageInput,
): Promise<SupportSendResponse> {
  const { db } = deps;
  const now = deps.now();
  const lang = asLang(input.lang);
  const { chat } = await chatOf(db);
  if (!chat.enabled) throw new ApiError(403, 'chat_disabled', 'The support chat is switched off.');

  const hours = supportHours(chat, now);
  const greeting = greetingText(lang, { name: firstNameOf(user.name), hour: clockIn(now, chat.tz).hour, hours });
  const meta = JSON.stringify({ options: quickOptions(lang) });
  const since = now - SUPPORT_GREETING_QUIET_MS;
  const cid = input.clientId;

  // A picture is saved to storage first; the batch then points to it (and a duplicate or a tripped limit removes it again).
  let storageKey: string | null = null;
  if (image) {
    if (!deps.storage) throw new Error('File storage is not configured.');
    storageKey = newStorageKey();
    await deps.storage.put(storageKey, image.bytes, image.mime);
  }
  const msgMeta = input.context ? JSON.stringify({ context: input.context }) : null;
  const items: BatchItem<'sqlite'>[] = [
    ensureThread(db, user.id, now),
    // The daily limit is checked inside the batch; a repeat of a message that is already saved always passes.
    ...(image
      ? [
          guard(
            db,
            sql`exists (select 1 from support_messages m join support_threads t on t.id = m.thread_id where t.user_id = ${user.id} and m.client_id = ${cid})
              or (select count(*) from support_attachments a join support_threads t on t.id = a.thread_id where t.user_id = ${user.id} and a.created_at > ${now - 24 * 60 * 60_000}) < ${SUPPORT_IMAGE_DAILY_LIMIT}`,
          ),
        ]
      : []),
    // Counters first, and only when this message is new (a retry finds it and changes nothing).
    db.run(sql`update support_threads set last_message_at = ${now}, last_user_message_at = ${now}, status = 'open', unread_staff = unread_staff + 1
      where user_id = ${user.id} and not exists (select 1 from support_messages m where m.thread_id = support_threads.id and m.client_id = ${cid})`),
    db.run(sql`insert or ignore into support_messages (thread_id, sender, body, kind, meta, client_id, created_at)
      select id, 'user', ${input.body === '' ? IMAGE_ONLY_BODY : input.body}, 'text', ${msgMeta}, ${cid}, ${now} from support_threads where user_id = ${user.id}`),
    ...(image && storageKey
      ? [
          db.run(sql`insert or ignore into support_attachments (id, message_id, thread_id, storage_key, mime, size, width, height, created_at)
            select ${crypto.randomUUID()}, m.id, m.thread_id, ${storageKey}, ${image.mime}, ${image.bytes.length}, ${image.width}, ${image.height}, ${now}
            from support_messages m join support_threads t on t.id = m.thread_id where t.user_id = ${user.id} and m.client_id = ${cid}`),
        ]
      : []),
    db.run(sql`insert or ignore into support_messages (thread_id, sender, body, kind, meta, bot_key, client_id, created_at)
      select t.id, 'bot', ${greeting}, 'quick_replies', ${meta}, 'greeting', ${`greeting:${cid}`}, ${now} from support_threads t
      where t.user_id = ${user.id}
        and not exists (select 1 from support_messages m where m.thread_id = t.id and coalesce(m.client_id, '') <> ${cid} and m.created_at > ${since})`),
  ];
  const stored = await runAtomic(db, items);
  if (!stored) {
    // The only guard is the daily limit: nothing was written, so the stored picture is not needed.
    if (storageKey) await deps.storage!.delete(storageKey).catch(() => undefined);
    throw new ApiError(429, 'image_limit', `You can send up to ${SUPPORT_IMAGE_DAILY_LIMIT} pictures a day. Please try again tomorrow or describe the problem in words.`);
  }

  const thread = (await threadOfUser(db, user.id))!;
  const messages = await loadByClientIds(db, thread.id, [cid, `greeting:${cid}`]);
  // A repeat of an already saved message keeps the first picture: drop the copy stored for this call.
  if (storageKey) {
    const [row] = await queryRows<{ storage_key: string }>(db, sql`select a.storage_key from support_attachments a join support_messages m on m.id = a.message_id where m.thread_id = ${thread.id} and m.client_id = ${cid}`);
    if (row && row.storage_key !== storageKey) await deps.storage!.delete(storageKey).catch(() => undefined);
  }
  return { messages, thread: { status: thread.status as SupportStatus } };
}

// ---------------------------------------------------------------- pictures: read and retention

export interface StoredAttachment {
  mime: SupportImageMime;
  bytes: Uint8Array;
}

async function readAttachment(storage: FileStorage, row: { storage_key: string; mime: string } | undefined): Promise<StoredAttachment | null> {
  if (!row) return null;
  const bytes = await storage.get(row.storage_key);
  return bytes ? { mime: row.mime as SupportImageMime, bytes } : null;
}

/** A picture for the dentist who owns the thread; null for anyone else (same answer as "does not exist"). */
export async function getOwnAttachment(deps: { db: Db; storage: FileStorage }, userId: string, id: string): Promise<StoredAttachment | null> {
  const [row] = await queryRows<{ storage_key: string; mime: string }>(
    deps.db,
    sql`select a.storage_key, a.mime from support_attachments a join support_threads t on t.id = a.thread_id where a.id = ${id} and t.user_id = ${userId} limit 1`,
  );
  return readAttachment(deps.storage, row);
}

/** A picture for staff (the route checks `support.reply`). */
export async function getAttachmentForStaff(deps: { db: Db; storage: FileStorage }, id: string): Promise<StoredAttachment | null> {
  const [row] = await queryRows<{ storage_key: string; mime: string }>(deps.db, sql`select storage_key, mime from support_attachments where id = ${id} limit 1`);
  return readAttachment(deps.storage, row);
}

/**
 * Retention without a scheduler: pictures of conversations resolved more than 30 days ago are deleted (file and row)
 * whenever the dentist's chat or the inbox list is read. A few at a time, so one read never does much work.
 */
export async function purgeExpiredAttachments(deps: SupportDeps, limit = 25): Promise<number> {
  if (!deps.storage) return 0;
  const cutoff = deps.now() - SUPPORT_ATTACHMENT_RETENTION_DAYS * 24 * 60 * 60_000;
  const rows = await queryRows<{ id: string; storage_key: string }>(
    deps.db,
    sql`select a.id, a.storage_key from support_attachments a join support_threads t on t.id = a.thread_id
      where t.status = 'resolved' and t.resolved_at is not null and t.resolved_at < ${cutoff} limit ${limit}`,
  );
  for (const row of rows) {
    await deps.storage.delete(row.storage_key).catch(() => undefined);
    await deps.db.run(sql`delete from support_attachments where id = ${row.id}`);
  }
  return rows.length;
}

// ---------------------------------------------------------------- dentist: quick questions

/**
 * The dentist tapped a chip: their choice is saved as a message and the assistant answers at once from THEIR account.
 * "Talk to a person" also flags the thread for staff and brings it back to the top of their inbox.
 */
export async function quickReply(deps: SupportDeps, user: SupportUser, input: { id: QuickReplyId; lang?: string; clientId?: string }): Promise<SupportSendResponse> {
  const { db } = deps;
  const now = deps.now();
  const lang = asLang(input.lang);
  const { chat } = await chatOf(db);
  if (!chat.enabled) throw new ApiError(403, 'chat_disabled', 'The support chat is switched off.');
  if (!QUICK_REPLY_IDS.includes(input.id)) throw new ApiError(422, 'validation_failed', 'Some fields are invalid.', [{ path: 'id', code: 'quick_invalid' }]);

  const cid = input.clientId ?? crypto.randomUUID();
  const answerCid = `a:${cid}`;
  const answer = await answerFor(db, user, input.id, lang, chat, now);
  const label = quickLabel(input.id, lang);
  const key = `qa:${input.id}`;
  const human = input.id === 'talk_to_human';

  const items: BatchItem<'sqlite'>[] = [ensureThread(db, user.id, now)];
  if (human) {
    items.push(
      db.run(sql`update support_threads set last_message_at = ${now}, last_user_message_at = ${now}, status = 'open', needs_human = 1, unread_staff = unread_staff + 1
        where user_id = ${user.id} and not exists (select 1 from support_messages m where m.thread_id = support_threads.id and m.client_id = ${cid})`),
    );
  }
  items.push(
    db.run(sql`insert or ignore into support_messages (thread_id, sender, body, kind, meta, bot_key, client_id, created_at)
      select id, 'user', ${label}, 'text', ${JSON.stringify({ quick: input.id })}, ${key}, ${cid}, ${now} from support_threads where user_id = ${user.id}`),
    db.run(sql`insert or ignore into support_messages (thread_id, sender, body, kind, bot_key, client_id, created_at)
      select id, 'bot', ${answer}, 'text', ${key}, ${answerCid}, ${now} from support_threads where user_id = ${user.id}`),
  );
  await db.batch(items as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]]);

  const thread = (await threadOfUser(db, user.id))!;
  return { messages: await loadByClientIds(db, thread.id, [cid, answerCid]), thread: { status: thread.status as SupportStatus } };
}

async function answerFor(db: Db, user: SupportUser, id: QuickReplyId, lang: SupportLang, chat: SupportChatSettings, now: number): Promise<string> {
  const name = firstNameOf(user.name);
  switch (id) {
    case 'payment_status':
    case 'topup_status': {
      const scope = id === 'payment_status' ? 'payment' : 'topup';
      const requests = (await listOwnRequests(db, user.id, 50)).filter((r) => (scope === 'topup' ? r.kind === 'topup' : r.kind !== 'topup')).slice(0, 3);
      const lines: PaymentLine[] = requests.map((r) => ({
        kind: r.kind,
        name: r.kind === 'pack' ? (r.packName ?? { en: 'Extra cases', ar: 'حالات إضافية' }) : (r.planName ?? { en: 'Plan', ar: 'باقة' }),
        billing: r.billing,
        reference: r.referenceCode,
        status: r.status === 'approved' || r.status === 'rejected' ? r.status : 'pending',
        amount: r.amount,
        waitingMinutes: Math.max(0, Math.round((now - Date.parse(r.createdAt)) / 60_000)),
        credited: r.kind === 'topup' && r.status === 'approved' ? (r.topupAmount ?? 0) + (r.topupBonus ?? 0) : null,
        decidedAt: r.decidedAt ? Date.parse(r.decidedAt) : null,
        note: r.status === 'rejected' ? r.adminNote : null,
      }));
      const balance = scope === 'topup' ? await getWalletBalance(db, user.id) : null;
      const pricePerCase = scope === 'topup' ? (await getCreditsSettings(db)).pricePerCase : null;
      return paymentStatusText(lang, { name, scope, lines, balance, tz: chat.tz, pricePerCase });
    }
    case 'cases_left':
      return casesLeftText(lang, { name, info: await casesInfo(db, user.id, chat, now) });
    case 'export_problem': {
      const info = await casesInfo(db, user.id, chat, now);
      const ent = await getEntitlement(db, user.id, now);
      return exportTipsText(lang, { name, outOfCases: noCasesLeft(info), formats: ent.features.formats });
    }
    case 'password':
      return passwordHelpText(lang, { name, email: user.email });
    case 'talk_to_human':
      return humanText(lang, { name, hours: supportHours(chat, now) });
  }
}

function noCasesLeft(info: CasesInfo): boolean {
  if (info.bonusRemaining > 0) return false;
  if (info.wallet.enabled && info.wallet.balance > 0) return false;
  if (info.isTrial) return info.trial.remaining <= 0;
  if (!info.plan) return true;
  return info.plan.limit !== null && info.plan.used >= info.plan.limit;
}

/** What the dentist has left, from their own account: trial or plan, extra cases and the wallet. */
async function casesInfo(db: Db, userId: string, chat: SupportChatSettings, now: number): Promise<CasesInfo> {
  const settings = await getAppSettings(db);
  const ent = await getEntitlement(db, userId, now, settings);
  const [usage, current, credits, balance] = await Promise.all([getUsage(db, userId, ent), getCurrentSubscription(db, userId, now), getCreditsSettings(db), getWalletBalance(db, userId)]);
  return {
    isTrial: ent.isTrial,
    trial: { remaining: Math.max(0, ent.trialLimit - usage.trialUsed), limit: ent.trialLimit },
    plan: current
      ? { name: { en: current.plan.nameEn, ar: current.plan.nameAr }, limit: ent.monthlyLimit, used: usage.usedThisPeriod, periodEnd: ent.periodEnd, endsAt: current.sub.endsAt.getTime(), period: ent.period }
      : null,
    bonusRemaining: usage.bonusRemaining,
    wallet: { enabled: credits.enabled, balance, casesLeft: casesLeft(balance, credits.pricePerCase), pricePerCase: credits.pricePerCase },
    tz: chat.tz,
  };
}

// ---------------------------------------------------------------- staff

export async function adminSupportSummary(db: Db): Promise<AdminSupportSummary> {
  const [row] = await queryRows<{ unread: unknown; human: unknown }>(
    db,
    sql`select coalesce(sum(case when unread_staff > 0 then 1 else 0 end), 0) as unread,
               coalesce(sum(case when needs_human = 1 and status = 'open' then 1 else 0 end), 0) as human
        from support_threads`,
  );
  return { unreadThreads: num(row?.unread), needsHuman: num(row?.human) };
}

export interface ThreadListFilter {
  status?: SupportStatus;
  unread?: boolean;
  needsHuman?: boolean;
  q?: string;
  /** The search looks at names only (a role that may not see e-mail addresses and phone numbers). */
  nameOnly?: boolean;
  cursor?: string;
  limit?: number;
}

interface AdminThreadRow {
  id: string;
  status: string;
  needs_human: number;
  unread_staff: number;
  last_message_at: number;
  created_at: number;
  uid: string;
  name: string;
  phone: string;
  email: string;
  plan_code: string | null;
  plan_en: string | null;
  plan_ar: string | null;
  preview: string | null;
  last_has_image: number | null;
  last_sender: string | null;
}

const PLAN_OF_USER = (now: number): SQL => sql`(select p.code || char(31) || p.name_en || char(31) || p.name_ar from subscriptions s join plans p on p.id = s.plan_id
  where s.user_id = u.id and s.status in ('active', 'scheduled') and s.starts_at <= ${now} and s.ends_at > ${now} order by s.starts_at desc limit 1)`;

function toAdminUser(row: Pick<AdminThreadRow, 'uid' | 'name' | 'phone' | 'email' | 'plan_code' | 'plan_en' | 'plan_ar'>): AdminSupportUser {
  return {
    id: row.uid,
    name: row.name,
    phone: row.phone,
    email: row.email,
    planCode: row.plan_code ?? 'trial',
    planName: row.plan_code ? { en: row.plan_en ?? row.plan_code, ar: row.plan_ar ?? row.plan_code } : { en: 'Free trial', ar: 'التجربة المجانية' },
  };
}

const THREAD_SELECT = (now: number): SQL => sql`select t.id, t.status, t.needs_human, t.unread_staff, t.last_message_at, t.created_at,
    u.id as uid, u.name, u.phone, u.email, ${PLAN_OF_USER(now)} as plan_raw,
    (select substr(trim(m.body), 1, 140) from support_messages m where m.thread_id = t.id order by (m.sender = 'bot'), m.id desc limit 1) as preview,
    (select exists (select 1 from support_attachments a where a.message_id = m.id) from support_messages m where m.thread_id = t.id order by (m.sender = 'bot'), m.id desc limit 1) as last_has_image,
    (select m.sender from support_messages m where m.thread_id = t.id order by (m.sender = 'bot'), m.id desc limit 1) as last_sender
  from support_threads t join users u on u.id = t.user_id`;

type RawThreadRow = Omit<AdminThreadRow, 'plan_code' | 'plan_en' | 'plan_ar'> & { plan_raw: string | null };

function splitPlan(row: RawThreadRow): AdminThreadRow {
  const [code, en, ar] = (row.plan_raw ?? '').split(String.fromCharCode(31));
  return { ...row, plan_code: row.plan_raw ? (code ?? null) : null, plan_en: en ?? null, plan_ar: ar ?? null };
}

export async function listThreads(db: Db, filter: ThreadListFilter, now: number): Promise<AdminSupportThreadList> {
  const limit = Math.min(Math.max(filter.limit ?? 30, 1), 100);
  const offset = decodeOffsetCursor(filter.cursor);
  const parts: SQL[] = [];
  if (filter.status) parts.push(sql`t.status = ${filter.status}`);
  if (filter.unread) parts.push(sql`t.unread_staff > 0`);
  if (filter.needsHuman) parts.push(sql`(t.needs_human = 1 and t.status = 'open')`);
  if (filter.q && filter.q.trim()) {
    const like = likePattern(filter.q);
    parts.push(filter.nameOnly ? likeCi(sql.raw('u.name'), like) : sql`(${likeCi(sql.raw('u.name'), like)} or ${likeCi(sql.raw('u.email'), like)} or ${likeCi(sql.raw('u.phone'), like)})`);
  }
  const where = parts.length > 0 ? sql`where ${sql.join(parts, sql` and `)}` : sql``;
  const rows = await queryRows<RawThreadRow>(db, sql`${THREAD_SELECT(now)} ${where} order by t.needs_human desc, t.last_message_at desc, t.id desc limit ${limit + 1} offset ${offset}`);
  const page = rows.slice(0, limit).map(splitPlan);
  return {
    items: page.map(
      (r): AdminSupportThreadItem => ({
        id: r.id,
        user: toAdminUser(r),
        status: r.status as SupportStatus,
        needsHuman: num(r.needs_human) === 1,
        unread: num(r.unread_staff),
        lastMessageAt: new Date(num(r.last_message_at)).toISOString(),
        lastSender: (r.last_sender ?? 'user') as SupportSender,
        preview: r.preview ?? '',
        previewImage: num(r.last_has_image) === 1,
      }),
    ),
    nextCursor: rows.length > limit ? encodeOffsetCursor(offset + limit) : null,
  };
}

async function loadThreadForStaff(db: Db, threadId: string, now: number): Promise<AdminThreadRow> {
  const [row] = await queryRows<RawThreadRow>(db, sql`${THREAD_SELECT(now)} where t.id = ${threadId} limit 1`);
  if (!row) throw new ApiError(404, 'not_found', 'Conversation not found.');
  return splitPlan(row);
}

/** One conversation for the inbox; also marks it as read by staff (up to the last message returned). */
export async function getThreadForStaff(db: Db, threadId: string, opts: { after?: number; markRead: boolean }, now: number): Promise<AdminSupportThreadResponse> {
  const row = await loadThreadForStaff(db, threadId, now);
  const messages = await loadMessages(db, threadId, opts.after);
  if (opts.markRead) {
    const lastId = messages.length > 0 ? messages[messages.length - 1]!.id : (opts.after ?? 0);
    await db.run(sql`update support_threads set unread_staff = (select count(*) from support_messages m where m.thread_id = support_threads.id and ${NEEDS_PERSON} and m.id > ${lastId}) where id = ${threadId}`);
  }
  return { thread: { id: row.id, status: row.status as SupportStatus, needsHuman: num(row.needs_human) === 1, user: toAdminUser(row), createdAt: new Date(num(row.created_at)).toISOString() }, messages };
}

/** A staff reply. Idempotent per clientId. Answers the dentist: their unread count goes up, "needs you" is cleared, staff unread is cleared. */
export async function staffReply(db: Db, staffId: string, threadId: string, input: { body: string; clientId: string }, now: number): Promise<SupportMessageDto[]> {
  const thread = await loadThreadForStaff(db, threadId, now); // 404 when it does not exist
  const cid = input.clientId;
  // The phone notice (`support_reply`) rides in the same batch; it reads the reply only to find the dentist and carries NO text of it (see pushNotify.ts).
  await runAtomicPush(
    db,
    [
      guardExists(db, sql`select 1 from support_threads where id = ${threadId}`),
      db.run(sql`update support_threads set last_message_at = ${now}, unread_user = unread_user + 1, unread_staff = 0, needs_human = 0
        where id = ${threadId} and not exists (select 1 from support_messages m where m.thread_id = ${threadId} and m.client_id = ${cid})`),
      db.run(sql`insert or ignore into support_messages (thread_id, sender, author_id, body, kind, client_id, created_at)
        values (${threadId}, 'staff', ${staffId}, ${input.body}, 'text', ${cid}, ${now})`),
    ],
    supportReplyPushStmt(db, { now, threadId, clientId: cid }),
  );
  emitNudge(thread.uid, 'support');
  return loadByClientIds(db, threadId, [cid]);
}

/** Resolve or reopen. Audited (only this, not every message). Doing it twice is a no-op. */
export async function setThreadStatus(db: Db, ctx: AuditCtx, threadId: string, status: SupportStatus): Promise<{ id: string; status: SupportStatus; needsHuman: boolean }> {
  return optimistic(async () => {
    const row = await loadThreadForStaff(db, threadId, ctx.now);
    if (row.status === status) return { id: row.id, status, needsHuman: num(row.needs_human) === 1 };
    const done = await runAtomic(db, [
      guardExists(db, sql`select 1 from support_threads where id = ${threadId} and status = ${row.status}`),
      db.run(sql`update support_threads set status = ${status}, resolved_at = ${status === 'resolved' ? ctx.now : null}, needs_human = case when ${status} = 'resolved' then 0 else needs_human end where id = ${threadId}`),
      auditStmt(db, ctx, status === 'resolved' ? 'support.resolved' : 'support.reopened', { type: 'support_thread', id: threadId }, { status: row.status }, { status }, { userId: row.uid }),
    ]);
    return done ? { id: row.id, status, needsHuman: status === 'resolved' ? false : num(row.needs_human) === 1 } : RETRY;
  });
}
