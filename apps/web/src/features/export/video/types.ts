import type { CaseVideoFormat } from '@casecapture/shared';

/**
 * THE ALLOW-LIST OF THE CASE VIDEO. Everything the film may say or show is named here, one field at a time, and is built from the case in `input.ts` and nowhere else
 * (the way the share link and the public portfolio do it): a field added to `CaseRecord` tomorrow can never reach a frame by accident. The patient's name, age, date of
 * birth, file number, phone and notes are not in this type at all. Pictures are only ever NAMED here (the id of one of the case's photos); their pixels are read on
 * the device when the film is drawn.
 */
export interface StoryInput {
  lang: 'en' | 'ar';
  clinic: {
    name: string;
    doctor: string;
    /** The specialty's name in the film's language ("Cosmetic dentistry"). */
    speciality: string;
    /** The clinic's own WhatsApp number (the clinic's, never the patient's), digits and a leading +, or ''. */
    whatsapp: string;
    /** The clinic has a logo (its pixels are passed to the engine on their own). */
    hasLogo: boolean;
    /** Two colours of the clinic's brand (hex `#rrggbb`), or null: the app's own blue. */
    colors: { accent: string; deep: string } | null;
  };
  /** The dentist's own name for this kind of case ("Smile makeover"), or ''. Never contains the patient. */
  caseType: string;
  /** The problem in plain words (the patient wording tables), or ''. */
  problem: string;
  /** Up to 3 key findings in plain words. */
  findings: string[];
  /** Up to 3 stages of the plan in plain words, each with its first step as a short second line ('' when none). */
  plan: { title: string; sub: string }[];
  /** Up to 3 done steps with their day and month (never a year), and the id of one of the step's own photos (taken during the step), or null. */
  steps: { date: string; name: string; photoId: string | null }[];
  /** Ids of the before photos (1 or 2) and the after photos (1 or 2), in the order to show them. */
  before: string[];
  after: string[];
  /** "29 Aug to 8 Oct" from the first and last done step, or ''. Day and month only. */
  range: string;
  /** "Made with CaseCapture", or null when the plan switched it off. */
  madeWith: string | null;
  /** The made-up SAMPLE case: every scene carries the SAMPLE mark. */
  sample: boolean;
  /** The words of the sample mark in the film's language (only used when `sample`). */
  sampleMark: string;
}

export type SceneKind = 'intro' | 'problem' | 'findings' | 'plan' | 'steps' | 'after' | 'wipe' | 'card';

export interface SceneTimes {
  /** Seconds. A scene is drawn from `start` to `end + FADE` (the next one fades in over it). */
  start: number;
  end: number;
}

export type Scene =
  | ({ kind: 'intro'; clinicName: string; doctor: string; pill: string } & SceneTimes)
  | ({ kind: 'problem'; title: string; body: string; photos: string[]; badge: string } & SceneTimes)
  | ({ kind: 'findings'; title: string; items: string[] } & SceneTimes)
  | ({ kind: 'plan'; title: string; items: { n: string; title: string; sub: string }[] } & SceneTimes)
  | ({ kind: 'steps'; title: string; done: string; items: { date: string; name: string; photoId: string | null }[] } & SceneTimes)
  | ({ kind: 'after'; title: string; photos: string[]; badge: string } & SceneTimes)
  | ({ kind: 'wipe'; title: string; before: string; after: string; beforeLabel: string; afterLabel: string; caption: string; sub: string } & SceneTimes)
  | ({ kind: 'card'; clinicName: string; doctor: string; speciality: string; whatsapp: string; cta: string; madeWith: string | null } & SceneTimes);

/** Everything the drawing needs, decided without a browser. */
export interface Storyboard {
  lang: 'en' | 'ar';
  rtl: boolean;
  format: CaseVideoFormat;
  width: number;
  height: number;
  /** Seconds, 15 to 30. */
  duration: number;
  scenes: Scene[];
  /** Ids of the case photos the film draws. */
  photoIds: string[];
  hasLogo: boolean;
  colors: { accent: string; deep: string };
  sample: boolean;
  sampleMark: string;
}

/** A case that cannot make a video says what is missing. */
export type VideoMissing = 'before' | 'after' | 'both';
