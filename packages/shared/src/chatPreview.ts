import { z } from 'zod';

/**
 * CHAT LINK PREVIEWS. When a dentist pastes a shared-case link or a patient-page link into WhatsApp (or Telegram, iMessage, Facebook, X, LinkedIn ...), the chat app fetches the
 * address and shows a card: a picture, a title and a line of words. A chat app cannot open our locked pages, so everything it may show is a small READABLE record the dentist's device
 * sends with the link (the eighth stated exception in CLAUDE.md rule 7): the title (specialty, case type, the dentist's name), a patient FIRST name only when the dentist switched
 * "Show the patient's name" on, and a card picture the device drew (the dentist's own teeth-only photo, only with the patient's tick, else a branded card without any photo).
 * The record lives exactly as long as the link, and goes away with it or when the dentist unticks the photo.
 *
 * The device builds the words (`buildChatPreviewText`): the server only checks their shape and length, strips control characters and refuses anything that looks like a phone number or an e-mail address.
 */

/** The card picture every chat app wants: 1200 x 630. */
export const CHAT_PREVIEW_IMAGE_WIDTH = 1200;
export const CHAT_PREVIEW_IMAGE_HEIGHT = 630;
/** The device shrinks the card to about 150 KB; the server accepts a little more. */
export const CHAT_PREVIEW_IMAGE_TARGET_BYTES = 150 * 1024;
export const CHAT_PREVIEW_IMAGE_MAX_BYTES = 200 * 1024;
/** The picture travels as base64 inside the JSON body: this many characters at most (200 KB x 4/3, plus slack). */
export const CHAT_PREVIEW_IMAGE_B64_MAX = 280_000;

export const CHAT_PREVIEW_TITLE_MAX = 80;
export const CHAT_PREVIEW_DESC_MAX = 160;
export const CHAT_PREVIEW_RIBBON_MAX = 60;
export const CHAT_PREVIEW_BY_MAX = 80;

export const CHAT_PREVIEW_LANGS = ['en', 'ar'] as const;
export type ChatPreviewLang = (typeof CHAT_PREVIEW_LANGS)[number];

/**
 * The specialties that have a ready-made branded card (see `apps/web/public/og/`): the picture a link gets when its device has not sent one yet. `general` also serves any specialty the dentist made up.
 * Kept equal to `SPECIALTY_NAMES` of the web app by a test.
 */
export const CHAT_PREVIEW_CARDS = ['ortho', 'aligner', 'endo', 'perio', 'prostho', 'fullrehab', 'implant', 'surgery', 'pedo', 'cosmetic', 'resto', 'oralmed', 'tmd', 'sleep', 'general'] as const;
export type ChatPreviewCard = (typeof CHAT_PREVIEW_CARDS)[number];
export const isChatPreviewCard = (v: unknown): v is ChatPreviewCard => (CHAT_PREVIEW_CARDS as readonly unknown[]).includes(v);

/** Which kind of link a record belongs to. */
export type ChatPreviewKind = 'share' | 'patient';

/** Control characters, bidi overrides and zero-width tricks never belong in a title. */
// (built from numbers, so that no invisible character sits in this file)
const UNWANTED = new RegExp('[' + [[0, 31], [127, 159], [0x200b, 0x200d], [0x2028, 0x2029], [0x202a, 0x202e], [0x2060, 0x2060], [0xfeff, 0xfeff]].map(([a, b]) => String.fromCharCode(a) + '-' + String.fromCharCode(b)).join('') + ']', 'g');

/** A short readable text as stored: control characters taken out, white space made single, trimmed, cut to `max` characters (not in the middle of a character). */
export function cleanPreviewText(raw: unknown, max: number): string {
  if (typeof raw !== 'string') return '';
  const flat = raw.replace(UNWANTED, ' ').replace(/\s+/g, ' ').trim();
  return Array.from(flat).slice(0, max).join('').trim();
}

