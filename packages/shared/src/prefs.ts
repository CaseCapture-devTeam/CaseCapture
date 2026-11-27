import { z } from 'zod';
import { isEmail } from './phone.js';
import { SPECIALTY_ID_RE } from './profile.js';
import { patientRemindersSchema } from './patientRetention.js';

/**
 * Per-dentist preferences, mirrored to the server so a second device starts with the same choices (doctor name, default specialty, language ...).
 * An ALLOW-LIST: every key has its own strict value schema, an unknown key is refused, and free text has a hard length cap. Account-level choices
 * only: never patient data, never a photo (the clinic logo travels as its own file, only its fingerprint is listed in {@link PrefsAnswer}).
 * The server stores one row per (dentist, key) in `user_prefs` with the value as JSON text; the table itself has no list of keys, so a new
 * preference is added here and needs no migration.
 */

export const PREF_DOCTOR_MAX = 80;
export const PREF_CLINIC_MAX = 120;
/** The clinic's WhatsApp number: digits with an optional leading +, at most this long. */
export const PREF_WHATSAPP_MAX = 20;
export const PREF_RECENT_SPECIALTIES_MAX = 6;
/** Most changes in one PUT /v1/me/prefs. */
export const PREFS_CHANGES_MAX = 20;
/** A change can be backdated by at most this long (the device says "I changed this N ms ago"). */
export const PREF_CHANGE_AGE_MAX_MS = 30 * 24 * 60 * 60 * 1000;

export const PREF_FORMATS = ['pptx', 'pdf', 'html'] as const;
export type PrefFormat = (typeof PREF_FORMATS)[number];
export const PREF_DRIVE_SYNC_MODES = ['standard', 'faster'] as const;
export const PREF_LANGUAGES = ['en', 'ar'] as const;
export const PREF_THEMES = ['light', 'dark', 'system'] as const;
/** What the app does with motion (see the web app's `features/motion`): everything moves, everything moves softer and slower, nothing moves. */
export const PREF_MOTION_MODES = ['full', 'gentle', 'off'] as const;
export type PrefMotionMode = (typeof PREF_MOTION_MODES)[number];
/** What the dentist can choose: `auto` follows the phone (gentle when the phone asks for less motion, else full). */
export const PREF_MOTION_SETTINGS = ['auto', ...PREF_MOTION_MODES] as const;
/** Same values as the web app's tooth numbering systems (`NumberingSystem`); kept as a copy so this package never imports from the web app. */
export const PREF_TOOTH_NUMBERING = ['FDI', 'Universal', 'Palmer'] as const;

/** A moment as an ISO 8601 UTC time (`new Date().toISOString()`), at most 40 characters. */
const isoTime = z.iso.datetime({ message: 'pref_invalid' }).max(40, 'pref_invalid');

/** Free text: trimmed, at most `max` characters (an empty string is allowed: "no name set"). */
const freeText = (max: number) => z.string('pref_invalid').trim().max(max, 'pref_invalid');

const specialtyId = z.string('pref_invalid').regex(SPECIALTY_ID_RE, 'pref_invalid');

/** 1 to 3 different formats. */
const formats = z
  .array(z.enum(PREF_FORMATS, 'pref_invalid'), 'pref_invalid')
  .min(1, 'pref_invalid')
  .max(PREF_FORMATS.length, 'pref_invalid')
  .refine((list) => new Set(list).size === list.length, 'pref_invalid');

/** A moment in ms since 1970 (a "seen" or "dismissed" time), or a day count: whole, never negative, far below the safe-integer limit. */
const flagMs = z.number('pref_invalid').int('pref_invalid').min(0, 'pref_invalid').max(9_999_999_999_999, 'pref_invalid');
const flagCount = (max: number) => z.number('pref_invalid').int('pref_invalid').min(0, 'pref_invalid').max(max, 'pref_invalid');
/** An id the app made up (a notification, a gift): short, no spaces. Never text the dentist typed. */
const flagId = z.string('pref_invalid').regex(/^[A-Za-z0-9_.:~-]{1,64}$/, 'pref_invalid');

