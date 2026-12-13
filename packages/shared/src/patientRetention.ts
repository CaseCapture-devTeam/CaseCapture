import { z } from 'zod';
import { TEAM_BOX_CHARS } from './teamCase.js';

/**
 * THE PATIENT PAGE THAT BRINGS PATIENTS BACK: the contract the API and the web app both code against.
 *
 * Three things travel between a patient's page and the dentist, and none of them is readable by our server:
 *
 *  1. ANSWERS (a patient taps "Yes, I will come", "I have some pain", five stars ...). The patient's browser makes a small JSON `{kind, value, ref?, note?, at}` ({@link patientAnswerSchema}),
 *     locks it with the dentist's ACCOUNT public key (a hybrid box, see {@link PATIENT_ANSWER_BOX_RE}) and posts only the box. The server keeps the ciphertext, a page id, an owner id, a time
 *     and one clear bit, `urgent` ("Please call me", so the phone can be buzzed with a different generic sentence). The dentist's devices fetch the boxes and open them; handled marks are kept on the
 *     row (a time, nothing about the content).
 *  2. THE PATIENT'S PHONE ADDRESS (Web Push) for "News about your treatment": kept per page, removed with the page. A push carries `{type:'patient_news', page, lang}` and nothing else: the clinic's
 *     name and the way to open the page live only on the patient's phone.
 *  3. A PUSH TO THE DENTIST when an answer arrives: a generic account push (`patient_answer`, or `patient_call` for an urgent one) that carries no words about the patient.
 */

/** What a patient can tell the clinic. */
export const PATIENT_ANSWER_KINDS = ['confirm', 'other_time', 'feel', 'rating', 'late', 'review'] as const;
export type PatientAnswerKind = (typeof PATIENT_ANSWER_KINDS)[number];

/** The values each kind may carry. `rating` is the digit 1..5; `review` says the patient was sent to the clinic's Google review page. */
export const PATIENT_ANSWER_VALUES = {
  confirm: ['yes'],
  other_time: ['earlier', 'later', 'other_day'],
  feel: ['fine', 'pain', 'call'],
  rating: ['1', '2', '3', '4', '5'],
  late: ['running_late'],
  review: ['sent'],
} as const satisfies Record<PatientAnswerKind, readonly string[]>;

/** The longest private note a patient can leave with a low rating (characters). */
export const PATIENT_NOTE_MAX = 400;

/**
 * The PLAINTEXT of an answer, made on the patient's phone and opened on the dentist's device. `ref` names what it is about: the date of the visit (`2026-11-17`) or the aftercare day (`d1`, `d3`, `d7`);
 * `at` is the patient phone's time (ms). Nothing else, and never a name: the dentist's device finds the case from the page id.
 */
export const patientAnswerSchema = z
  .object({
    kind: z.enum(PATIENT_ANSWER_KINDS),
    value: z.string().min(1).max(20),
    ref: z.string().max(24).optional(),
    note: z.string().max(PATIENT_NOTE_MAX).optional(),
    /** The patient ticked "the doctor may show my words on their public page, without my name". Only ever `true`, only with a note; locked inside the box like the note itself. */
    share: z.literal(true).optional(),
    at: z.number().int().min(0).max(9_999_999_999_999),
  })
  .strict()
  .refine((a) => (PATIENT_ANSWER_VALUES[a.kind] as readonly string[]).includes(a.value), { path: ['value'], message: 'answer_value_invalid' })
  .refine((a) => a.note === undefined || a.kind === 'rating', { path: ['note'], message: 'answer_note_not_allowed' })
  .refine((a) => a.share === undefined || (a.kind === 'rating' && a.note !== undefined), { path: ['share'], message: 'answer_share_not_allowed' });
export type PatientAnswer = z.infer<typeof patientAnswerSchema>;

/**
 * An answer the dentist should look at soon even though it is not a call: a LOW private rating (1 to 3 stars; the note that follows it is not counted again) or "some pain". The patient's phone sets the clear
 * `low` bit with it, so the dentist's phone gets its own generic sentence; the stars themselves stay locked.
 */
