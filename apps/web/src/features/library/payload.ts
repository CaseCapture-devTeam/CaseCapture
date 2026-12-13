import {
  LIBRARY_MAX_BYTES,
  LIBRARY_MAX_CORRECTIONS,
  LIBRARY_SEND_MAX_CORRECTIONS,
  LIBRARY_MAX_LEARNED,
  LIBRARY_MAX_TEMPLATES,
  LIBRARY_VERSION,
  isLearnedFieldAllowed,
  isPairSideAllowed,
  librarySchema,
  myToothOptionsFits,
  type Library,
  type LibraryHabits,
  type MyToothOptions,
} from '@casecapture/shared';
import type { CustomTemplate, LearnedItem, PairItem, PhotoCorrection } from '@/storage/db';
import { correctionKey } from '@/storage/merge';
import { habitsForSend, type Habits } from './habits';

/**
 * What the dentist's device may tell our server about their library. Pure functions (no storage, no network), so the privacy rule is tested alone.
 *
 * THE RULE: nothing that can describe a patient. The server accepts only what `librarySchema` allows (it refuses the rest), and this file is the
 * other half of that promise: the app never even builds a request that holds anything else.
 *  - templates: the dentist's own specialty templates, whole (they are written as reusable structure and preset chips, not about a patient);
 *  - corrections: how a picture looked (summary numbers) and the two categories, with the file-name hint ALWAYS empty (a file name can carry a
 *    patient's name) and without the device's own row number;
 *  - learned: ONLY values that were not typed by the dentist (built-in or template preset chips: how often used, pinned, hidden) and only in the
 *    fields the server lists as clinical word lists. A value the dentist typed themselves (`custom`) is a word from a case note: it never leaves
 *    the device through us (it still travels through their own Google Drive);
 *  - tooth options: the dentist's own tooth-chart options (names of findings and treatments, marks, a first-shown order): clinical vocabulary the
 *    dentist chose for the picker, one small section (32 KB at most). A value that does not fit the shared format is left out, never repaired;
 *  - habits: ids, fixed words, counts and dates only (which findings were starred, one step or one per tooth, how often each tooth-chart option is used, the
 *    weeks of the weekly streak); every key must fit the shared pattern or it is left out, so no word of a note can ride in it;
 *  - pairs: only when BOTH sides are in an allowed field AND both values belong to a learned row that is being sent, so a pair can never smuggle
 *    a typed word in; the 3,000 most used.
 * A row that would break a limit of the shared file format (too long, malformed) is left out on its own instead of failing the whole file.
 */

/** How long the row of a deleted own template is kept (and sent) so every device hears about the deletion; a device that was off for longer than this may bring the template back. */
export const TEMPLATE_TOMBSTONE_MS = 180 * 24 * 60 * 60 * 1000;

/** The pairs sent at most (the most used first). */
export const LIBRARY_PAIRS_SENT_MAX = 3000;

export interface LibraryRows {
  templates: readonly CustomTemplate[];
  learned: readonly LearnedItem[];
  pairs: readonly PairItem[];
  corrections: readonly PhotoCorrection[];
  /** The dentist's own tooth-chart options, or nothing when they never saved any. */
  toothOptions?: MyToothOptions | null;
  /** How the dentist works (key-finding choices, one-step-or-each choices, option counts, weeks): the device's own, or a file's section. Only ids, words and numbers are kept (see `habits.ts`). */
  habits?: Habits | LibraryHabits | null;
}

/** The fields of a template the shared format knows. Anything else on a row (a section a newer app version added) stays on the device. */
const TEMPLATE_KEYS = [
  'id',
  'name',
  'nameAr',
  'icon',
  'desc',
  'descAr',
  'titles',
  'problem',
  'steps',
  'plan',
  'findings',
  'cc',
  'caseTypes',
  'photoCats',
  'shots',
  'widgets',
  'clinical',
  'builtIn',
  'baseId',
  'updatedAt',
  'baseVersion',
  'baseSnapshot',
  'nextSlot',
  'clinicalAt',
  'hidden',
  'deletedAt',
] as const;

/** Only the known fields, as plain JSON (an `undefined` is dropped). */
function templateForSend(t: CustomTemplate): unknown {
  const src = t as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of TEMPLATE_KEYS) if (src[k] !== undefined) out[k] = src[k];
  return JSON.parse(JSON.stringify(out)) as unknown;
}