/** The most entries of the unbounded "seen" lists (a gift, a notification, a month, a story part) one account keeps. */
export const PREF_FLAG_LIST_MAX = 60;
export const PREF_SUMMARY_SEEN_MAX = 24;
export const PREF_WATCHED_PARTS_MAX = 40;
/** The most screen guides ("Guide" buttons) one account remembers as already pointed out. */
export const PREF_GUIDES_SEEN_MAX = 60;
/** The shared-case "last looked" map: the newest this many cases only. */
export const PREF_TEAM_SEEN_MAX = 60;

/**
 * The small "I have seen / dismissed this" memories that used to live on one device only (a card the dentist closed, the story version they saw,
 * a level-up already shown ...). Each is a preference of its own, never one combined object, because preferences are last-write-wins PER KEY: two
 * devices changing different memories must not overwrite each other. The values are times, counts, day texts, fixed level words and ids the app
 * made itself (never a word the dentist typed, never patient data).
 * A device does NOT simply take the newest row: for the monotone ones (all except `almostSeen`) it MERGES the account's value with its own
 * (the larger number, the later time, the union of a list) and a flag never un-sets, see `apps/web/src/features/prefs/flagRules.ts`.
 *
 * `teamSeen` is the one exception to "one key per memory": it is the shared-case "last looked at" moment, and the case ids are unbounded (one per
 * shared case), so a key each would grow the account's rows without limit. It is ONE map { teamCaseId: moment }, at most {@link PREF_TEAM_SEEN_MAX}
 * entries (the newest), merged per case by the later moment.
 */
export const FLAG_PREF_SCHEMAS = {
  /** The newest "How it works" story version whose common scenes were offered. */
  seenStoryVersion: flagCount(1000),
  /** The newest story version whose team-only scenes were offered. */
  seenTeamScenes: flagCount(1000),
  /** The story parts (1, 2, 3) the dentist played to the end. */
  watchedParts: z.array(flagCount(9), 'pref_invalid').max(PREF_WATCHED_PARTS_MAX, 'pref_invalid'),
  /** The screen guides (the "Guide" button of a chapter or step) whose button already drew attention once: ids the app made up, such as `diagnose`. */
  guidesSeen: z.array(z.string('pref_invalid').regex(/^[a-z][a-z0-9-]{0,31}$/, 'pref_invalid'), 'pref_invalid').max(PREF_GUIDES_SEEN_MAX, 'pref_invalid'),
  /** The Home "getting started" list was closed for good. */
  checklistDismissed: z.boolean('pref_invalid'),
  /** The months ("2026-09") whose monthly summary was already shown. */
  summarySeen: z.array(z.string('pref_invalid').regex(/^\d{4}-\d{2}$/, 'pref_invalid'), 'pref_invalid').max(PREF_SUMMARY_SEEN_MAX, 'pref_invalid'),
  /** When (ms) the phone-notifications card was last closed with "Not now". */
  pushCardDismissedAt: flagMs,
  /** The Google Drive offers: how often "Not now" was said, when last, when the welcome offer and the welcome-back card were shown. */
  driveOffer: z.strictObject(
    { dismissals: flagCount(1000), lastDismissedAt: flagMs.nullable(), welcomeAt: flagMs.nullable(), mirrorAt: flagMs.nullable() },
    'pref_invalid',
  ),
  /** When (ms) the older "protect your cases" card was closed (counted as one "Not now" by the offers). */
  driveProtectDismissedAt: flagMs,
  /** The gifts already shown: their ids (newest last) and the newest time. */
  giftsSeen: z.strictObject({ ids: z.array(flagId, 'pref_invalid').max(PREF_FLAG_LIST_MAX, 'pref_invalid'), at: flagMs }, 'pref_invalid'),
  /** The highest medal (a case count) already shown. */
  medalSeen: flagCount(1_000_000),
  /** How many sharer medals (0..4, see SHARE_MEDAL_TIERS) were already shown as a moment: a higher number is a new medal. */
  shareMedalSeen: flagCount(10),
  /** The loyalty level last shown (a level word such as `silver`). */
  levelSeen: z.string('pref_invalid').regex(/^[a-z][a-z0-9_-]{0,31}$/, 'pref_invalid'),
  /** The next level that was last pointed out as "almost there" (its name as the owner set it); the newest answer wins. */
  almostSeen: z.string('pref_invalid').max(80, 'pref_invalid'),
  /** The day ("2026-10-02") the invite nudge was last shown. */
  inviteNudgeDay: z.string('pref_invalid').regex(/^\d{4}-\d{2}-\d{2}$/, 'pref_invalid'),
  /** The time (ms) until which the invite line under the export files stays hidden. */
  exportInviteHiddenUntil: flagMs,
  /** When (ms) the one-time card after the dentist's fifth exported case was shown (and so acted on or closed): it never comes back, on any device. */
  fifthExportCardAt: flagMs,
  /** The sign-up card for a colleague who joined as a guest was closed. */
  guestCardDismissed: z.boolean('pref_invalid'),
  /** The Home card that offers the made-up sample case was closed (by the dentist, or by the first case of their own): it never comes back. */
  sampleCardDismissed: z.boolean('pref_invalid'),
  /** The "Your public portfolio is open" moment was shown once (it never comes again on any device). */
  portfolioMomentSeen: z.boolean('pref_invalid'),
  /** Ids of the notifications that already produced a message on a device (so a second device does not announce them again). */
  billingNotified: z.array(flagId, 'pref_invalid').max(PREF_FLAG_LIST_MAX, 'pref_invalid'),
  /** The shared cases: when (ms) the dentist last looked at each, so the "new" marks agree on every device. */
  teamSeen: z
    .record(z.string('pref_invalid').regex(/^[A-Za-z0-9_-]{1,64}$/, 'pref_invalid'), flagMs, 'pref_invalid')
    .refine((m) => Object.keys(m).length <= PREF_TEAM_SEEN_MAX, 'pref_invalid'),
} as const;

