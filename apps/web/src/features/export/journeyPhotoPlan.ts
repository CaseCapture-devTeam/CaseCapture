/**
 * The "Treatment photos by step" slides, worked out before anything is drawn: which pictures go on which slide, in which row, with which
 * caption. Pure (no drawing, no fonts): the slide plan needs the PAGE COUNT of the entry, the PowerPoint/PDF builder needs the rows, and both
 * must agree, so both ask here.
 *
 * Rules: pictures come grouped by stage, then by step, as the journey lists them. A step's before and after photos are shown as a PAIR, side by
 * side in one row, and a pair is never split across rows or slides. A slide holds at most six pictures (two rows of up to three). When the
 * pictures need several slides, they are shared out evenly ("(1/2)"), the same way the journey slide shares its stages.
 */
import type { StepPhotoRole } from '@/features/cases/journey';
import type { DeckContext, DeckPhoto, PhaseView } from './context';
import { CHIP_DASH } from './journeyPlan';
import { formatShortDate, type DeckLabels } from './labels';

/** At most this many pictures share a slide, laid out in rows of at most `JP_COLS`, at most `JP_MAX_ROWS` rows. */
export const JP_MAX_PICS = 6;
export const JP_COLS = 3;
export const JP_MAX_ROWS = 2;

/** The area the pictures use (inches): below the title bar, above the footer, with the room between pictures and under each for its caption. */
export const JP_BOX = { x: 0.4, y: 1.2, w: 12.53, bottom: 6.78, gap: 0.2, capH: 0.52, capFs: 11, rowMax: 4.7 } as const;

/** A wide estimate of a letter's width in em (as `journeyPlan.ts` does), so a caption is never judged shorter than it prints. */
const EM = 0.56;
/** Caption lines under a picture. */
const CAP_LINES = 2;

export interface JourneyPhotoCell {
  photo: DeckPhoto;
  role: StepPhotoRole;
  /** "Before · Bonding – 12 Oct", or just "After" for the second picture of a pair. */
  caption: string;
  /** The stage and the step it belongs to. */
  stage: string;
  step: string;
  /** `first` / `second`: the two pictures of a before / after pair (always in the same row). */
  pair?: 'first' | 'second';
}

export interface JourneyPhotoRow {
  cells: JourneyPhotoCell[];
}

export interface JourneyPhotoPage {
  /** 1-based. */
  index: number;
  count: number;
  rows: JourneyPhotoRow[];
  /** Height of a row in inches (picture and caption). */
  rowH: number;
  /** The stage names of the page for the title bar's right-hand side ("Initial", or "Initial – Finishing"). */
  stages: string;
  pictures: number;
}

/** A thing that stays together: a lone picture, or a before / after pair. */
export type Unit = JourneyPhotoCell[];

const roleWord = (L: Pick<DeckLabels, 'before' | 'during' | 'after'>, r: StepPhotoRole) => (r === 'before' ? L.before : r === 'after' ? L.after : L.during);

const clip = (text: string, maxChars: number) => {
  const chars = [...text];
  return chars.length <= maxChars ? text : chars.slice(0, Math.max(1, maxChars - 1)).join('').trimEnd() + '…';
};

/** How many characters of a caption fit under a picture `w` inches wide (a wide estimate, two lines). */
const captionChars = (w: number) => Math.max(8, Math.floor((CAP_LINES * w * 72) / (JP_BOX.capFs * EM)) - 1);

/** The stages that have at least one step with a picture in the file, with the pictures present (the context holds only photos that exist). */
export function journeyPhotoStages(ctx: Pick<DeckContext, 'phases' | 'photos' | 'look'>): { stage: PhaseView; steps: PhaseView['steps'] }[] {
  const have = new Set(ctx.photos.map((p) => p.id));
  const patient = !!ctx.look?.patient;
  return ctx.phases
    .map((stage) => ({ stage, steps: stage.steps.filter((s) => s.photos.some((x) => have.has(x.id)) && !(patient && s.status === 'skipped')) }))
    .filter((g) => g.steps.length > 0);
}

/** Does any step of the case carry a picture that is in the file? Decides whether the slide is in the plan. */
export const hasJourneyPhotos = (ctx: Pick<DeckContext, 'phases' | 'photos' | 'look'>): boolean => journeyPhotoStages(ctx).length > 0;

/** The photos of one stage's steps, as units, in print order. Used by the slides and by the web page. */
export interface StepPhotoGroup {
  stageId: string;
  stage: string;
  steps: { step: string; units: Unit[] }[];
}

/**
 * Every step with a picture in the file, by stage, as units: a step's before / after photos pair up (the first before with the first after, and
 * so on), then the photos left over (before, during, after). `pairsOnly` keeps just the pairs (the shared "highlights" page).
 */