/**
 * Does a text look like something that must never be in a readable preview: a phone number (six or more digits in a row, Arabic-Indic digits too), an e-mail address or a web address?
 * The device never writes such a thing; this is the server's second lock.
 */
export function looksPersonal(text: string): boolean {
  const ascii = text.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
  return /\d{6,}/.test(ascii.replace(/[\s.\-()]/g, '')) || /@/.test(text) || /https?:\/\//i.test(text);
}

const text = (max: number) => z.string().max(max * 4);

/** The body of `PUT /v1/share/:id/preview` and `PUT /v1/patient-pages/:id/preview`. */
export const chatPreviewBodySchema = z.object({
  title: text(CHAT_PREVIEW_TITLE_MAX),
  description: text(CHAT_PREVIEW_DESC_MAX),
  ribbon: text(CHAT_PREVIEW_RIBBON_MAX).nullish(),
  by: text(CHAT_PREVIEW_BY_MAX),
  lang: z.enum(CHAT_PREVIEW_LANGS),
  /** The specialty whose branded card is used when the link has no picture of its own. */
  card: z.string().max(16).nullish(),
  /** The card picture, a 1200 x 630 JPEG as base64: sent -> replaces the picture; `null` -> the picture is removed; left out -> the picture stays as it is. */
  image: z.string().max(CHAT_PREVIEW_IMAGE_B64_MAX).nullish(),
});
export type ChatPreviewBody = z.infer<typeof chatPreviewBodySchema>;

/** What the public preview routes answer (`GET /v1/public/share/:id/preview`, `.../patient-page/:id/preview`): everything a chat app may show. */
export interface PublicChatPreview {
  /** The link's own id (a readable address `/dr/<handle>/<name>` finds the link by its name; the picture is asked for by id). */
  id: string;
  title: string;
  description: string;
  ribbon: string | null;
  lang: ChatPreviewLang;
  card: ChatPreviewCard;
  /** The device sent a card picture: `.../preview.jpg` answers it. */
  hasImage: boolean;
}

/** What `GET /v1/public/portfolio/:handle/preview` answers: the already-public facts of a portfolio page, for its chat card. */
export interface PublicPortfolioPreview {
  name: string;
  clinic: string;
  city: string;
  specialty: string | null;
  /** The patient rating badge, only when the dentist switched it on (average and count, as on the page). */
  rating: { average: number; count: number } | null;
}

/** The path (under `/v1/public`) a link's preview answers on. */
export const chatPreviewPath = (kind: ChatPreviewKind, id: string): string => `/public/${kind === 'share' ? 'share' : 'patient-page'}/${id}/preview`;

// ---------------------------------------------------------------- the words

export interface ChatPreviewInput {
  kind: ChatPreviewKind;
  lang: ChatPreviewLang;
  /** The specialty's name in `lang` ("Orthodontics"); empty = unknown. */
  specialty: string;
  /** The case type as the dentist typed it ("Non-extraction case"); may be empty. */
  caseType: string;
  /** The dentist as the page writes them ("Dr. Yousef Samy Abbas", "د. يوسف سامي عباس"); may be empty. */
  doctor: string;
  /** The patient's FIRST name, only when the dentist switched the name on for this link; otherwise null. Never a surname. */
  firstName: string | null;
}

export interface ChatPreviewWords {
  title: string;
  description: string;
  ribbon: string;
  by: string;
  /** The line the dentist's "Send on WhatsApp" / Share / Copy puts before the link. */
  message: string;
  /** The three lines of the branded card (no photo): the big one, the quieter one under it and the one at the bottom. Drawn on the device, never sent as such. */
  card: { big: string; sub: string; bottom: string };
}

const DOT = ' · ';
const aOrAn = (word: string): string => (/^[aeiou]/i.test(word) ? 'an' : 'a');