/** Every preference the server accepts, with the exact shape of its value. */
export const PREF_SCHEMAS = {
  doctor: freeText(PREF_DOCTOR_MAX),
  clinic: freeText(PREF_CLINIC_MAX),
  /** The clinic's WhatsApp number for the patient page's "I have a question" button: digits with an optional leading +, empty = none. */
  clinicWhatsApp: z.string('pref_invalid').trim().max(PREF_WHATSAPP_MAX, 'pref_invalid').regex(/^(\+?\d+)?$/, 'pref_invalid'),
  defaultSpecialty: specialtyId.nullable(),
  defaultFormats: formats,
  recentSpecialties: z.array(specialtyId, 'pref_invalid').max(PREF_RECENT_SPECIALTIES_MAX, 'pref_invalid'),
  onboarded: z.boolean('pref_invalid'),
  driveSaveExports: z.boolean('pref_invalid'),
  /** Which export file kinds the automatic save to Google Drive sends (1 to 3 different ones). A device that never heard of the key means all three. */
  driveExportFormats: formats,
  /** Print the small "Made with CaseCapture" sign-up line at the end of the dentist's files. The free trial always prints it; a paid plan can turn it off. */
  showMadeWith: z.boolean('pref_invalid'),
  driveSyncMode: z.enum(PREF_DRIVE_SYNC_MODES, 'pref_invalid'),
  lang: z.enum(PREF_LANGUAGES, 'pref_invalid'),
  toothNumbering: z.enum(PREF_TOOTH_NUMBERING, 'pref_invalid'),
  /** Light, dark or follow the device. */
  theme: z.enum(PREF_THEMES, 'pref_invalid'),
  /** Motion: follow the phone (`auto`, the default), full, gentle (still moving, softer and slower) or off. */
  motionMode: z.enum(PREF_MOTION_SETTINGS, 'pref_invalid'),
  /** When (ms) the dentist answered or skipped the "about your practice" questions, so they are asked once per account and not once per device. */
  profilePromptAt: z.number('pref_invalid').int('pref_invalid').nonnegative('pref_invalid'),
  /**
   * When (ms) the dentist confirmed, ONCE for the account (at sign-up; an older account is asked once, the first time it shares), that they will only share a patient's photos with the patient's
   * agreement. It replaces every per-case "my patient agreed" tick. Stored here so every device agrees and the time is kept as the dentist's record. Never anything about a patient.
   */
  patientAgreementAt: z.number('pref_invalid').int('pref_invalid').positive('pref_invalid'),
  /**
   * When the dentist saw the quick tour of a shared team case, once per account: `colleague` = as a colleague who was invited (contributor or viewer),
   * `lead` = as the lead of a shared case. Each key is an ISO time and is set only when that tour was finished or skipped.
   */
  /**
   * "E-mail me about shared cases" (default ON): whether the server may e-mail this dentist about a shared team case ("it is your turn"). Stored as the
   * JSON text `true` / `false` in `user_prefs` (key `teamEmails`); NO row means ON. A dentist invited by e-mail who has no account yet is not affected.
   */
  teamEmails: z.boolean('pref_invalid'),
  /**
   * "Sound for notifications" (default ON): whether the app plays a short chime when a phone notification arrives while CaseCapture is OPEN and in front. When it is closed the
   * phone uses its own notification sound, which this cannot change. Stored as the JSON text `true` / `false`; NO row means ON.
   */
  notifySound: z.boolean('pref_invalid'),
  /**
   * "Send problem reports" (default ON): whether the app may report its own troubles (a slow or failed sync, a crash, a video that could not be made, and the day's request totals) to our server.
   * Numbers, kinds and the app's own scrubbed error text only; never anything about a patient (CLAUDE.md rule 7, `docs/privacy-issue-reports-paragraph.md`). A dentist's own "Report a problem" still works when it is off.
   * Stored as the JSON text `true` / `false`; NO row means ON.
   */
  issueReports: z.boolean('pref_invalid'),
  /**
   * "Help improve photo sorting" (default ON): whether the app may send the shared photo sorter a short numeric fingerprint of a photo (never the photo, a name or any text) together with its kind and specialty,
   * when the dentist sets or corrects a photo's category (CLAUDE.md rule 7, `docs/privacy-photo-sorter-paragraph.md`). Stored as the JSON text `true` / `false`; NO row means ON.
   */
  sorterShare: z.boolean('pref_invalid'),
  /** "Patient reminders": the dentist's choices for the patient page that brings patients back (one object: the rhythm of each specialty, which messages go, the Google review link, the time of day). See patientRetention.ts. */
  patientReminders: patientRemindersSchema,
  teamTour: z.strictObject({ colleague: isoTime.optional(), lead: isoTime.optional() }, 'pref_invalid'),
  ...FLAG_PREF_SCHEMAS,
} as const;

