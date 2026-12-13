import { z } from 'zod';
import { SPECIALTY_ID_RE } from './profile.js';
import { SORTER_KINDS, SORTER_VEC_RE } from './sorter.js';
import { MY_TOOTH_OPTION_LIMITS, myToothOptionsSchema } from './myToothOptions.js';
import { TOOTH_OPTION_ID_RE } from './toothOptions.js';

/**
 * The dentist's LIBRARY, synced through our server so a second device has the same "My templates" and the same suggestions:
 * their own specialty templates, the vocabulary the app learned (which chips they use most), how often two chips are used together,
 * and the photo-sorting corrections. One JSON file per account (GET/PUT /v1/me/library), stored like the clinic logo.
 *
 * PRIVACY (the product's one promise): nothing in this file may describe a patient, so the server can read it safely. That is enforced HERE,
 * not trusted to the app:
 *  - learned vocabulary is accepted only for fields that are clinical word lists (findings, problem list, steps, plan rows, rationales,
 *    case types). The chief-complaint field (`<specialty>|cc`) and any field this list does not know are REFUSED;
 *  - a photo correction keeps what the picture looks like (eight summary numbers) and the two categories, but NOT the file-name hint:
 *    file names often carry a patient's name, so `nameHint` must be the empty string;
 *  - every string is short, every list has a cap, and the whole file is capped (the route also limits the request body to 512 KB).
 * The shapes mirror the rows the web app keeps in IndexedDB (apps/web/src/storage/db.ts) exactly, so a device pushes its rows as they are.
 */

export const LIBRARY_VERSION = 1;
/** The whole file, as JSON text. The API also refuses a request body above this size (413). */
export const LIBRARY_MAX_BYTES = 512 * 1024;
export const LIBRARY_MAX_TEMPLATES = 200;
export const LIBRARY_MAX_LEARNED = 5_000;
export const LIBRARY_MAX_PAIRS = 20_000;
export const LIBRARY_MAX_CORRECTIONS = 5_000;
/** A device SENDS at most this many corrections (the newest): each carries a fingerprint, and the whole file must stay under {@link LIBRARY_MAX_BYTES}. */
export const LIBRARY_SEND_MAX_CORRECTIONS = 700;
/** Every free string of the file (labels, chips, values). */
export const LIBRARY_TEXT_MAX = 200;
/** The clinical-tools section of one template is free-form JSON on the server: bounded in depth and in size. */
export const LIBRARY_CLINICAL_MAX_DEPTH = 8;
export const LIBRARY_CLINICAL_MAX_BYTES = 64 * 1024;
/** A learned field id is longer than a word: `<specialty>|why.<plan row>.<option>` holds two names. */
const FIELD_MAX = 300;
const TIME_MAX = 10_000_000_000_000;

/** Short codes only (they are what the API answers with); a value is never echoed in an error. */
const E = {
  invalid: 'library_invalid',
  long: 'library_too_long',
  many: 'library_too_many',
  field: 'library_field_forbidden',
  hint: 'library_name_hint_forbidden',
  json: 'library_json_too_deep_or_large',
  duplicate: 'library_duplicate',
} as const;

const str = (max: number = LIBRARY_TEXT_MAX) => z.string(E.invalid).max(max, E.long);
const num = (min = 0, max = Number.MAX_SAFE_INTEGER) => z.number(E.invalid).int(E.invalid).min(min, E.invalid).max(max, E.invalid);
const list = <T extends z.ZodType>(item: T, max: number) => z.array(item, E.invalid).max(max, E.many);
const obj = <S extends z.ZodRawShape>(shape: S) => z.strictObject(shape, E.invalid);
/** A list whose rows must all have a different `id` (they are primary keys on the device). */
const listById = <T extends z.ZodType<{ id: string }>>(item: T, max: number) =>
  list(item, max).refine((rows) => new Set(rows.map((r) => r.id)).size === rows.length, E.duplicate);

// ---------------------------------------------------------------- learned vocabulary

