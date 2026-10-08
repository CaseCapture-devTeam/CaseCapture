/**
 * The "Treatment team" slide, worked out before anything is drawn (like `journeyPlan.ts`): how many dentists share a slide, how big the text is, where each
 * stage chip goes and which chips are cut. Pure (no drawing, no fonts): the slide plan needs the PAGE COUNT of the entry, the PowerPoint/PDF builder needs the
 * rows, the web page needs the outline, and all three must agree.
 *
 * Fitting: PowerPoint does not shrink text by itself and the PDF prints exactly what it is given, so a chip's width is measured with a deliberately wide
 * estimate of a letter, the chip size is lowered until the chips fit their row, and only then are the last chips cut and replaced by one "+N more" chip.
 * More than 8 dentists are shared out evenly over further slides ("(1/2)").
 */
import { initialsOf, hasColleague, type CreditRow } from '@/features/team/credit';
import type { DeckContext } from './context';
import { clipTo, LEADING, textW } from './journeyPlan';
import { fillLabel, type DeckLabels } from './labels';

/** At most this many dentists share a slide. */
export const TEAM_MAX_ROWS = 8;
/** The area of the slide the rows use (inches): below the title bar, above the footer. */
export const TEAM_TOP = 1.3;
export const TEAM_BOTTOM = 6.7;
/** The tallest a row gets (a team of two should not stretch over the slide). */
const ROW_MAX_H = 1.15;
/** Space between two rows' cards, and the margin of the card from the slide's edge. */
export const TEAM_GAP = 0.1;
export const TEAM_MARGIN = 0.4;
/** Columns of a row, in inches, in left-to-right terms (a right-to-left deck mirrors them): the avatar's centre, the name block, the stage chips. */
export const TEAM_COLS = { avatarCx: 1.0, textX: 1.5, textW: 3.7, chipsX: 5.4, chipsW: 7.3 } as const;
export const TEAM_FS = { nameMax: 15, nameMin: 11, sub: 10.5, chipMax: 11, chipMin: 8 } as const;
/** The room around a chip's text (inches, both sides together) and the space between chips. */
const CHIP_PAD = 0.26;
const CHIP_GAP = 0.08;
const LINE_GAP = 0.07;

export interface TeamChip {
  text: string;
  /** Distance from the chips box's starting edge (its left edge in English, its right edge in Arabic) and from its top. */
  dx: number;
  dy: number;
  w: number;
  /** The "+N more" chip. */
  more: boolean;
}

export interface TeamPlanRow {
  row: CreditRow;
  initials: string;
  /** The name (clipped to its line) and the line under it: "Orthodontics · Lead dentist". */
  name: string;
  nameFs: number;
  sub: string;
  chips: TeamChip[];
  chipFs: number;
  chipH: number;
  /** Height of the whole block of chips. */
  chipsH: number;
}

export interface TeamPage {
  /** 1-based. */
  index: number;
  count: number;
  /** The row's pitch (card + gap) and the card's height. */
  rowH: number;
  cardH: number;
  rows: TeamPlanRow[];
}

/** Does the case get a team slide by default? Not in the patient-friendly deck (it names no colleague unless the dentist puts it there on the patient page). */
export const hasTeamSlide = (ctx: Pick<DeckContext, 'team' | 'look'>): boolean => !ctx.look?.patient && hasColleague(ctx.team);

/** The words after a name: "Lead dentist", "Colleague", nothing for a viewer (a viewer is named, no more). */
export const roleWord = (L: Pick<DeckLabels, 'teamLead' | 'teamColleague'>, role: CreditRow['role']): string => (role === 'lead' ? L.teamLead : role === 'contributor' ? L.teamColleague : '');

/** "Orthodontics · Lead dentist" (either part may be missing). */
export const roleLine = (L: Pick<DeckLabels, 'teamLead' | 'teamColleague'>, r: CreditRow): string => [r.specialty, roleWord(L, r.role)].filter(Boolean).join(' · ');

interface Flow {
  chips: TeamChip[];
  lines: number;
}

