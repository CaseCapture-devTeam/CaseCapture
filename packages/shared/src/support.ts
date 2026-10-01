import { z } from 'zod';
import type { SupportChatSettings } from './settings.js';

/**
 * Support chat between a dentist and the CaseCapture team.
 * Privacy rule: account-level text only. Patient names, photos and clinical notes never go through this chat.
 */

export const SUPPORT_BODY_MAX = 2000;
/** How often the open chat asks for news, and the quieter rates (the web app's poll scheduler reads these). */
export const SUPPORT_POLL_ACTIVE_MS = 4000;
export const SUPPORT_POLL_IDLE_MS = 15_000;
export const SUPPORT_POLL_IDLE_AFTER_MS = 2 * 60_000;
export const SUPPORT_SUMMARY_MS = 60_000;
export const ADMIN_SUPPORT_SUMMARY_MS = 15_000;
/** The "we're on it" follow-up comes when nobody answered within this time. */
export const SUPPORT_FOLLOWUP_AFTER_MS = 2 * 60_000;
/** A new greeting is sent when the conversation has been quiet for this long. */
export const SUPPORT_GREETING_QUIET_MS = 6 * 60 * 60_000;
export const SUPPORT_PAGE_SIZE = 100;

export const SUPPORT_LANGS = ['en', 'ar'] as const;
export type SupportLang = (typeof SUPPORT_LANGS)[number];

export const QUICK_REPLY_IDS = ['payment_status', 'topup_status', 'cases_left', 'export_problem', 'password', 'talk_to_human'] as const;
export type QuickReplyId = (typeof QUICK_REPLY_IDS)[number];

export const SUPPORT_SENDERS = ['user', 'staff', 'bot'] as const;
export type SupportSender = (typeof SUPPORT_SENDERS)[number];
export const SUPPORT_STATUSES = ['open', 'resolved'] as const;
export type SupportStatus = (typeof SUPPORT_STATUSES)[number];

// ---------------------------------------------------------------- request validation

const clientId = z
  .string('client_id_invalid')
  .min(8, 'client_id_invalid')
  .max(64, 'client_id_invalid')
  .regex(/^[\w-]+$/, 'client_id_invalid');
const lang = z.enum(SUPPORT_LANGS, 'lang_invalid');
const body = z.string('text_invalid').trim().min(1, 'text_invalid').max(SUPPORT_BODY_MAX, 'text_invalid');

export const supportSendSchema = z.strictObject({ body, clientId, lang: lang.optional() });

// ---------------------------------------------------------------- pictures (screenshots) and the context sent with them

/** A picture is a JPEG or PNG of at most 1.5 MB (the app shrinks it first); a dentist may send 10 per day. */
export const SUPPORT_IMAGE_MAX_BYTES = 1_500_000;
export const SUPPORT_IMAGE_DAILY_LIMIT = 10;
export const SUPPORT_IMAGE_MIMES = ['image/jpeg', 'image/png'] as const;
export type SupportImageMime = (typeof SUPPORT_IMAGE_MIMES)[number];
/** Pictures are deleted this many days after the conversation was marked resolved. */
export const SUPPORT_ATTACHMENT_RETENTION_DAYS = 30;

/**
 * What the app adds to a picture so staff can see where the dentist was. No personal data and no free text:
 * the path has its ids removed (letters, slashes and hyphens only), everything else is a fixed shape.
 */
export const supportContextSchema = z.strictObject({
  path: z.string('context_invalid').regex(/^[A-Za-z/-]{1,80}$/, 'context_invalid'),
  appVersion: z.string('context_invalid').regex(/^[\w.+-]{1,32}$/, 'context_invalid'),
  lang,
  theme: z.enum(['light', 'dark'], 'context_invalid'),
  viewport: z.string('context_invalid').regex(/^\d{2,5}x\d{2,5}$/, 'context_invalid'),
  online: z.boolean('context_invalid'),
  plan: z.string('context_invalid').regex(/^[\w-]{1,32}$/, 'context_invalid'),
});
export type SupportContextMeta = z.infer<typeof supportContextSchema>;

/** The text fields of the multipart form that carries a picture (the `image` part is checked separately). */
export const supportImageFieldsSchema = z.strictObject({
  body: z.string('text_invalid').trim().max(SUPPORT_BODY_MAX, 'text_invalid').optional(),
  clientId,
  lang: lang.optional(),
  meta: z.string('context_invalid').max(1000, 'context_invalid').optional(),
});
export const supportQuickSchema = z.strictObject({ id: z.enum(QUICK_REPLY_IDS, 'quick_invalid'), lang: lang.optional(), clientId: clientId.optional() });
export const supportStatusSchema = z.strictObject({ status: z.enum(SUPPORT_STATUSES, 'status_invalid') });

// ---------------------------------------------------------------- DTOs

export interface QuickOption {
  id: QuickReplyId;
  label: string;
}

export interface SupportAttachmentDto {
  id: string;
  mime: SupportImageMime;
  width: number;
  height: number;
  size: number;
}

