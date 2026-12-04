/**
 * The treatment-journey slide, worked out before anything is drawn: which stages go on which slide, how big the text is and which steps are
 * cut. Pure (no drawing, no fonts): the slide plan needs the PAGE COUNT of the entry, the PowerPoint/PDF builder needs the rows, and both must
 * agree, so both ask here.
 *
 * Fitting: PowerPoint does not shrink text by itself and the PDF prints exactly what it is given, so a row's text is measured here with a
 * deliberately wide estimate of a letter (more than Calibri or Helvetica really take) and the size is lowered until it fits; only when even
 * the smallest size does not fit are the last steps cut and replaced by "+N more".
 */
import { wrapRuns } from './layout/wrap';
import type { DeckContext, PhaseView } from './context';
import { fillLabel, formatShortDate, type DeckLabels } from './labels';

/** At most this many stages share a slide; more are spread evenly over further slides ("(1/2)"). */
export const JOURNEY_MAX_ROWS = 6;

/** The area of the slide the rows use (inches): below the title bar, above the footer. */
export const JOURNEY_TOP = 1.3;
export const JOURNEY_BOTTOM = 6.7;
/** The widest a row ever gets (a journey of one or two stages should not stretch over the slide). */
const ROW_MAX_H = 1.5;

/** Text sizes (points). The smallest is the smallest the deck already prints in a table (the cover's mini steps table, 6.5 pt, is only for its squeeze). */
export const JOURNEY_FS = { max: 12, min: 8, patientMax: 14, patientMin: 9, status: 10.5, titleMax: 15, titleMin: 11 } as const;

/** Columns of a row, in inches, in left-to-right terms (a right-to-left deck mirrors them): the mark's centre, the title block, the steps. */
export const JOURNEY_COLS = { markCx: 0.82, titleX: 1.35, titleW: 3.2, stepsX: 4.75, stepsW: 8.1 } as const;

/** A wide estimate of a letter's width in em, so a line is never judged shorter than it prints (Helvetica in the PDF is wider than Calibri). */
const EM = 0.56;
const EM_BOLD = 0.6;
/** PowerPoint's single line is about 1.2 em tall, and so is the PDF printer's. */
export const LEADING = 1.2;

export const textW = (text: string, fs: number, bold = false) => ([...text].length * fs * (bold ? EM_BOLD : EM)) / 72;
export const clipTo = (text: string, fs: number, w: number, lines: number, bold = false) => {
  const max = Math.max(4, Math.floor((lines * w * 72) / (fs * (bold ? EM_BOLD : EM))) - 1);
  const chars = [...text];
  return chars.length <= max ? text : chars.slice(0, max - 1).join('').trimEnd() + '…';
};

export type MarkKind = 'done' | 'now' | 'next' | 'skipped';

export interface JourneyChip {
  text: string;
  /** What is said in words about the step: its date (done), "Done" (done without a date), "Skipped", or nothing (still to do). */
  suffix: string;
  status: 'planned' | 'done' | 'skipped';
  hl: boolean;
}

export interface JourneyRow {
  stage: PhaseView;
  mark: MarkKind;
  /** The word beside the mark: Done, Now, Next, or Skipped for a stage that was skipped as a whole. */
  word: string;
  /** "3/5" (steps settled of all steps). */
  progress: string;
  /** "with Dr. Sara", or '' when the dentist themself is responsible. */
  owner: string;
  title: string;
  /** The steps that fit, in order, and how many were cut (the "+N more" word is `more`). */
  chips: JourneyChip[];
  more: string;
  fs: number;
  titleFs: number;
}

export interface JourneyPage {
  /** 1-based. */
  index: number;
  count: number;
  rowH: number;
  rows: JourneyRow[];
}

/** The stages the journey slide shows: the ones with at least one step (an empty stage has nothing to say yet). Only a started journey has any. */
function journeyStages(ctx: Pick<DeckContext, 'journey' | 'phases'>): PhaseView[] {
  if (!ctx.journey?.started) return [];
  return ctx.phases.filter((p) => p.total > 0 && Array.isArray(p.steps));
}