const SP = '[a-z][a-z0-9_~-]{1,40}';
/**
 * The fields the app learns words for, taken from apps/web/src/features/learning/engine.ts (`planField`, `whyField`, `caseValues`) and the
 * chip boxes of the case editor: `<specialty>|findings`, `|problem.<slot>`, `|steps.<slot>`, `|plan.<row name>`, `|why.<row name>.<option>`,
 * `|casetype`. Deliberately NOT here: `|cc` (the chief complaint, in the patient's own words) and anything else.
 */
const LEARNED_FIELD_RE = new RegExp(
  `^${SP}\\|(?:findings|casetype|(?:problem|steps)\\.[A-Za-z0-9_-]{1,40}|plan\\.[^\\p{C}|]{1,200}|why\\.[^\\p{C}|]{1,260})$`,
  'u',
);

/** Is this a field of clinical vocabulary (one the library may carry)? The app uses it to leave out every other row before it pushes. */
export const isLearnedFieldAllowed = (field: string): boolean => field.length <= FIELD_MAX && LEARNED_FIELD_RE.test(field);

/** A pair side is `<field>=<lower-cased value>`: the field part must be a clinical one as well. */
export function isPairSideAllowed(side: string): boolean {
  const cut = side.indexOf('=');
  return cut > 0 && cut < side.length - 1 && side.length <= FIELD_MAX + 1 + LIBRARY_TEXT_MAX && isLearnedFieldAllowed(side.slice(0, cut));
}

const learnedItemSchema = obj({
  /** `${field}::${value.toLowerCase()}` */
  id: str(FIELD_MAX + 2 + LIBRARY_TEXT_MAX),
  field: z.string(E.invalid).refine(isLearnedFieldAllowed, E.field),
  value: str().min(1, E.invalid),
  count: num(0, 1_000_000_000),
  lastUsed: num(0, TIME_MAX),
  custom: z.boolean(E.invalid),
  pinned: z.boolean(E.invalid),
  hidden: z.boolean(E.invalid),
}).refine((i) => i.id.startsWith(`${i.field}::`), E.invalid);

const pairSide = z.string(E.invalid).refine(isPairSideAllowed, E.field);
const pairItemSchema = obj({
  /** `${a}||${b}` */
  id: str(2 * (FIELD_MAX + 1 + LIBRARY_TEXT_MAX) + 2),
  a: pairSide,
  b: pairSide,
  count: num(1, 1_000_000_000),
});

// ---------------------------------------------------------------- photo corrections

/** A photo category id (`extraoral`, a template's own ones ...). */
const CATEGORY_ID_RE = /^[A-Za-z0-9_~.:-]{1,60}$/;
const categoryId = z.string(E.invalid).regex(CATEGORY_ID_RE, E.invalid);
const specialtyId = z.string(E.invalid).regex(SPECIALTY_ID_RE, E.invalid);

const correctionSchema = obj({
  /** The device's own row number: meaningless elsewhere, accepted so a row can be sent as it is. */
  id: num().optional(),
  specialty: specialtyId,
  /** Eight summary numbers about how the picture looks (colour shares, edge share, shape): not the picture, and they cannot be turned back into one. */
  features: list(z.number(E.invalid).min(-1_000, E.invalid).max(1_000, E.invalid), 16),
  /** The file-name hint is where a patient's name could hide ("ahmed ali front"): the server accepts only the empty string. */
  nameHint: z.literal('', E.hint),
  from: categoryId,
  to: categoryId,
  at: num(0, TIME_MAX),
  /** The kind of the category the photo was put in (face / intra / ...): lets what was learned in one specialty help in another. Optional (older apps send none). */
  kind: z.enum(SORTER_KINDS, E.invalid).optional(),
  /** The photo's fingerprint: 64 numbers in text form (made on the device by a small model; it cannot be turned back into a picture). Optional (older apps send none). */
  embed: z.string(E.invalid).regex(SORTER_VEC_RE, E.invalid).optional(),
});

// ---------------------------------------------------------------- templates