/**
 * Keys that WERE on the allow-list and are retired (`findable`: "Colleagues can find me by name"; every active dentist is findable now). An app on
 * another device that has not updated yet may still send one: it is read and DROPPED quietly (never an error, so the rest of that device's changes
 * still sync) and nothing is stored. A stored row of a retired key is never shown either (the API only answers keys on the list, and migration 0025
 * deleted the old `findable` rows). A key leaves this list only when no app that sends it can still be in use.
 */
export const RETIRED_PREF_KEYS = ['findable'] as const;
export const isRetiredPrefKey = (key: unknown): boolean => typeof key === 'string' && (RETIRED_PREF_KEYS as readonly string[]).includes(key);

export type PrefKey = keyof typeof PREF_SCHEMAS;
/** Every key on the allow-list, in a fixed order (derived from {@link PREF_SCHEMAS}, so a key can never be missing from one of them). */
export const PREF_KEYS: readonly PrefKey[] = Object.keys(PREF_SCHEMAS) as PrefKey[];
/** The value type of one preference. */
export type PrefValue<K extends PrefKey = PrefKey> = z.infer<(typeof PREF_SCHEMAS)[K]>;
/** Every preference with its value (what a device holds locally). */
export type Prefs = { [K in PrefKey]: PrefValue<K> };

export const isPrefKey = (key: string): key is PrefKey => Object.prototype.hasOwnProperty.call(PREF_SCHEMAS, key);

/** The value schema of one key. Throws for a key that is not on the allow-list (check with {@link isPrefKey} first). */
export function prefValueSchema<K extends PrefKey>(key: K): (typeof PREF_SCHEMAS)[K] {
  if (!isPrefKey(key)) throw new Error(`Unknown preference key: ${String(key)}`);
  return PREF_SCHEMAS[key];
}

/** One change: one key, its new value, and how long ago it was made on the device (so the server can order two devices' edits). */
export type PrefsChange = { [K in PrefKey]: { key: K; value: PrefValue<K>; agoMs?: number } }[PrefKey];

const agoMs = z.number('pref_invalid').int('pref_invalid').min(0, 'pref_invalid').max(PREF_CHANGE_AGE_MAX_MS, 'pref_invalid').optional();