/** Does the case get a journey slide by default? */
export const hasJourneySlide = (ctx: Pick<DeckContext, 'journey' | 'phases'>): boolean => journeyStages(ctx).length > 0;

/**
 * The words said about one step in the exports: "Bonding – 12 Oct", "Etching – Done", "Retainer – Skipped", or just the step while it is still to do. With "Show what each step is for" on (`forText`),
 * the problem comes first after the step: "Bonding – for Upper crowding – 12 Oct".
 */
export function chipFor(step: Pick<PhaseView['steps'][number], 'key' | 'text' | 'hl' | 'status' | 'doneAt'>, L: Pick<DeckLabels, 'done' | 'skipped'>, lang: 'en' | 'ar', forText?: string): JourneyChip {
  const date = step.status === 'done' && step.doneAt !== null ? formatShortDate(step.doneAt, lang) : '';
  const status = step.status === 'done' ? date || L.done : step.status === 'skipped' ? L.skipped : '';
  const suffix = [forText, status].filter(Boolean).join(CHIP_DASH);
  return { text: step.text, suffix, status: step.status, hl: step.hl };
}

/** A step of the plain steps table with what it is for after it ("Bonding – for Upper crowding"); the phase as it is when nothing is said. */
export function withForItems(p: PhaseView): PhaseView {
  if (!p.forText) return p;
  const forText = p.forText;
  return { ...p, items: p.items.map((it, i) => (p.steps[i] && forText[p.steps[i]!.key] ? { ...it, text: it.text + CHIP_DASH + forText[p.steps[i]!.key] } : it)) };
}

/** The words after a step: an en dash, never brackets (a bracket mirrors in a right-to-left line and ends up facing outwards from mixed text). */
export const CHIP_DASH = ' – ';
export const chipText = (c: JourneyChip) => (c.suffix ? c.text + CHIP_DASH + c.suffix : c.text);
export const CHIP_SEP = '  •  ';

/** How many lines the chips take in a box `w` inches wide at `fs` points (a wide estimate, wrapped exactly like the printers wrap). */
function chipLines(chips: JourneyChip[], more: string, fs: number, w: number): number {
  const runs: { text: string }[] = [];
  chips.forEach((c, i) => {
    if (i) runs.push({ text: CHIP_SEP });
    runs.push({ text: chipText(c) });
  });
  if (more) runs.push({ text: (chips.length ? CHIP_SEP : '') + more });
  if (!runs.length) return 0;
  return wrapRuns(runs, (r) => r.text, w * 72, (_r, t) => textW(t, fs) * 72).length;
}

/** The biggest size at which `chips` fit `h` inches, cutting the last steps only when even the smallest size is too big. */
function fitChips(all: JourneyChip[], L: Pick<DeckLabels, 'more'>, w: number, h: number, fsMax: number, fsMin: number): { fs: number; chips: JourneyChip[]; more: string } {
  for (let keep = all.length; keep >= 0; keep--) {
    const chips = all.slice(0, keep);
    const more = keep < all.length ? fillLabel(L.more, { n: all.length - keep }) : '';
    for (let fs = fsMax; fs >= fsMin - 1e-9; fs -= 0.5) {
      if (chipLines(chips, more, fs, w) * fs * LEADING <= h * 72) return { fs, chips, more };
    }
  }
  return { fs: fsMin, chips: [], more: fillLabel(L.more, { n: all.length }) };
}

function markOf(p: PhaseView): MarkKind {
  if (p.state === 'done') return p.total > 0 && p.skipped === p.total ? 'skipped' : 'done';
  return p.state === 'current' ? 'now' : 'next';
}

/** What is said beside a stage's mark: the mark, its word ("Done", "Now", "Next", or "Skipped" for a stage skipped as a whole), "3/5" and "with Dr. Sara". */
function stageWords(L: DeckLabels, p: PhaseView) {
  const mark = markOf(p);
  return {
    mark,
    word: mark === 'done' ? L.done : mark === 'skipped' ? L.skipped : mark === 'now' ? L.now : L.next,
    progress: fillLabel(L.stageProgress, { done: p.done, total: p.total }),
    owner: p.owner ? fillLabel(L.withOwner, { name: p.owner }) : '',
  };
}