/** `field=value` → the id of the learned row it names (`field::value`). */
const learnedIdOfSide = (side: string): string => {
  const cut = side.indexOf('=');
  return `${side.slice(0, cut)}::${side.slice(cut + 1)}`;
};

const byId = <T extends { id: string }>(a: T, b: T): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

type Draft = { v: typeof LIBRARY_VERSION; templates: unknown[]; learned: unknown[]; pairs: unknown[]; corrections: unknown[]; toothOptions?: unknown; habits?: unknown };
const LISTS = ['templates', 'learned', 'pairs', 'corrections'] as const;

/** Remove, one round at a time, the rows the shared format refuses. Gives up (null) when something other than a single row is wrong. */
function validated(draft: Draft): Library | null {
  let dropped = 0;
  for (let round = 0; round < 4; round++) {
    const parsed = librarySchema.safeParse(draft);
    if (parsed.success) {
      if (dropped > 0) console.warn(`The library: ${dropped} row(s) were left out because they do not fit the shared format`);
      return parsed.data;
    }
    const bad = new Map<(typeof LISTS)[number], Set<number>>();
    for (const issue of parsed.error.issues) {
      const [list, index] = issue.path;
      if (typeof list === 'string' && (LISTS as readonly string[]).includes(list) && typeof index === 'number') {
        const key = list as (typeof LISTS)[number];
        if (!bad.has(key)) bad.set(key, new Set());
        bad.get(key)!.add(index);
      }
    }
    if (bad.size === 0) {
      // A tooth-options section that does not fit is left out on its own (the rest of the library is still sent).
      if (draft.toothOptions !== undefined && parsed.error.issues.some((i) => i.path[0] === 'toothOptions')) {
        dropped += 1;
        delete draft.toothOptions;
        continue;
      }
      if (draft.habits !== undefined && parsed.error.issues.some((i) => i.path[0] === 'habits')) {
        dropped += 1;
        delete draft.habits;
        continue;
      }
      break;
    }
    for (const [list, indexes] of bad) {
      dropped += indexes.size;
      draft[list] = draft[list].filter((_, i) => !indexes.has(i));
    }
  }
  console.warn('The library could not be prepared for sending (it does not fit the shared format)');
  return null;
}

const jsonBytes = (x: unknown): number => new TextEncoder().encode(JSON.stringify(x)).length;

/**
 * The file to send for these rows, in a fixed order (so two devices with the same rows build the very same file and the same fingerprint),
 * or null when it cannot be made to fit (nothing is sent then). Never throws.
 */
export function buildLibraryPayload(rows: LibraryRows, now: number = Date.now()): Library | null {
  try {
    const templates = new Map<string, unknown>();
    for (const t of rows.templates) {
      if (!t || typeof t.id !== 'string') continue;
      // The row of an own template deleted long ago has told every device by now.
      if (typeof t.deletedAt === 'number' && now - t.deletedAt > TEMPLATE_TOMBSTONE_MS) continue;
      templates.set(t.id, templateForSend(t));
    }
    const templateList = [...templates.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, v]) => v).slice(0, LIBRARY_MAX_TEMPLATES);

    // Only words the dentist did not type, in clinical fields. The most used survive the cap.
    const learnedAll = rows.learned.filter((i) => i && i.custom === false && typeof i.value === 'string' && i.value !== '' && isLearnedFieldAllowed(i.field));
    const learnedKept = [...learnedAll]
      .sort((a, b) => b.count - a.count || b.lastUsed - a.lastUsed || (a.id < b.id ? -1 : 1))
      .slice(0, LIBRARY_MAX_LEARNED)
      .sort(byId);
    const sentLearned = new Set(learnedKept.map((i) => i.id));
    const learnedList = learnedKept.map((i) => ({ id: i.id, field: i.field, value: i.value, count: i.count, lastUsed: i.lastUsed, custom: false, pinned: !!i.pinned, hidden: !!i.hidden }));

    const pairList = rows.pairs
      .filter((p) => p && isPairSideAllowed(p.a) && isPairSideAllowed(p.b) && sentLearned.has(learnedIdOfSide(p.a)) && sentLearned.has(learnedIdOfSide(p.b)))
      .sort((a, b) => b.count - a.count || (a.id < b.id ? -1 : 1))
      .slice(0, LIBRARY_PAIRS_SENT_MAX)
      .sort(byId)
      .map((p) => ({ id: p.id, a: p.a, b: p.b, count: p.count }));

    // The file-name hint and the row number never go; the same correction twice is one.
    const seen = new Set<string>();
    const corrections = rows.corrections
      .map((c) => ({ specialty: c.specialty, features: c.features ?? [], nameHint: '' as const, from: c.from, to: c.to, at: c.at, ...(c.kind ? { kind: c.kind } : {}), ...(c.embed ? { embed: c.embed } : {}) }))
      .filter((c) => {
        const key = correctionKey(c);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .sort((a, b) => b.at - a.at || (correctionKey(a) < correctionKey(b) ? -1 : 1))
      .slice(0, Math.min(LIBRARY_MAX_CORRECTIONS, LIBRARY_SEND_MAX_CORRECTIONS))
      .sort((a, b) => (correctionKey(a) < correctionKey(b) ? -1 : correctionKey(a) > correctionKey(b) ? 1 : 0));

    // The dentist's own tooth-chart options go as saved (a copy emptied by a reset still goes: it is how the other devices learn of the reset).
    const tooth = rows.toothOptions && rows.toothOptions.updatedAt > 0 && myToothOptionsFits(rows.toothOptions) ? JSON.parse(JSON.stringify(rows.toothOptions)) : undefined;
    const habits = rows.habits ? habitsForSend(rows.habits) : undefined;
    const draft: Draft = { v: LIBRARY_VERSION, templates: templateList, learned: learnedList, pairs: pairList, corrections, ...(tooth ? { toothOptions: tooth } : {}), ...(habits ? { habits } : {}) };
    let lib = validated(draft);
    // Too big as a whole: the pairs (a ranking hint) go first, halved until it fits.
    while (lib && jsonBytes(lib) > LIBRARY_MAX_BYTES && lib.pairs.length > 0) {
      lib = validated({ ...draft, pairs: lib.pairs.slice(0, Math.floor(lib.pairs.length / 2)) });
      if (lib) draft.pairs = lib.pairs;
    }
    if (!lib || jsonBytes(lib) > LIBRARY_MAX_BYTES) {
      console.warn('The library is too large to send');
      return null;
    }
    return lib;
  } catch {
    console.warn('The library could not be prepared for sending');
    return null;
  }
}