export const isLowAnswer = (a: Pick<PatientAnswer, 'kind' | 'value'> & { note?: string | undefined }): boolean =>
  (a.kind === 'rating' && a.note === undefined && Number(a.value) >= 1 && Number(a.value) <= 3) || (a.kind === 'feel' && a.value === 'pain');

/** An answer that asks the dentist to call. */
export const isUrgentAnswer = (a: Pick<PatientAnswer, 'kind' | 'value'>): boolean => a.kind === 'feel' && a.value === 'call';

/**
 * The locked answer: `<account box>.<sealed text>`. The first part is an RSA-OAEP box of exactly {@link TEAM_BOX_CHARS} characters holding a random 32-byte AES-GCM key (locked with the dentist's account
 * public key, the same box as a page key); the second is base64url of `iv (12 bytes) + AES-GCM ciphertext` of the answer JSON. The server checks the SHAPE only.
 */
export const PATIENT_ANSWER_BOX_MAX = 3000;
/** The shortest box the database accepts (its CHECK is 400..3000), so a too-short box is a 422 here and never a database error. */
export const PATIENT_ANSWER_BOX_MIN = 400;
export const PATIENT_ANSWER_BOX_RE = new RegExp(`^[A-Za-z0-9_-]{${TEAM_BOX_CHARS}}\\.[A-Za-z0-9_-]{${PATIENT_ANSWER_BOX_MIN - TEAM_BOX_CHARS - 1},${PATIENT_ANSWER_BOX_MAX - TEAM_BOX_CHARS - 1}}$`);

/** Caps: answers kept per page, accepted per page per day, and how long a row lives. */
export const PATIENT_ANSWERS_PER_PAGE_MAX = 200;
export const PATIENT_ANSWERS_PER_PAGE_PER_DAY = 30;
export const PATIENT_ANSWER_DAYS = 180;
/** The dentist's list answers at most this many rows at once. */
export const PATIENT_ANSWERS_LIST_MAX = 200;

/** `POST /v1/public/patient-page/:id/answer` (no login: the page id is the capability). */
export const postPatientAnswerBodySchema = z
  .object({
    box: z.string().regex(PATIENT_ANSWER_BOX_RE, 'answer_box_invalid'),
    /** The one clear bit: "Please call me". Lets the server buzz the dentist's phone with a different generic sentence. */
    urgent: z.boolean().optional(),
    /** The second clear bit: a LOW private rating (1 to 3 stars) or "some pain". Lets the server buzz the dentist's phone with its own generic sentence ("A patient left a low rating or some pain"); the stars themselves stay locked. */
    low: z.boolean().optional(),
  })
  .strict();
export type PostPatientAnswerBody = z.infer<typeof postPatientAnswerBodySchema>;

/** `GET /v1/public/patient-page/:id/owner-key`: the dentist's ACCOUNT public key (SPKI, base64url; public by nature), so the page can lock an answer. 404 `page_gone` for a page that is not alive. */
export const patientOwnerKeyResponseSchema = z.object({ publicKey: z.string().regex(/^[A-Za-z0-9_-]{380,420}$/) }).strict();
export type PatientOwnerKeyResponse = z.infer<typeof patientOwnerKeyResponseSchema>;

/** `GET /v1/public/push-key`: the server's public signing key, for a patient's phone to subscribe (no login). */
export const publicPushKeyResponseSchema = z.object({ key: z.string().regex(/^[A-Za-z0-9_-]{80,100}$/) }).strict();

/**
 * `POST /v1/public/patient-page/:id/push` (subscribe, same body as a dentist's `PUT /v1/me/push`) and `DELETE /v1/public/patient-page/:id/push` (`{ endpoint }`).
 * A page keeps at most {@link PATIENT_PUSH_MAX_DEVICES} phones (the one seen longest ago goes). One phone may follow several pages (the unique key is page + endpoint).
 */
export const PATIENT_PUSH_MAX_DEVICES = 5;

/** One stored answer as the dentist's devices read it (`GET /v1/patient-answers`). */
export interface PatientAnswerRow {
  id: string;
  pageId: string;
  box: string;
  urgent: boolean;
  createdAt: number;
  handledAt: number | null;
}
export interface PatientAnswersResponse {
  answers: PatientAnswerRow[];
  serverTime: number;
}