/** One stage of the journey for the web page: the words beside the mark and every step (the page has room, so nothing is cut). */
export interface JourneyOutline {
  /** The stage's id (`p:<slot>` / `x:<id>`), to hang the step photos of the stage on it. */
  id: string;
  title: string;
  mark: MarkKind;
  word: string;
  progress: string;
  owner: string;
  chips: JourneyChip[];
  /** Only for the one list of a never-grouped case: each chip's own stage and its place there (see `PhaseView.origin`), in the order of `chips`. */
  origin?: Array<{ stage: string; index: number }>;
}

export function journeyOutline(ctx: DeckContext): JourneyOutline[] {
  const lang = ctx.c.output.lang === 'ar' ? 'ar' : 'en';
  const patient = !!ctx.look?.patient;
  return journeyStages(ctx).map((p) => {
    const shown = p.steps.flatMap((s, i) => (patient && s.status === 'skipped' ? [] : [{ s, i }]));
    const origin = p.origin;
    return {
      id: p.id,
      title: p.label,
      ...stageWords(ctx.L, p),
      chips: shown.map(({ s }) => chipFor(s, ctx.L, lang, p.forText?.[s.key])),
      ...(origin ? { origin: shown.map(({ i }) => origin[i] ?? { stage: p.id, index: i }) } : {}),
    };
  });
}

function planRow(ctx: DeckContext, p: PhaseView, rowH: number): JourneyRow {
  const { L } = ctx;
  const lang = ctx.c.output.lang === 'ar' ? 'ar' : 'en';
  const patient = !!ctx.look?.patient;
  const { mark, word, progress, owner: ownerFull } = stageWords(L, p);
  const { titleW, stepsW } = JOURNEY_COLS;
  const inner = rowH - 0.12;

  // The title block: title (up to two lines), the status line, the owner (one line). Lower the title size, then clip, until it fits.
  const owner = ownerFull ? clipTo(ownerFull, JOURNEY_FS.status, titleW, 1) : '';
  const fixed = JOURNEY_FS.status * (1 + (owner ? 1 : 0));
  let titleFs: number = Math.round(Math.min(JOURNEY_FS.titleMax, Math.max(JOURNEY_FS.titleMin, rowH * 11)) * 2) / 2;
  let title = p.label;
  for (; titleFs > JOURNEY_FS.titleMin; titleFs -= 0.5) {
    const lines = Math.ceil(textW(title, titleFs, true) / titleW) || 1;
    if ((lines * titleFs + fixed) * LEADING <= inner * 72) break;
  }
  title = clipTo(title, titleFs, titleW, 2, true);
  if ((Math.ceil(textW(title, titleFs, true) / titleW) * titleFs + fixed) * LEADING > inner * 72) title = clipTo(title, titleFs, titleW, 1, true);

  const shown = patient ? p.steps.filter((s) => s.status !== 'skipped') : p.steps;
  const fit = fitChips(shown.map((s) => chipFor(s, L, lang, p.forText?.[s.key])), L, stepsW, inner, patient ? JOURNEY_FS.patientMax : JOURNEY_FS.max, patient ? JOURNEY_FS.patientMin : JOURNEY_FS.min);
  return { stage: p, mark, word, progress, owner, title, chips: fit.chips, more: fit.more, fs: fit.fs, titleFs };
}

/**
 * The slides of the journey: one page for up to six stages, otherwise the stages are shared out evenly over as many pages as needed
 * (7 stages: 4 + 3; 9: 5 + 4). Every page uses the row height of its fullest page, so the rows of a journey look the same on each.
 * No stage with a step = no page.
 */