/** One change; `value` is checked against the schema of its own key, and a key that is not on the allow-list fails. */
export const prefsChangeSchema = z.discriminatedUnion(
  'key',
  PREF_KEYS.map((key) => z.strictObject({ key: z.literal(key), value: PREF_SCHEMAS[key], agoMs })) as unknown as [z.ZodObject, ...z.ZodObject[]],
) as unknown as z.ZodType<PrefsChange>;

/**
 * Body of PUT /v1/me/prefs. A change of a retired key ({@link RETIRED_PREF_KEYS}) is accepted and dropped before the rest is checked, so the parsed
 * `changes` can be empty (the call then only answers with the account's current preferences). 1 to 20 changes must be SENT.
 */
export const putPrefsBodySchema = z.strictObject({
  changes: z
    .array(z.unknown(), 'pref_invalid')
    .min(1, 'pref_invalid')
    .max(PREFS_CHANGES_MAX, 'pref_invalid')
    .transform((list) => list.filter((c) => !(typeof c === 'object' && c !== null && isRetiredPrefKey((c as { key?: unknown }).key)))),
}).pipe(z.strictObject({ changes: z.array(prefsChangeSchema, 'pref_invalid') }));
export type PutPrefsBody = { changes: PrefsChange[] };

/** One stored preference as the server answers it: the value and when it was last changed (ms). */
export type PrefEntry<K extends PrefKey = PrefKey> = { value: PrefValue<K>; at: number };

/** The clinic logo is a file of its own; the answer only carries its fingerprint so a device knows whether it already has it. */
export interface PrefsLogo {
  sha256: string;
  size: number;
  at: number;
}

/** The templates and learned vocabulary are one file of their own (see library.ts); the answer carries its fingerprint, like the logo's. */
export type PrefsLibrary = PrefsLogo;

/** Answer of GET / PUT /v1/me/prefs. `prefs` holds only the keys the server has a value for. */
export interface PrefsAnswer {
  prefs: Partial<{ [K in PrefKey]: PrefEntry<K> }>;
  logo: PrefsLogo | null;
  /** The synced library file (templates + learned vocabulary), or null when none was saved yet. */
  library: PrefsLibrary | null;
  serverTime: number;
}

/** The fingerprint of a file the server keeps for the account (the logo, the library). */
const fileFingerprint = z.strictObject({ sha256: z.string().regex(/^[0-9a-f]{64}$/), size: z.number().int().min(1), at: z.number().int().min(0) });

/**
 * How a device reads the server's answer. A key this version of the app does not know is IGNORED (dropped), not refused: a newer
 * version on another device may already have saved a preference that was added later, and an older app that is still open must keep
 * syncing the preferences it does know. A known key with a value of the wrong shape still refuses the whole answer (the device keeps
 * what it has). What a device may SEND stays strict (`prefsChangeSchema`): the server only stores keys from the list.
 */
export const prefsAnswerSchema = z.strictObject({
  prefs: z.object(
    Object.fromEntries(PREF_KEYS.map((key) => [key, z.strictObject({ value: PREF_SCHEMAS[key], at: z.number().int().min(0) }).optional()])),
  ),
  logo: fileFingerprint.nullable(),
  // A server from before the library existed does not send it: that means "none".
  library: fileFingerprint.nullable().default(null),
  serverTime: z.number().int().min(0),
}) as unknown as z.ZodType<PrefsAnswer>;

/** Body of PUT /v1/me/drive-hint: a device that connected (or disconnected) Google Drive tells the server which account, so another device can say which one to use. */
export const driveHintBodySchema = z.strictObject({
  email: z.string('email_invalid').trim().max(254, 'email_invalid').refine(isEmail, 'email_invalid').nullable(),
});
export type DriveHintBody = z.infer<typeof driveHintBodySchema>;

// Compile-time proof that the hand-rolled schemas and interfaces describe the same thing.
type InferredPrefsChange = z.infer<typeof prefsChangeSchema>;
const _prefsChangeSame: [PrefsChange] extends [InferredPrefsChange] ? ([InferredPrefsChange] extends [PrefsChange] ? true : never) : never = true;
type InferredPrefsAnswer = z.infer<typeof prefsAnswerSchema>;
const _prefsAnswerSame: [PrefsAnswer] extends [InferredPrefsAnswer] ? ([InferredPrefsAnswer] extends [PrefsAnswer] ? true : never) : never = true;
void _prefsChangeSame;
void _prefsAnswerSame;