/** Lay chips out left to right, wrapping into lines inside `w` inches. */
function flow(items: { text: string; more: boolean }[], fs: number, w: number): Flow {
  const chipH = (fs * LEADING) / 72 + 0.1;
  const chips: TeamChip[] = [];
  let x = 0;
  let line = 0;
  for (const it of items) {
    const text = clipTo(it.text, fs, w - CHIP_PAD, 1);
    const cw = Math.min(w, textW(text, fs) + CHIP_PAD);
    if (x > 0 && x + cw > w + 1e-9) {
      x = 0;
      line++;
    }
    chips.push({ text, dx: x, dy: line * (chipH + LINE_GAP), w: cw, more: it.more });
    x += cw + CHIP_GAP;
  }
  return { chips, lines: items.length ? line + 1 : 0 };
}

function fitChips(stages: string[], L: Pick<DeckLabels, 'more'>, w: number, h: number): { fs: number; chips: TeamChip[]; chipH: number; chipsH: number } {
  const blockH = (fs: number, lines: number) => lines * ((fs * LEADING) / 72 + 0.1) + Math.max(0, lines - 1) * LINE_GAP;
  for (let keep = stages.length; keep >= 0; keep--) {
    const items = stages.slice(0, keep).map((text) => ({ text, more: false }));
    if (keep < stages.length) items.push({ text: fillLabel(L.more, { n: stages.length - keep }), more: true });
    for (let fs: number = TEAM_FS.chipMax; fs >= TEAM_FS.chipMin - 1e-9; fs -= 0.5) {
      const f = flow(items, fs, w);
      if (blockH(fs, f.lines) <= h + 1e-9) return { fs, chips: f.chips, chipH: (fs * LEADING) / 72 + 0.1, chipsH: blockH(fs, f.lines) };
    }
  }
  return { fs: TEAM_FS.chipMin, chips: [], chipH: 0, chipsH: 0 };
}

function planRow(ctx: DeckContext, r: CreditRow, cardH: number): TeamPlanRow {
  const { L } = ctx;
  const { textW: tw, chipsW } = TEAM_COLS;
  const nameFs = Math.round(Math.min(TEAM_FS.nameMax, Math.max(TEAM_FS.nameMin, cardH * 18)) * 2) / 2;
  const sub = clipTo(roleLine(L, r), TEAM_FS.sub, tw, 1);
  const fit = r.stages.length ? fitChips(r.stages, L, chipsW, cardH - 0.14) : { fs: TEAM_FS.chipMax, chips: [], chipH: 0, chipsH: 0 };
  return { row: r, initials: initialsOf(r.name), name: clipTo(r.name, nameFs, tw, 1, true), nameFs, sub, chips: fit.chips, chipFs: fit.fs, chipH: fit.chipH, chipsH: fit.chipsH };
}

/**
 * The slides of the team: one page for up to eight dentists, otherwise they are shared out evenly over as many pages as needed (9 dentists: 5 + 4). Every
 * page uses the row height of its fullest page. No colleague = no page.
 */
export function planTeam(ctx: DeckContext): TeamPage[] {
  if (!hasTeamSlide(ctx)) return [];
  const rows = ctx.team!;
  const count = Math.ceil(rows.length / TEAM_MAX_ROWS);
  const per = Math.ceil(rows.length / count);
  const rowH = Math.min(ROW_MAX_H, (TEAM_BOTTOM - TEAM_TOP) / per);
  const cardH = rowH - TEAM_GAP;
  const base = Math.floor(rows.length / count);
  const extra = rows.length % count;
  let at = 0;
  return Array.from({ length: count }, (_, i) => {
    const take = base + (i < extra ? 1 : 0);
    const page = rows.slice(at, at + take).map((r) => planRow(ctx, r, cardH));
    at += take;
    return { index: i + 1, count, rowH, cardH, rows: page };
  });
}

/** One dentist for the web page (it has room: every stage is shown). */
export interface TeamOutline {
  initials: string;
  name: string;
  line: string;
  stages: string[];
}

export function teamOutline(ctx: DeckContext): TeamOutline[] {
  if (!hasTeamSlide(ctx)) return [];
  return ctx.team!.map((r) => ({ initials: initialsOf(r.name), name: r.name, line: roleLine(ctx.L, r), stages: r.stages }));
}