export function planJourney(ctx: DeckContext): JourneyPage[] {
  const stages = journeyStages(ctx);
  if (!stages.length) return [];
  const count = Math.ceil(stages.length / JOURNEY_MAX_ROWS);
  const per = Math.ceil(stages.length / count);
  const rowH = Math.min(ROW_MAX_H, (JOURNEY_BOTTOM - JOURNEY_TOP) / per);
  const base = Math.floor(stages.length / count);
  const extra = stages.length % count; // the first pages take one more each
  let at = 0;
  return Array.from({ length: count }, (_, i) => {
    const take = base + (i < extra ? 1 : 0);
    const rows = stages.slice(at, at + take).map((p) => planRow(ctx, p, rowH));
    at += take;
    return { index: i + 1, count, rowH, rows };
  });
}

/* ------------------------------------------------------------------ the plain treatment-steps slide */

/** The treatment-steps table: its area (inches) and the two sizes it has always used. */
export const STEPS_TABLE = { y: 1.3, bottom: 7.5 - 0.72, labelW: 2.4, wide: 11.75, margin: 8, fs: 14.5, labelFs: 16 } as const;

export interface StepsPage {
  /** The phases of this page (`index` is the position among all printed phases, for the colour). */
  phases: { phase: PhaseView; index: number }[];
  fs: number;
  labelFs: number;
  /** Row heights in inches; null = every row the same (the table as it has always been drawn). */
  rowH: number[] | null;
}

/**
 * How the treatment-steps slide is drawn. A case whose rows already fit is drawn exactly as it always was (size 14.5/16, equal rows).
 * More stages or more steps than that fits are first drawn smaller (down to 9 pt) with rows as tall as their content needs, and only then
 * split over several slides, so a journey with extra stages never runs off the bottom. An empty list = no phase with a step.
 */
export function planSteps(ctx: DeckContext): StepsPage[] {
  const all = ctx.phases.filter((p) => p.items.length).map((phase, index) => ({ phase: withForItems(phase), index }));
  if (!all.length) return [];
  const T = STEPS_TABLE;
  const textWidth = T.wide - T.labelW - 0.3;
  const H = (T.bottom - T.y) * 72;
  const need = (p: PhaseView, fs: number, labelFs: number) => {
    const lines = p.items.reduce((n, it) => n + Math.max(1, Math.ceil(textW('• ' + it.text, fs) / textWidth)), 0);
    const labelLines = Math.max(1, Math.ceil(textW(p.label, labelFs, true) / (T.labelW - 0.3)));
    return Math.max(lines * fs, labelLines * labelFs) * LEADING + 2 * T.margin;
  };
  const sizes = (fs: number) => ({ fs, labelFs: fs >= T.fs ? T.labelFs : Math.min(T.labelFs, fs + 1.5) });
  const fit = (list: typeof all, floor: number): Omit<StepsPage, 'phases'> | null => {
    for (let fs: number = T.fs; fs >= floor - 1e-9; fs -= 0.5) {
      const z = sizes(fs);
      const needs = list.map(({ phase }) => need(phase, z.fs, z.labelFs));
      if (Math.max(...needs) <= H / list.length) return { ...z, rowH: null };
      const sum = needs.reduce((a, b) => a + b, 0);
      if (sum <= H) return { ...z, rowH: needs.map((n) => (n * H) / sum / 72) };
    }
    return null;
  };
  const whole = fit(all, 9);
  if (whole) return [{ phases: all, ...whole }];
  const pages: (typeof all)[] = [];
  let cur: typeof all = [];
  for (const ph of all) {
    if (cur.length && !fit([...cur, ph], 10)) {
      pages.push(cur);
      cur = [];
    }
    cur.push(ph);
  }
  pages.push(cur);
  return pages.map((phases) => {
    const f = fit(phases, 10) ?? fit(phases, 8) ?? { ...sizes(8), rowH: phases.map(() => (H / phases.length) / 72) };
    return { phases, ...f };
  });
}

/** How many slides the treatment-steps entry makes (at least one, even with nothing to show). */
export const stepsPageCount = (ctx: DeckContext): number => Math.max(1, planSteps(ctx).length);