export interface SupportMessageDto {
  /** Always increasing: the poll cursor. */
  id: number;
  sender: SupportSender;
  /** First name of the staff member who wrote it (staff messages only). */
  authorName: string | null;
  body: string;
  kind: 'text' | 'quick_replies';
  /** The chips under a `quick_replies` message. */
  options: QuickOption[] | null;
  /** 'greeting', 'followup', 'qa:payment_status'... (automatic messages and the dentist's tapped choices). */
  botKey: string | null;
  /** The id the sender made for it (lets the app match its own unsent copy); automatic messages derive theirs from the message they answer. */
  clientId: string | null;
  createdAt: string;
  /** The picture sent with this message, while it is still kept. */
  attachment?: SupportAttachmentDto;
  /** Where the dentist was when they sent a picture (no personal data). */
  meta?: SupportContextMeta;
}

export interface SupportHours {
  openNow: boolean;
  /** How long a reply usually takes right now; null outside working hours. */
  expectedReply: { minutes: number } | null;
}

/** GET /v1/support */
export interface SupportPollResponse {
  thread: { status: SupportStatus };
  messages: SupportMessageDto[];
  unread: number;
  hours: SupportHours;
  whatsapp: string | null;
  enabled: boolean;
}

/** POST /v1/support/messages and /v1/support/quick: the messages this call created (or, for a retry, the ones that already existed). */
export interface SupportSendResponse {
  messages: SupportMessageDto[];
  thread: { status: SupportStatus };
}

/** GET /v1/support/summary */
export interface SupportSummaryResponse {
  unread: number;
  enabled: boolean;
  whatsapp: string | null;
}

export interface AdminSupportSummary {
  unreadThreads: number;
  needsHuman: number;
}

export interface AdminSupportUser {
  id: string;
  name: string;
  phone: string;
  email: string;
  /** Current plan code ('trial' when none). */
  planCode: string;
  planName: { en: string; ar: string };
}

export interface AdminSupportThreadItem {
  id: string;
  user: AdminSupportUser;
  status: SupportStatus;
  needsHuman: boolean;
  unread: number;
  lastMessageAt: string;
  lastSender: SupportSender;
  preview: string;
  /** The last message has a picture (the list shows a "Photo" label when there is no text). */
  previewImage: boolean;
}

export interface AdminSupportThreadList {
  items: AdminSupportThreadItem[];
  nextCursor: string | null;
}

export interface AdminSupportThreadResponse {
  thread: { id: string; status: SupportStatus; needsHuman: boolean; user: AdminSupportUser; createdAt: string };
  messages: SupportMessageDto[];
}

// ---------------------------------------------------------------- hours and clock (pure, shared by the server and the apps)

export interface ClockParts {
  /** 0 = Sunday ... 6 = Saturday. */
  day: number;
  hour: number;
  minute: number;
  /** Minutes since midnight. */
  minutes: number;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** The wall-clock day and time in a time zone (Cairo by default). Falls back to UTC when the zone is unknown. */
export function clockIn(nowMs: number, tz = 'Africa/Cairo'): ClockParts {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(nowMs));
  } catch {
    parts = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(nowMs));
  }
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const hour = Number(get('hour')) % 24;
  const minute = Number(get('minute'));
  return { day: Math.max(0, WEEKDAYS.indexOf(get('weekday'))), hour, minute, minutes: hour * 60 + minute };
}

const toMinutes = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** True when staff are at work at `nowMs` (working day, between `from` and `to` in the chat's time zone). */
export function isWithinHours(chat: SupportChatSettings, nowMs: number): boolean {
  const c = clockIn(nowMs, chat.tz);
  return chat.hours.days.includes(c.day) && c.minutes >= toMinutes(chat.hours.from) && c.minutes < toMinutes(chat.hours.to);
}

export function supportHours(chat: SupportChatSettings, nowMs: number): SupportHours {
  const openNow = isWithinHours(chat, nowMs);
  return { openNow, expectedReply: openNow ? { minutes: chat.replyMinutes } : null };
}

export type TimeOfDay = 'morning' | 'afternoon' | 'evening' | 'night';

/** 05-11 morning, 12-16 afternoon, 17-21 evening, otherwise night. */
export function timeOfDay(hour: number): TimeOfDay {
  if (hour >= 5 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 17) return 'afternoon';
  if (hour >= 17 && hour < 22) return 'evening';
  return 'night';
}

/** "Mona Hassan" -> "Mona". A leading "Dr"/"Dr."/"د." is dropped, so the greeting can add its own. */
export function firstNameOf(fullName: string): string {
  const parts = fullName
    .trim()
    .split(/\s+/)
    .filter((p) => p !== '');
  const first = parts.find((p) => !/^(dr\.?|doctor|د\.?|دكتور|دكتورة)$/i.test(p));
  return first ?? parts[0] ?? '';
}

/** WhatsApp link for a saved number like +201001234567 (digits only after wa.me/). */
export function whatsappUrl(number: string, text?: string): string {
  const digits = number.replace(/\D/g, '');
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}
