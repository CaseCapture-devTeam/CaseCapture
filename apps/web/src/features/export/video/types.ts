import type { CaseVideoFormat } from '@casecapture/shared';
import type { VideoStyleId } from './style';
import type { OccPrim } from '@/features/specialties/widgets/teeth/occlusalArt';

/**
 * THE ALLOW-LIST OF THE CASE VIDEO. Everything the film may say or show is named here, one field at a time, and is built from the case in `input.ts` and nowhere else
 * (the way the share link and the public portfolio do it): a field added to `CaseRecord` tomorrow can never reach a frame by accident. The patient's name, age, date of
 * birth, file number, phone and notes are not in this type at all. Pictures are only ever NAMED here (the id of one of the case's photos, with its size); their pixels are
 * read on the device when the film is drawn. Type-only: this file carries no code, so the export page can import it.
 */

/** The shapes a film can have: tall 9:16 (stories, reels), square 1:1, wide 16:9. The card offers the first two. */
export type VideoFormat = CaseVideoFormat | 'wide';
/** "short" is about 30 seconds of the best moments; "full" tells the whole case in up to 90; "story" tells it tooth by tooth with every picture, in up to about 3 minutes. */
export type VideoLength = 'short' | 'full' | 'story';
export type MusicMood = 'calm' | 'uplifting' | 'cinematic' | 'energetic' | 'none';

/** What a picture is, for the film: a face photo, a photo inside the mouth, an X-ray, or a photo that belongs to a step or to a finding. */
export type PicKind = 'face' | 'intra' | 'xray' | 'other';

/** A picture the film may show. `w` and `h` are the picture's own size in pixels (0 when not known). */
export interface StoryPic {
  kind: PicKind;
  w: number;
  h: number;
}

export interface StoryStep {
  /** The step in plain words (the patient wording tables), or the dentist's own words (`typed`). */
  name: string;
  typed: boolean;
  /** "29 Aug": day and month, never a year; '' when the step has no date. */
  date: string;
  /** The ids of the step's own photos, the ones taken DURING it first. */
  photoIds: string[];
  /** The id of the tooth chapter (`StoryTooth.id`) that tells this step, or absent when the step is about no tooth. The "whole story" film tells the step there. */
  unit?: string;
}

/** A stage of the treatment with the steps that are done in it. */
export interface StoryChapter {
  id: string;
  title: string;
  typed: boolean;
  steps: StoryStep[];
}

export interface StoryFinding {
  text: string;
  typed: boolean;
  /** Photos linked to this finding (ids). */
  photoIds: string[];
}

/** Why a picture is in a tooth's story: found when the case was examined (it counts as "before"), then taken before, during or after a step. */
export type ToothPhotoRole = 'before' | 'during' | 'after';

/** What is wrong with a tooth, in plain words, with the colour the chart glows in (`#rrggbb`, the print colour of the finding's mark). */
export interface StoryToothProblem {
  id: string;
  /** A short name ("Caries, deep"). */
  tag: string;
  /** The friendly sentence ("Decay in the tooth, deep"). */
  text: string;
  color: string;
}

/** A picture of one tooth's story with what it is and when. */
export interface StoryToothPhoto {
  id: string;
  role: ToothPhotoRole;
  /** The step it belongs to, or the finding it shows, in plain words. */
  caption: string;
  /** "29 Aug" (with the year when the story spans years), or ''. */
  date: string;
}

/** ONE CHAPTER of the "whole story": a tooth, or the teeth the dentist treated together as a group. */
export interface StoryTooth {
  id: string;
  /** FDI numbers, in chart order. */
  fdis: string[];
  /** "Tooth 16", "Teeth 14 to 16", "Upper arch". */
  label: string;
  problems: StoryToothProblem[];
  /** What is done to it ("Crown · zirconia"), or ''. */
  treatment: string;
  /** Why (the dentist's own reasons, at most two, each clipped), already checked by the identity guard. */
  reasons: string[];
  /** All its pictures: before, then during, then after (each in date order), each once in the whole film. */
  photos: StoryToothPhoto[];
  /** Nothing is planned or done for it: it was only watched (a chapter exists because it has pictures). */
  watched: boolean;
}