/** `POST /v1/patient-answers/handled`: mark up to 100 answers handled (or not). Idempotent. Only the owner's rows change. */
export const patientAnswersHandledBodySchema = z
  .object({
    ids: z.array(z.string().regex(/^[0-9a-f-]{36}$/)).min(1).max(100),
    handled: z.boolean(),
  })
  .strict();
export type PatientAnswersHandledBody = z.infer<typeof patientAnswersHandledBodySchema>;

/** `POST /v1/patient-pages/:id/notify`: tell the page's phones "News about your treatment". At most one per page per week (429 `notify_too_soon`, with `retryAt`). */
export const PATIENT_NOTIFY_INTERVAL_MS = 7 * 86_400_000;
/**
 * The optional body of `POST /v1/patient-pages/:id/notify`: a hint of WHAT KIND of reminder this is, and nothing about the patient. `aftercare` (the day 1 / 3 / 7 check-ins after a surgery) may use
 * more than the weekly allowance, up to {@link PATIENT_AFTERCARE_PER_WEEK} times in seven days; every other reminder is one a week.
 */
export const PATIENT_NOTIFY_KINDS = ['aftercare', 'reminder'] as const;
export type PatientNotifyKind = (typeof PATIENT_NOTIFY_KINDS)[number];
export const PATIENT_AFTERCARE_PER_WEEK = 3;
export const patientNotifyBodySchema = z.object({ kind: z.enum(PATIENT_NOTIFY_KINDS).optional() }).strict();
export type PatientNotifyBody = z.infer<typeof patientNotifyBodySchema>;
export interface PatientNotifyResponse {
  /** How many phones were sent a notification. 0 when nobody turned notifications on (the week is then not used up). */
  sent: number;
}
export const PATIENT_NOTIFY_ERROR = { tooSoon: 'notify_too_soon' } as const;

/* ------------------------------- the dentist's choices (synced preference `patientReminders`) ------------------------------- */

/** Rhythm groups: the specialties that come back on the same beat. Orthodontics also holds aligners; implants also hold surgery; general holds everything else. */
export const PATIENT_RHYTHM_GROUPS = ['ortho', 'endo', 'implant', 'perio', 'general'] as const;
export type PatientRhythmGroup = (typeof PATIENT_RHYTHM_GROUPS)[number];
/** The group of a specialty id. */
export function rhythmGroupOf(specialtyId: string): PatientRhythmGroup {
  if (specialtyId === 'ortho' || specialtyId === 'aligner') return 'ortho';
  if (specialtyId === 'endo') return 'endo';
  if (specialtyId === 'implant' || specialtyId === 'surgery') return 'implant';
  if (specialtyId === 'perio') return 'perio';
  return 'general';
}

export const PATIENT_REMINDER_TIMES = ['morning', 'afternoon', 'evening'] as const;
export type PatientReminderTime = (typeof PATIENT_REMINDER_TIMES)[number];
/** The hour (clinic time, 24 h) each time of day stands for: morning 10, afternoon 16, evening 19. */
export const PATIENT_REMINDER_HOUR: Record<PatientReminderTime, number> = { morning: 10, afternoon: 16, evening: 19 };