/** Nothing in it at all. */
export const isEmptyLibrary = (lib: Library): boolean => lib.templates.length === 0 && lib.learned.length === 0 && lib.pairs.length === 0 && lib.corrections.length === 0 && !lib.toothOptions && !lib.habits;

/** JSON with the keys in order, so the same content always gives the same text. */
export function stableJson(x: unknown): string {
  return JSON.stringify(x, (_k, v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v));
}

/** A cheap, non-secure text fingerprint, for the (rare) browser without WebCrypto. */
function cheapHash(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `h:${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}:${text.length}`;
}

/**
 * The "news" of a file: only what another device would take in as NEW (see `mergeLibraryData`), in a fixed form. The usage numbers are left out
 * on purpose (a count, a last-used time, every pair): they change with each chip used and no other device reacts to them.
 *  - templates and the tooth options: in full (a newer copy wins on the other devices);
 *  - the habits' key-finding and step-way choices and the weeks: in full (the newer choice wins, the weeks are united); the option counts are left out;
 *  - a learned value: its id only (a value that exists on the other device is left as it is, so only a missing one is news);
 *  - a correction: its identity only (`correctionKey`: a correction is added when it is new);
 *  - pairs: not at all.
 */
export function newsText(lib: Library): string {
  const news = {
    kind: 'news',
    v: lib.v,
    templates: [...lib.templates].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    toothOptions: lib.toothOptions ?? null,
    // The choices the dentist made (a star, one step or each) and the weeks are news; the option counts are usage numbers and travel lazily.
    habits: lib.habits ? { keyTaught: lib.habits.keyTaught ?? {}, wayTaught: lib.habits.wayTaught ?? {}, weeks: lib.habits.weeks ?? [] } : null,
    learned: lib.learned.map((l) => l.id).sort(),
    corrections: lib.corrections.map((c) => correctionKey(c)).sort(),
  };
  return stableJson(news);
}

/** The fingerprint of the news of a file (see `newsText`). Only ever compared for equality, and never with `hashLibrary`'s. */
export async function hashLibraryNews(lib: Library): Promise<string> {
  return digest(newsText(lib));
}

/** The fingerprint of a library file (sha-256 of its stable JSON; a cheap one where WebCrypto is missing). Only ever compared for equality. */
export async function hashLibrary(lib: Library): Promise<string> {
  return digest(stableJson(lib));
}

async function digest(text: string): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
      return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
    }
  } catch {
    /* fall through */
  }
  return cheapHash(text);
}
