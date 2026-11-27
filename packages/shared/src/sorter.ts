import { z } from 'zod';
import { SPECIALTY_ID_RE } from './profile.js';
import { SORTER_EXTRA_VERSION, sorterBrainSchema, sorterExtraSchema, type BrainReport } from './sorterBrain.js';

/**
 * THE SHARED PHOTO SORTER. Every dentist's sorting teaches one shared sorter, and nothing about a patient ever travels for it.
 *
 * WHAT A DEVICE MAY SEND (CLAUDE.md rule 7, `docs/privacy-photo-sorter-paragraph.md`): a short numeric FINGERPRINT of a photo (64 whole numbers, made on the device by a small model and
 * a fixed projection; it cannot be turned back into a picture), the photo's KIND (face / intra / ...), the specialty id and whether the sorter was right (`auto_ok`) or the dentist changed it
 * (`corrected`). Never the photo, a file name, a case id, a patient's word, a date or any text. The route accepts nothing else: the schema is strict, so an extra field is refused, not ignored.
 *
 * WHAT A DEVICE GETS BACK: the shared model, a few prototype fingerprints per kind plus the nightly-trained brain, made by a daily job from everybody's examples. The brain also reads 21 extra numbers per photo (colour measurements, face-check numbers, frame shape, camera, gray) but never the picture itself.
 */

export const SORTER_KINDS = ['face', 'intra', 'opg', 'ceph', 'rad', 'during', 'final', 'profile'] as const;
export type SorterKind = (typeof SORTER_KINDS)[number];
export const isSorterKind = (k: unknown): k is SorterKind => typeof k === 'string' && (SORTER_KINDS as readonly string[]).includes(k);

export const SORTER_SOURCES = ['auto_ok', 'corrected'] as const;
export type SorterSource = (typeof SORTER_SOURCES)[number];

/** Version of the fingerprint (the model and the projection that make it). Fingerprints of another version are never mixed. */
export const SORTER_EMBED_VERSION = 1;
/** 64 numbers of one byte each, in base 64 text: 88 characters. */
export const SORTER_VEC_RE = /^[A-Za-z0-9+/]{86}==$/;

/** Examples in one request. */
export const SORTER_BATCH_MAX = 25;
/** Examples one account may send in a day (the rest are refused, not stored). */
export const SORTER_USER_DAILY_MAX = 200;
/** Examples one account may have stored in all (the oldest go first). */
export const SORTER_USER_STORED_MAX = 2_000;
/** Examples are kept this long (days). */
export const SORTER_RETENTION_DAYS = 365;
/** Prototypes in the shared model per kind, and the fewest examples of a kind that make a model for it. */
export const SORTER_PROTOS_PER_KIND = 8;
export const SORTER_MIN_EXAMPLES_PER_KIND = 12;
/** A device asks for the shared model at most this often (days: the brain is trained every night), and the server lets caches keep it this long (seconds). */
export const SORTER_MODEL_REFRESH_DAYS = 1;
export const SORTER_MODEL_CACHE_SECONDS = 6 * 60 * 60;

const E = { invalid: 'sorter_invalid' } as const;

export const sorterExampleSchema = z.strictObject(
  {
    kind: z.enum(SORTER_KINDS, E.invalid),
    specialty: z.string(E.invalid).regex(SPECIALTY_ID_RE, E.invalid),
    vec: z.string(E.invalid).regex(SORTER_VEC_RE, E.invalid),
    source: z.enum(SORTER_SOURCES, E.invalid),
    /** The photo's extra numbers (see sorterBrain.ts `extrasOf`: colour measurements, the face check's numbers, the frame's shape, camera, gray). Never where a face is, never the picture. */
    x: sorterExtraSchema.optional(),
  },
  E.invalid,
);
export type SorterExample = z.infer<typeof sorterExampleSchema>;

export const postSorterExamplesSchema = z.strictObject(
  {
    /** The fingerprint version the examples were made with. */
    v: z.literal(SORTER_EMBED_VERSION, E.invalid),
    /** The version of the extra numbers, when the examples carry them. */
    xv: z.literal(SORTER_EXTRA_VERSION, E.invalid).optional(),
    examples: z.array(sorterExampleSchema, E.invalid).min(1, E.invalid).max(SORTER_BATCH_MAX, E.invalid),
  },
  E.invalid,
);
export type PostSorterExamplesBody = z.infer<typeof postSorterExamplesSchema>;

export interface PostSorterExamplesAnswer {
  accepted: number;
  /** Examples refused because the account reached its daily or stored limit. */
  skipped: number;
}

/** The shared model: a few prototype fingerprints per kind. */
export const sorterModelSchema = z.strictObject(
  {
    /** Grows with every rebuild; a device keeps the newest it has seen. */
    version: z.number(E.invalid).int().min(0),
    /** The fingerprint version the prototypes were made with. */
    ev: z.literal(SORTER_EMBED_VERSION, E.invalid),
    builtAt: z.number(E.invalid).int().min(0),
    kinds: z.partialRecord(
      z.enum(SORTER_KINDS, E.invalid),
      z.strictObject({ protos: z.array(z.string().regex(SORTER_VEC_RE, E.invalid)).min(1).max(SORTER_PROTOS_PER_KIND), n: z.number().int().min(0) }, E.invalid),
    ),
    /** The trained brain (see sorterBrain.ts), once there is one; a device uses only its kinds that passed the trust gate. */
    brain: sorterBrainSchema.optional(),
  },
  E.invalid,
);
export type SorterModel = z.infer<typeof sorterModelSchema>;

/** What the Owner Console's small "Photo sorter" card shows (Usage tab, owner only): how much the shared sorter has learned and how well it does. */
export interface SorterOverview {
  /** Examples stored now, by kind. */
  examples: Record<string, number>;
  total: number;
  /** Dentists who sent at least one example. */
  dentists: number;
  /** Examples that came in during the last 7 days, and how many of them were corrections. */
  last7Days: { total: number; corrected: number };
  model: { version: number; builtAt: number; kindsReady: string[]; prototypes: number };
  /** How the model does on examples it was not built from (null until it was built once). */
  accuracy: { heldOut: number; answered: number; correct: number } | null;
  /** The trained brain's last test (null until it was trained once): per kind, how many dentists taught it, how right it is on dentists it never learned from, and whether it is on. */
  brain: BrainReport | null;
  /** Examples that carry the extra numbers (only these teach the brain). */
  withExtras: number;
}