/** The mouth chart the tooth chapters draw: which teeth it has and the marks (the findings) on each, as drawing data. */
export interface StoryChart {
  system: 'FDI' | 'Universal' | 'Palmer';
  dentition: 'permanent' | 'primary' | 'mixed';
  /** The marks of the findings on every tooth that has any, in the tooth's own frame (`occlusalArt`), in print colours. */
  marks: Record<string, OccPrim[]>;
}

export interface StoryInput {
  lang: 'en' | 'ar';
  /** The specialty's id, which picks the story template (`templates.ts`). A custom template falls back to the general one. */
  specialtyId: string;
  clinic: {
    name: string;
    doctor: string;
    /** The specialty's name in the film's language ("Cosmetic dentistry"). */
    speciality: string;
    /** The clinic's own WhatsApp number (the clinic's, never the patient's), digits and a leading +, or ''. */
    whatsapp: string;
    /** The clinic has a logo (its pixels are passed to the engine on their own). */
    hasLogo: boolean;
    /** Two colours of the clinic's brand (hex `#rrggbb`), or null: the look's own colours. */
    colors: { accent: string; deep: string } | null;
  };
  /** The dentist's own name for this kind of case ("Smile makeover"), or ''. Never contains the patient. */
  caseType: string;
  /** The problem in plain words (the patient wording tables), or ''. */
  problem: string;
  /** The key findings in plain words, with the photos linked to each. */
  findings: StoryFinding[];
  /** The plan, one row for every stage of it, in plain words, each with its first step as a short second line ('' when none). */
  plan: { title: string; sub: string; typed: boolean }[];
  /** The stages of the treatment that have steps done, with ALL those steps. */
  chapters: StoryChapter[];
  /** Every picture the film may show, by id. */
  pics: Record<string, StoryPic>;
  /** The general pictures (not before / after, not on a step or finding) in the order the specialty's story leads with them. */
  records: string[];
  /** The X-rays the film may show, taken before the treatment and after it. */
  xrays: { before: string[]; after: string[] };
  /** Ids of the before photos and the after photos the dentist chose (at least one each), in the order to show them. */
  before: string[];
  after: string[];
  /** "29 Aug to 8 Oct" from the first and last done step, or ''. Day and month only. */
  range: string;
  /** The tooth chapters of the "whole story" film, in chart order (empty when the case has no tooth chart). */
  teeth: StoryTooth[];
  /** The mouth chart the chapters draw, or null when the case has no tooth chart. */
  chart: StoryChart | null;
  /** The day each picture was added to the case ("29 Aug"), by photo id; a picture whose day is not known is not here. */
  photoDates: Record<string, string>;
  /** "Made with CaseCapture", or null when the plan switched it off. */
  madeWith: string | null;
  /** The made-up SAMPLE case: every scene carries the SAMPLE mark. */
  sample: boolean;
  /** The words of the sample mark in the film's language (only used when `sample`). */
  sampleMark: string;
}

/** The parts of the film, in the order the studio lists them. */
export type ChapterId = 'open' | 'problem' | 'records' | 'findings' | 'plan' | 'treatment' | 'tooth' | 'result' | 'wipe' | 'close';

export type SceneKind = 'hello' | 'intro' | 'cast' | 'problem' | 'findings' | 'gallery' | 'plan' | 'steps' | 'tooth' | 'toothPhotos' | 'after' | 'wipe' | 'card';

/** A line of words the dentist can read, edit and switch off. `id` is unique in the whole storyboard. */
export interface StoryText {
  id: string;
  text: string;
  on: boolean;
  /** The dentist typed it himself (it has no plain-words twin). */
  typed: boolean;
}

/** A picture in a scene. `id` is unique in the whole storyboard; `photoId` is the case photo. */
export interface StoryPhoto {
  id: string;
  photoId: string;
  /** Width over height. */
  aspect: number;
  on: boolean;
  /** Words under the picture ("Upper right first molar"), or ''. */
  caption: string;
  /** A picture of a tooth's story: before, during or after (drawn as a badge), and the day it belongs to. */
  role?: ToothPhotoRole;
  date?: string;
}

/** A row of a list: a finding, a plan stage, or a done step. Its words can be edited, the row and each of its pictures can be switched off. */
export interface StoryItem {
  id: string;
  on: boolean;
  text: string;
  /** A second line (the first step of a plan stage), or ''. */
  sub: string;
  /** The date of a done step ("29 Aug"), or ''. */
  date: string;
  typed: boolean;
  photos: StoryPhoto[];
}