export function stepPhotoGroups(ctx: DeckContext, pairsOnly = false): StepPhotoGroup[] {
  const byId = new Map(ctx.photos.map((p) => [p.id, p]));
  const lang = ctx.c.output.lang === 'ar' ? 'ar' : 'en';
  return journeyPhotoStages(ctx)
    .map(({ stage, steps }) => ({
      stageId: stage.id,
      stage: stage.label,
      steps: steps
        .map((step) => {
          const date = step.status === 'done' && step.doneAt !== null ? formatShortDate(step.doneAt, lang) : '';
          const label = date ? step.text + CHIP_DASH + date : step.text;
          const mk = (id: string, role: StepPhotoRole, pair?: 'first' | 'second'): JourneyPhotoCell => ({
            photo: byId.get(id)!,
            role,
            caption: pair === 'second' ? roleWord(ctx.L, role) : `${roleWord(ctx.L, role)} · ${label}`,
            stage: stage.label,
            step: step.text,
            ...(pair ? { pair } : {}),
          });
          const of = (role: StepPhotoRole) => step.photos.filter((x) => x.role === role && byId.has(x.id));
          const [before, during, after] = [of('before'), of('during'), of('after')];
          const pairs = Math.min(before.length, after.length);
          const units: Unit[] = [];
          for (let i = 0; i < pairs; i++) units.push([mk(before[i]!.id, 'before', 'first'), mk(after[i]!.id, 'after', 'second')]);
          if (!pairsOnly) {
            for (const x of before.slice(pairs)) units.push([mk(x.id, 'before')]);
            for (const x of during) units.push([mk(x.id, 'during')]);
            for (const x of after.slice(pairs)) units.push([mk(x.id, 'after')]);
          }
          return { step: step.text, units };
        })
        .filter((g) => g.units.length > 0),
    }))
    .filter((g) => g.steps.length > 0);
}

/** The units of the whole case, in print order. */
const unitsOf = (ctx: DeckContext): Unit[] => stepPhotoGroups(ctx).flatMap((g) => g.steps.flatMap((x) => x.units));

/** The ids of the pictures that are part of a before / after pair of a step (what the shared highlights page shows). */
export const stepPairPhotoIds = (ctx: DeckContext): string[] => stepPhotoGroups(ctx, true).flatMap((g) => g.steps.flatMap((x) => x.units.flat().map((c) => c.photo.id)));

/** Fill pages greedily: a unit goes in the current row if it fits, else a new row, else a new page. Never more than `cap` pictures a page. */
function pack(units: Unit[], cap: number): Unit[][][] {
  const pages: Unit[][][] = [];
  let page: Unit[][] = [];
  let pics = 0;
  const closePage = () => {
    if (page.length) pages.push(page);
    page = [];
    pics = 0;
  };
  for (const u of units) {
    const row = page[page.length - 1];
    if (row && row.reduce((n, x) => n + x.length, 0) + u.length <= JP_COLS && pics + u.length <= cap) {
      row.push(u);
      pics += u.length;
      continue;
    }
    // A new row; when the page has no room for it (too many rows, or too many pictures), a new page.
    if (page.length >= JP_MAX_ROWS || pics + u.length > cap) closePage();
    page.push([u]);
    pics += u.length;
  }
  closePage();
  return pages;
}

const stagesLabel = (cells: JourneyPhotoCell[]): string => {
  const names = [...new Set(cells.map((c) => c.stage))];
  const text = names.length <= 1 ? names[0] ?? '' : `${names[0]}${CHIP_DASH}${names[names.length - 1]}`;
  return clip(text, 30);
};

/**
 * The slides of the step photos. No picture on any step = no page. The pictures are packed into as few slides as the six-a-slide rule allows,
 * then spread evenly over those slides (13 pictures: 5 + 5 + 3), so the last slide is never nearly empty.
 */
export function planJourneyPhotos(ctx: DeckContext): JourneyPhotoPage[] {
  const units = unitsOf(ctx);
  if (!units.length) return [];
  const total = units.reduce((n, u) => n + u.length, 0);
  const count = pack(units, JP_MAX_PICS).length;
  let packed = pack(units, JP_MAX_PICS);
  for (let cap = Math.ceil(total / count); cap < JP_MAX_PICS; cap++) {
    const tried = pack(units, cap);
    if (tried.length === count) {
      packed = tried;
      break;
    }
  }
  const cellW = (JP_BOX.w - JP_BOX.gap * (JP_COLS - 1)) / JP_COLS;
  const chars = captionChars(cellW);
  return packed.map((rows, i) => {
    const out: JourneyPhotoRow[] = rows.map((r) => ({ cells: r.flat().map((c) => ({ ...c, caption: clip(c.caption, chars) })) }));
    const avail = JP_BOX.bottom - JP_BOX.y;
    const rowH = Math.min(JP_BOX.rowMax, (avail - JP_BOX.gap * (out.length - 1)) / out.length);
    const cells = out.flatMap((r) => r.cells);
    return { index: i + 1, count, rows: out, rowH, stages: stagesLabel(cells), pictures: cells.length };
  });
}

/** How many slides the entry makes. */
export const journeyPhotoPageCount = (ctx: DeckContext): number => planJourneyPhotos(ctx).length;

/* ------------------------------------------------------------------ the gallery of step photos no step claimed */

/**
 * The "Treatment photos" gallery: the photos of the step category that no step holds, ALL of them, shared evenly over slides of at most six
 * ("(1/2)"). Nothing is dropped. An empty bucket = no slide.
 */
export function planStepGallery(photos: readonly DeckPhoto[]): DeckPhoto[][] {
  if (!photos.length) return [];
  const count = Math.ceil(photos.length / JP_MAX_PICS);
  const base = Math.floor(photos.length / count);
  const extra = photos.length % count;
  let at = 0;
  return Array.from({ length: count }, (_, i) => {
    const take = base + (i < extra ? 1 : 0);
    const page = photos.slice(at, at + take);
    at += take;
    return page;
  });
}