const column = obj({ label: str(), presets: list(str(), 200), slot: num(0, 100_000).optional(), neutral: list(str(), 200).optional() });
const planRow = obj({ label: str(), presets: list(str(), 200), why: list(str(), 200).optional(), key: str().optional() });
const photoCategory = obj({
  id: categoryId,
  label: str(),
  kind: z.enum(['face', 'intra', 'opg', 'ceph', 'rad', 'during', 'final', 'profile', 'steps', 'diagnosis', 'unused'], E.invalid),
});
const shot = obj({
  label: str(),
  cat: categoryId,
  icon: z.enum(
    ['face-front', 'face-profile', 'face-smile', 'face-34', 'intra-front', 'intra-right', 'intra-left', 'occ-upper', 'occ-lower', 'xray-pano', 'xray-ceph', 'xray-pa', 'xray-cbct', 'tooth'],
    E.invalid,
  ),
});

/** The editable sections of a specialty (features/templates/types.ts `Sections`). */
const sectionsShape = {
  problem: list(column, 30),
  steps: list(column, 30),
  plan: list(planRow, 60),
  findings: list(str(), 500),
  cc: list(str(), 500),
  caseTypes: list(str(), 100),
  photoCats: list(photoCategory, 60),
  shots: list(shot, 100),
};

/** JSON values only, nested at most `maxDepth` containers deep. It gives up as soon as the limit is passed, so a hostile nesting cannot exhaust the stack. */
function isBoundedJson(value: unknown, maxDepth: number): boolean {
  const walk = (v: unknown, depth: number): boolean => {
    if (v === null || typeof v === 'string' || typeof v === 'boolean') return true;
    if (typeof v === 'number') return Number.isFinite(v);
    if (typeof v !== 'object') return false;
    if (depth > maxDepth) return false;
    if (Array.isArray(v)) return v.every((x) => walk(x, depth + 1));
    const proto = Object.getPrototypeOf(v);
    if (proto !== Object.prototype && proto !== null) return false;
    return Object.values(v as Record<string, unknown>).every((x) => walk(x, depth + 1));
  };
  return walk(value, 1);
}

/** A template's own clinical-tools settings (validated on the device by `parseClinical`): here only an object, bounded in depth and size. */
const clinicalSchema = z.custom<Record<string, unknown>>((v) => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  return isBoundedJson(v, LIBRARY_CLINICAL_MAX_DEPTH) && new TextEncoder().encode(JSON.stringify(v)).length <= LIBRARY_CLINICAL_MAX_BYTES;
}, E.json);

const templateSchema = obj({
  id: specialtyId,
  name: str(),
  nameAr: str(),
  icon: str(40),
  desc: str(),
  descAr: str(),
  titles: obj({ problem: str(), steps: str(), plan: str() }),
  ...sectionsShape,
  widgets: list(z.string(E.invalid).regex(/^[A-Za-z][A-Za-z0-9_-]{0,40}$/, E.invalid), 100),
  clinical: clinicalSchema.optional(),
  builtIn: z.boolean(E.invalid),
  baseId: specialtyId,
  updatedAt: num(0, TIME_MAX),
  baseVersion: num(0, 1_000_000).optional(),
  baseSnapshot: obj(sectionsShape).optional(),
  nextSlot: obj({ problem: num(0, 100_000), steps: num(0, 100_000) }).optional(),
  clinicalAt: num(0, TIME_MAX).optional(),
  /** An own template (one made from scratch, id `t_…`) taken off the New case list; it still opens the cases that use it. */
  hidden: z.boolean(E.invalid).optional(),
  /** An own template that was deleted: the row stays (a tombstone, same `id`) so the deletion reaches the other devices and the template is not brought back by a device that still has it. */
  deletedAt: num(0, TIME_MAX).optional(),
});

// ---------------------------------------------------------------- habits

/** Most entries of each habit map (the newest / most used stay). */
export const LIBRARY_HABIT_KEY_TAUGHT_MAX = 400;
export const LIBRARY_HABIT_WAY_TAUGHT_MAX = 80;
export const LIBRARY_HABIT_USAGE_MAX = 400;
export const LIBRARY_HABIT_WEEKS_MAX = 120;
/** A key-finding choice is named `<group>:<option or suggestion id>`: ids the app made, no spaces, no letters outside A-Z. */
export const HABIT_KEY_TAUGHT_RE = /^[A-Za-z0-9][A-Za-z0-9_.~-]{0,63}:[A-Za-z0-9_.~-]{1,120}$/;
/** The kind of treatment a one-step-or-each choice is about: one word. */
export const HABIT_WAY_TAUGHT_RE = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
/** A week of the weekly streak: the date of its first day. */
export const HABIT_WEEK_RE = /^\d{4}-\d{2}-\d{2}$/;