/** "Dr. Yousef" out of "Dr. Yousef Samy Abbas" (the title and the first name); a name without a title keeps its first word. */
export function doctorShort(doctor: string): string {
  const parts = doctor.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '';
  if (parts.length >= 2 && /^(?:dr|prof|د|أ\.?د|دكتورة?)\.?$/iu.test(parts[0]!)) return `${parts[0]} ${parts[1]}`;
  return parts[0]!;
}

/** The words of one record, in the language of the link. Pure: the same input always gives the same words. Everything is already cleaned and cut to the caps. */
export function buildChatPreviewText(input: ChatPreviewInput): ChatPreviewWords {
  const ar = input.lang === 'ar';
  const first = cleanPreviewText(input.firstName ?? '', 30).split(' ')[0] ?? '';
  const specialty = cleanPreviewText(input.specialty, 40);
  const caseType = cleanPreviewText(input.caseType, 40);
  const doctor = cleanPreviewText(input.doctor, CHAT_PREVIEW_BY_MAX);
  const short = doctorShort(doctor);
  const out = (words: ChatPreviewWords): ChatPreviewWords => ({
    title: cleanPreviewText(words.title, CHAT_PREVIEW_TITLE_MAX),
    description: cleanPreviewText(words.description, CHAT_PREVIEW_DESC_MAX),
    ribbon: cleanPreviewText(words.ribbon, CHAT_PREVIEW_RIBBON_MAX),
    by: cleanPreviewText(words.by, CHAT_PREVIEW_BY_MAX),
    message: words.message,
    card: { big: cleanPreviewText(words.card.big, 60), sub: cleanPreviewText(words.card.sub, 60), bottom: cleanPreviewText(words.card.bottom, 70) },
  });

  if (input.kind === 'patient') {
    const journey = ar ? 'رحلة علاجك' : 'Your treatment journey';
    return out({
      title: doctor ? `${journey}${DOT}${doctor}` : journey,
      description: ar ? 'تابع تقدّمك وموعدك القادم ونصائحك. رابط خاص أعدّ لك.' : 'Follow your progress, next visit and tips. A private link made for you.',
      ribbon: first ? `${first}${DOT}${journey}` : journey,
      by: doctor,
      message: ar
        ? `${first ? `أهلاً ${first}،` : 'أهلاً،'} هذه رحلة علاجك${short ? ` مع ${short}` : ''}:`
        : `${first ? `Hi ${first},` : 'Hi,'} here is your treatment journey${short ? ` with ${short}` : ''}:`,
      card: {
        big: journey,
        sub: [first, short ? (ar ? `عيادة ${short}` : `${short}'s clinic`) : ''].filter(Boolean).join(DOT),
        bottom: ar ? 'رابط خاص أُعدّ لك' : 'A private link made for you',
      },
    });
  }

  const parts = first ? [first, caseType, specialty] : [specialty, caseType];
  const title = parts.filter(Boolean).join(DOT) || (ar ? 'حالة مشاركة على CaseCapture' : 'A case on CaseCapture');
  const ribbon = (first ? [first, specialty || caseType] : [specialty, caseType]).filter(Boolean).join(DOT) || title;
  return out({
    title,
    description: doctor ? (ar ? `شاركك ${doctor} حالة على CaseCapture.` : `${doctor} shared a case with you on CaseCapture.`) : ar ? 'حالة مشاركة معك على CaseCapture.' : 'A case shared with you on CaseCapture.',
    ribbon,
    by: doctor,
    message: ar
      ? `${short ? `شاركك ${short}` : 'شاركك طبيب'} حالة${specialty ? ` ${specialty}` : ''}:`
      : `${short || 'A dentist'} shared ${specialty ? `${aOrAn(specialty)} ${specialty}` : 'a'} case with you:`,
    card: {
      big: specialty || caseType || title,
      sub: [first, specialty ? caseType : ''].filter(Boolean).join(DOT),
      bottom: doctor ? (ar ? `شاركه ${doctor}` : `Shared by ${doctor}`) : '',
    },
  });
}