export interface SceneBase {
  id: string;
  chapter: ChapterId;
  /** A scene that is off is not in the film. */
  on: boolean;
  /** Seconds. Only meaningful for a scene that is on: the scene is on screen from `start` to `end`, then the next one takes over. */
  start: number;
  end: number;
}

export type Scene =
  | (SceneBase & { kind: 'hello'; title: StoryText; seconds: number; aspect: number })
  | (SceneBase & { kind: 'cast'; role: 'intro' | 'outro'; lead: StoryText; patient: StoryText; dentist: StoryText })
  | (SceneBase & { kind: 'intro'; clinicName: string; doctor: string; pill: string; cover: StoryPhoto | null })
  | (SceneBase & { kind: 'problem'; title: StoryText; body: StoryText; photos: StoryPhoto[]; badge: string })
  | (SceneBase & { kind: 'findings'; title: StoryText; items: StoryItem[] })
  | (SceneBase & { kind: 'gallery'; title: StoryText; photos: StoryPhoto[]; badge: string; note: StoryText | null })
  | (SceneBase & { kind: 'plan'; title: StoryText; items: StoryItem[] })
  | (SceneBase & { kind: 'steps'; title: StoryText; done: string; part: string; items: StoryItem[] })
  | (SceneBase & {
      kind: 'tooth';
      /** The chapter (`StoryTooth.id`) and its teeth. */
      unit: string;
      fdis: string[];
      /** "Tooth 16": the heading. */
      title: StoryText;
      /** The short name of the problem ("Caries, deep"), the end of the label on the chart. */
      tag: StoryText;
      /** The problem as a sentence. */
      problem: StoryText;
      /** What is done ("Crown · zirconia"). */
      treatment: StoryText;
      /** The reason, with its small word in front ("Why: …"); off when there is none. */
      why: StoryText;
      /** The colour the tooth glows in. */
      color: string;
      /** The tooth was only watched. */
      watched: boolean;
    })
  | (SceneBase & { kind: 'toothPhotos'; unit: string; fdis: string[]; title: StoryText; part: string; photos: StoryPhoto[]; badges: { before: string; during: string; after: string } })
  | (SceneBase & { kind: 'after'; title: StoryText; photos: StoryPhoto[]; badge: string })
  | (SceneBase & { kind: 'wipe'; title: StoryText; before: StoryPhoto; after: StoryPhoto; beforeLabel: string; afterLabel: string; caption: StoryText; sub: string })
  | (SceneBase & { kind: 'card'; clinicName: string; doctor: string; speciality: string; whatsapp: string; cta: string; madeWith: string | null });

/** Everything the drawing needs, decided without a browser. */
export interface Storyboard {
  lang: 'en' | 'ar';
  rtl: boolean;
  format: VideoFormat;
  width: number;
  height: number;
  length: VideoLength;
  style: VideoStyleId;
  /** The id of the story template that shaped the film (the specialty's, or "general"). */
  template: string;
  /** Seconds, a whole number of frames; the sum of the scenes that are on. */
  duration: number;
  /** The longest this film may be (30-ish for short, 90 for full). */
  maxDuration: number;
  /** Scene lengths are scaled by this (the look's pace times the specialty's). */
  pace: number;
  /** Every scene, also the ones switched off (their `start` and `end` mean nothing). */
  scenes: Scene[];
  /** Width over height of every picture the storyboard knows, by photo id (so a picture can be brought in by an edit). */
  aspects: Record<string, number>;
  /** Ids of the case photos the scenes that are on draw. */
  photoIds: string[];
  /** The pairs the dentist can choose the wipe from. */
  wipePool: { before: string[]; after: string[] };
  hasLogo: boolean;
  /** The clinic's two brand colours, or null: the look's own. */
  brand: { accent: string; deep: string } | null;
  sample: boolean;
  sampleMark: string;
  /** The dentist's own hello is the first scene (its length in seconds and the shape of the clip), or null. */
  hello: { seconds: number; aspect: number } | null;
  /** The animated dentist and patient open and close the film. */
  characters: boolean;
  /** The mouth chart the tooth chapters draw (the allow-listed input's), or null. */
  chart: StoryChart | null;
}

/** A case that cannot make a video says what is missing. */
export type VideoMissing = 'before' | 'after' | 'both';