const weeks = (max: number) => z.number('pref_invalid').int('pref_invalid').min(1, 'pref_invalid').max(max, 'pref_invalid');
const rhythmRow = z.strictObject({ every: weeks(52), after: weeks(60), on: z.boolean('pref_invalid') }, 'pref_invalid');
/** The Google review link: empty, or an https address. */
export const PATIENT_REVIEW_LINK_MAX = 300;
export const patientReviewLinkSchema = z
  .string('pref_invalid')
  .trim()
  .max(PATIENT_REVIEW_LINK_MAX, 'pref_invalid')
  .refine((v) => v === '' || /^https:\/\/[^\s<>"'\\]+$/i.test(v), 'pref_invalid');

/**
 * The clinic's Facebook page review link: empty, or an https address on facebook.com / fb.com (www., m. and other subdomains included). Pro only (the patient page shows it only for a Pro dentist). A link on any other host
 * is refused, so a typo cannot send a patient somewhere else.
 */
export const PATIENT_FACEBOOK_HOSTS = ['facebook.com', 'fb.com'] as const;
export function isFacebookReviewLink(v: string): boolean {
  if (v === '') return true;
  if (v.length > PATIENT_REVIEW_LINK_MAX || !/^https:\/\/[^\s<>"'\\]+$/i.test(v)) return false;
  try {
    const host = new URL(v).hostname.toLowerCase();
    return PATIENT_FACEBOOK_HOSTS.some((d) => host === d || host.endsWith(`.${d}`));
  } catch {
    return false;
  }
}
export const patientFacebookLinkSchema = z
  .string('pref_invalid')
  .trim()
  .max(PATIENT_REVIEW_LINK_MAX, 'pref_invalid')
  .refine(isFacebookReviewLink, 'pref_invalid');

export const patientRemindersSchema = z.strictObject(
  {
    on: z.boolean('pref_invalid'),
    rhythm: z.strictObject(Object.fromEntries(PATIENT_RHYTHM_GROUPS.map((g) => [g, rhythmRow])) as Record<PatientRhythmGroup, typeof rhythmRow>, 'pref_invalid'),
    msgs: z.strictObject(
      { dayBefore: z.boolean('pref_invalid'), confirm: z.boolean('pref_invalid'), checkin: z.boolean('pref_invalid'), late: z.boolean('pref_invalid'), finished: z.boolean('pref_invalid') },
      'pref_invalid',
    ),
    review: patientReviewLinkSchema,
    /** The Facebook page review link (migration-free: an older copy simply has none). */
    reviewFb: patientFacebookLinkSchema.optional(),
    time: z.enum(PATIENT_REMINDER_TIMES, 'pref_invalid'),
  },
  'pref_invalid',
);
export type PatientReminders = z.infer<typeof patientRemindersSchema>;

/** What a dentist who never opened the settings gets: everything on, the beats of each specialty, no review link, afternoon. (General dentistry is off: a check-up is yearly, not a rhythm.) */
export const PATIENT_REMINDERS_DEFAULT: PatientReminders = {
  on: true,
  rhythm: {
    ortho: { every: 4, after: 5, on: true },
    endo: { every: 1, after: 2, on: true },
    implant: { every: 2, after: 4, on: true },
    perio: { every: 12, after: 14, on: true },
    general: { every: 26, after: 30, on: false },
  },
  msgs: { dayBefore: true, confirm: true, checkin: true, late: true, finished: true },
  review: '',
  reviewFb: '',
  time: 'afternoon',
};

/* ------------------------------- the patient engine: free for a few cases, then Pro ------------------------------- */

/**
 * THE PATIENT ENGINE = everything that brings patients back: reminders to late patients, the check-ins after a surgery, the patient's phone notifications, the Google / Facebook review buttons, the full
 * Patient feedback details and the rating on the public portfolio. A dentist without Pro (free trial, wallet, Basic) may use it on a few cases only (the owner's rule `patientEngineFree`, default 3); a Pro dentist
 * on all. Collecting a patient's private rating is NEVER part of it. A case is one patient page; it counts from the first moment it used the engine (`patient_pages.engine_at`) and stays counted.
 */
export const PATIENT_ENGINE_FREE_DEFAULT = 3;
export const PATIENT_ENGINE_FREE_MIN = 0;
export const PATIENT_ENGINE_FREE_MAX = 20;
/** The error code of a refusal (HTTP 402) because the free cases are used and the dentist is not on Pro. */
export const PATIENT_ENGINE_ERROR = { locked: 'patient_engine_locked' } as const;

/** `GET /v1/patient-pages/engine/status`: the engine as this dentist stands (what the app draws "N of 3 free cases used" from). */
export interface PatientEngineStatus {
  /** On a Pro plan right now: no limit. */
  pro: boolean;
  /** The owner's number of free cases (for a dentist who is not on Pro). */
  free: number;
  /** The pages that already used the engine (ids), newest first. */
  pageIds: string[];
}

/** `POST /v1/patient-pages/:id/engine`: the page used the engine (idempotent). 402 `patient_engine_locked` when the free cases are used. */
export interface PatientEngineClaimResponse extends PatientEngineStatus {
  ok: true;
}