const capped = <T extends Record<string, unknown>>(max: number) => (m: T) => Object.keys(m).length <= max;
const habitKeyTaught = z
  .record(z.string(E.invalid).regex(HABIT_KEY_TAUGHT_RE, E.invalid), obj({ v: z.enum(['on', 'off'], E.invalid), at: num(0, TIME_MAX) }), E.invalid)
  .refine(capped(LIBRARY_HABIT_KEY_TAUGHT_MAX), E.many);
const habitWayTaught = z
  .record(z.string(E.invalid).regex(HABIT_WAY_TAUGHT_RE, E.invalid), obj({ v: z.enum(['all', 'each'], E.invalid), at: num(0, TIME_MAX) }), E.invalid)
  .refine(capped(LIBRARY_HABIT_WAY_TAUGHT_MAX), E.many);
const habitUsage = z
  .record(z.string(E.invalid).regex(TOOTH_OPTION_ID_RE, E.invalid), num(1, 1_000_000_000), E.invalid)
  .refine(capped(LIBRARY_HABIT_USAGE_MAX), E.many);

/**
 * How the dentist works, learned by the app, so a second device starts with the same defaults: which findings they starred or un-starred (`keyTaught`),
 * whether they prefer one step for all teeth or one per tooth (`wayTaught`), how often they apply each tooth-chart option (`toothUsage`, only the
 * counts), and the weeks of their weekly streak (`weeks`). PRIVACY: every key is an id the app or the shared option tree made (the patterns above and
 * `TOOTH_OPTION_ID_RE`: letters, digits and a few signs, never a space), every value is a fixed word, a count or a time, and the object refuses
 * every other field - so no word of a note, no name and no number from a patient can ride in it.
 */
export const habitsSchema = obj({
  keyTaught: habitKeyTaught.optional(),
  wayTaught: habitWayTaught.optional(),
  toothUsage: obj({ findings: habitUsage.optional(), plan: habitUsage.optional() }).optional(),
  weeks: list(z.string(E.invalid).regex(HABIT_WEEK_RE, E.invalid), LIBRARY_HABIT_WEEKS_MAX).optional(),
});
export type LibraryHabits = z.infer<typeof habitsSchema>;

// ---------------------------------------------------------------- the file

/** Body of PUT /v1/me/library and the answer of GET /v1/me/library. Unknown keys anywhere are refused. */
export const librarySchema = obj({
  v: z.literal(LIBRARY_VERSION, E.invalid),
  templates: listById(templateSchema, LIBRARY_MAX_TEMPLATES),
  learned: listById(learnedItemSchema, LIBRARY_MAX_LEARNED),
  pairs: listById(pairItemSchema, LIBRARY_MAX_PAIRS),
  corrections: list(correctionSchema, LIBRARY_MAX_CORRECTIONS),
  /** The dentist's own tooth-chart options (vocabulary only, one set for all their specialties). Optional: a file without it stays valid, and an older app ignores it. */
  toothOptions: myToothOptionsSchema
    .refine((m) => new TextEncoder().encode(JSON.stringify(m)).length <= MY_TOOTH_OPTION_LIMITS.bytes, E.long)
    .optional(),
  /** How the dentist works (key-finding choices, one-step-or-each choices, option counts, weekly streak): ids, words and numbers only. Optional: a file without it stays valid, and an older app ignores it. */
  habits: habitsSchema.optional(),
});
export type Library = z.infer<typeof librarySchema>;
export type LibraryTemplate = Library['templates'][number];
export type LibraryLearned = Library['learned'][number];
export type LibraryPair = Library['pairs'][number];
export type LibraryCorrection = Library['corrections'][number];

/** What GET / PUT /v1/me/library tell a device about the stored file (the same shape as the logo's fingerprint). */
export interface LibraryFingerprint {
  sha256: string;
  size: number;
  at: number;
}
