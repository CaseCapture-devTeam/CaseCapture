/**
 * A SAMPLE RECIPE: the compact, typed, DATA-ONLY description of one specialty's made-up sample case. Nothing here is code: `build.ts` turns a recipe into a real
 * case by calling the same functions the editor calls (the tooth chart's `applyStatus`, the diagnosis writer `syncDiagnosis`, the planning chart's commit with its steps
 * and plan lines, the journey marks), so what the recipe does not say (the problem chips and key findings a record implies, the plan lines and steps a chosen treatment
 * writes, their names in the language in use) is produced by the app itself.
 *
 * Words. A text that is one of the specialty's own PRESETS (a problem chip, a plan value, a step, a reason, a chief complaint) is written as that preset, a plain English
 * string: the preset already exists in both languages (the app translates it on screen and in the files). A text that is NOT a preset is typed: a `Bi` with both languages.
 * A `Bi` also works anywhere inside a clinical tool's values (a text field, a note): the builder picks the language of the sample.
 *
 * Recipes are lazily loaded (`recipes/index.ts`): never import one from app code.
 */
import type { DrawingKind, MouthLook, Phase } from './art/types';

/** A typed text in both languages. */
export interface Bi {
  en: string;
  ar: string;
}
/** A plain string = a preset (or a language-free value such as a number or a drug name); a `Bi` = typed text. */
export type Txt = string | Bi;

export type { DrawingKind, MouthLook, Phase };

/** One drawing the sample carries. The drawing is made from the recipe's tooth charts and `look`, so it always agrees with the records. */
export interface RecipePhoto {
  /** The photo category id of the specialty (`sp.photoCats[].id`: 'extraoral', 'intraoral', 'opg', 'ceph', 'radiograph', 'preop', 'postop', 'during', 'final', ...). */
  cat: string;
  kind: DrawingKind;
  phase: Phase;
  /** File name shown in the Photos step, English, ending in `.jpg`. */
  name: string;
  /** Picked for the cover strip (at most 5 in the recipe). */
  cover?: boolean;
  /** The tooth a periapical drawing is about (FDI). */
  tooth?: string;
  /** `before` / `after` put the photo in the case's before / after pair (the deck's before-after slide and the cover). */
  role?: 'before' | 'after';
  /** Show this photo on a diagnosis point, as the dentist would pick it from the case: the point is found by the finding's option id or the problem chip's text. */
  forFinding?: string;
}

/** A treatment decided at the teeth: the real chooser runs (plan line, step, stage, reasons). */
export interface RecipeTreatment {
  /** A plan option id of the planning chart's tree (`crown`, `crown.zirconia`, `rct`, `implant`, `filling`, `extraction`, `scaling`, `veneer`, ...). */
  item: string;
  /** FDI teeth the treatment is for, together (they become ONE step and one plan line, as when chosen together in the pop-up). Use several entries for separate steps. */
  teeth: string[];
  /** Reasons written on the plan line, presets of the plan row where one fits (a `Bi` where none does). */
  why?: Txt[];
  /**
   * One step (and one plan line) for all the teeth together, or one per tooth. Missing: what the app offers first for that kind of treatment (an extraction, a filling,
   * a root canal or a veneer is one step per tooth; a bracket, a scaling or a fluoride is one for all). Reasons in `why` go on every plan line the treatment makes.
   */
  way?: 'all' | 'each';
}

/** One step of the treatment, found by what it says, marked done `daysAgo` days before the sample was opened. */
export interface RecipeDone {
  /** A treatment option id (marks every step the chooser made for it) or the text of a step chip (a preset, or a typed pair: found in the sample's language), in any stage. */
  of: Txt;
  daysAgo: number;
  /** Only the step that holds these teeth (when a treatment has several steps). */
  teeth?: string[];
}

export interface SampleRecipe {
  /** The catalogue id of the specialty (`ortho`, `endo`, ...). */
  specialty: string;
  /** One of the specialty's case types, in English (`sp.caseTypes`). */
  caseType: string;
  patient: {
    /** Always a made-up "Sample Patient": a first name only, no surname of anyone real. */
    name: Bi;
    /** Age in years as the dentist types it. */
    age: string;
    gender: 'Male' | 'Female';
    /** The chief complaint: one of the specialty's `cc` presets, or typed. */
    cc: Txt;
  };
  /** What the mouth looks like beyond the tooth chart (alignment, shade, gum health, the skeleton...). Drives every drawing. */
  look: MouthLook;
  /** The tooth chart of findings: option id -> FDI teeth (the editor's `applyStatus`, one call per entry). Specialties without a tooth chart leave it out. */
  teeth?: {
    dentition?: 'permanent' | 'mixed' | 'primary';
    findings: Record<string, string[]>;
  };
  /** Clinical tools other than the two tooth charts: tool id -> the stored value, exactly as the tool's form would save it (see each tool's schema). */
  tools?: Record<string, unknown>;
  /** Problem chips the records do not write: the specialty's column LABEL (English, as in `sp.problem[].label`) -> chips. */
  problems?: Record<string, Txt[]>;
  /** Key findings typed by the dentist (the records already star the best few themselves). */
  keyFindings?: Array<{ text: Txt; flag?: boolean }>;
  /** The treatments decided at the teeth (needs the specialty to have the planning chart). */
  treatments?: RecipeTreatment[];
  /** Plan rows typed (a specialty with no planning chart, or rows the chart does not write): the plan row LABEL (English) -> values, each with its reasons. */
  planRows?: Record<string, Array<{ value: Txt; why?: Txt[] }>>;
  /** Treatment steps typed: the specialty's phase LABEL (English, as in `sp.steps[].label`) -> step chips (presets, or `Bi`). */
  steps?: Record<string, Txt[]>;
  /** Progress: which steps are done, and how long ago. */
  done?: RecipeDone[];
  /** Next visit, in days from the day the sample is opened. */
  nextVisitInDays?: number;
  /** Notes page lines are not used: the sample has none. */
  photos: RecipePhoto[];
}

/** Version of the recipe format, written to the case (`CaseSample.v`). */
export const RECIPE_VERSION = 1 as const;
