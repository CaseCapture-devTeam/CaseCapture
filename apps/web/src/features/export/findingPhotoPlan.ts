/**
 * The "Findings in pictures" slides, worked out before anything is drawn: which finding goes on which slide, with which of its pictures in which row.
 * Pure (no drawing, no fonts): the slide plan needs the PAGE COUNT of the entry, the PowerPoint/PDF builder needs the rows, the web page needs the
 * findings with their pictures, and all must agree, so all ask here (the same way `journeyPhotoPlan.ts` serves the step photos).
 *
 * Rules: a finding is a card with its words (and its teeth) on one side and its pictures beside them, up to three pictures a row; a finding with more
 * pictures takes more rows. Key findings come first, then the rest in the diagnosis's order. A picture linked to several findings is under each of them.
 * A slide holds at most three rows (so at most nine pictures); a finding is never split across slides unless it alone needs more than three rows. When
 * the findings need several slides they are shared out evenly ("(1/2)"), like the journey slide shares its stages. A caption names the tooth a picture
 * shows (never the patient, never the file's name).
 */
import { fillLabel } from './labels';
import type { DeckContext, DeckPhoto, FindingView } from './context';

/** At most this many pictures in a row, and at most this many rows on a slide. */
export const FP_COLS = 3;
export const FP_MAX_ROWS = 3;

/**
 * The area (inches): below the title bar, above the footer. A finding is a card `w` wide whose words take `textW` on the start side and whose pictures
 * share the rest, in rows of `rowH`: `pad` of room above and below a picture, the caption `capH` high under it.
 */
export const FP_BOX = { x: 0.4, y: 1.2, w: 12.53, bottom: 6.78, gap: 0.15, pad: 0.1, inner: 0.16, textW: 3.7, textGap: 0.2, capH: 0.3, capFs: 10.5, textFs: 14, subFs: 11, subH: 0.42, rowMax: 2.3 } as const;

/** A wide estimate of a letter's width in em (as `journeyPlan.ts` does), so a text is never judged shorter than it prints. */
const EM = 0.56;
/** Lines the finding's words may take, and the lines of its teeth. */
const TEXT_LINES = 4;
const SUB_LINES = 2;

export interface FindingPhotoCell {
  photo: DeckPhoto;
  /** "Tooth 47" when the dentist said which tooth the picture shows, else ''. */
  caption: string;
}

/** One finding with the pictures of it that are in the file (the listing the web page prints, and the planner pages). */
export interface FindingGroup {
  key: string;
  text: string;
  teeth: string;
  isKey: boolean;
  cells: FindingPhotoCell[];
}

/** A finding as it sits on one slide: its words and the rows of its pictures that are on this slide. */
export interface FindingBlock {
  key: string;
  /** The words, cut to the lines the card has for them. */
  text: string;
  teeth: string;
  isKey: boolean;
  /** The rows of pictures on this slide (at most `FP_COLS` each). */
  rows: FindingPhotoCell[][];
}

export interface FindingPhotoPage {
  /** 1-based. */
  index: number;
  count: number;
  blocks: FindingBlock[];
  /** Rows on the slide, over all its findings. */
  rowCount: number;
  /** Height of one row of pictures (inches); a finding card is `rows × rowH` high. */
  rowH: number;
  pictures: number;
}

const clip = (text: string, maxChars: number) => {
  const chars = [...text];
  return chars.length <= maxChars ? text : chars.slice(0, Math.max(1, maxChars - 1)).join('').trimEnd() + '…';
};

/** How many characters fit in `lines` lines of `w` inches at `fs` points (a wide estimate). */
const charsFor = (w: number, fs: number, lines: number) => Math.max(6, Math.floor((lines * w * 72) / (fs * EM)) - 1);

/** The width of the box the words and the teeth are set in. */
export const FP_TEXT_W = FP_BOX.textW - FP_BOX.inner;
/** The width of one picture. */
export const FP_CELL_W = (FP_BOX.w - 2 * FP_BOX.inner - FP_BOX.textW - FP_BOX.textGap - FP_BOX.pad * (FP_COLS - 1)) / FP_COLS;

/**
 * The findings that have at least one picture in the file, key findings first (then the diagnosis's own order), each with its pictures. A picture that is
 * not in the file is not listed; a finding left with none is not listed.
 */
export function findingGroups(ctx: Pick<DeckContext, 'findings' | 'photos' | 'L' | 'look'>): FindingGroup[] {
  const byId = new Map(ctx.photos.map((p) => [p.id, p]));
  const groups = (ctx.findings ?? [])
    .map((f: FindingView): FindingGroup => ({
      key: f.key,
      text: f.text,
      teeth: f.teeth,
      isKey: f.isKey,
      cells: f.photos.flatMap((x) => {
        const photo = byId.get(x.id);
        return photo && photo.category !== 'unused' ? [{ photo, caption: x.tooth ? clip(fillLabel(ctx.L.findingTooth, { t: x.tooth }), charsFor(FP_CELL_W, FP_BOX.capFs, 1)) : '' }] : [];
      }),
    }))
    .filter((g) => g.cells.length > 0 && g.text.trim());
  return [...groups.filter((g) => g.isKey), ...groups.filter((g) => !g.isKey)];
}

/** Does the case have a finding with a picture in the file? Decides whether the slide is in the plan. The patient-friendly look has nothing clinical, so never there. */
export const hasFindingPhotos = (ctx: Pick<DeckContext, 'findings' | 'photos' | 'L' | 'look'>): boolean => !ctx.look?.patient && findingGroups(ctx).length > 0;

/** The pictures of a finding in rows of at most `FP_COLS`. */
const rowsOf = (cells: FindingPhotoCell[]): FindingPhotoCell[][] => {
  const rows: FindingPhotoCell[][] = [];
  for (let i = 0; i < cells.length; i += FP_COLS) rows.push(cells.slice(i, i + FP_COLS));
  return rows;
};

/**
 * Fill pages greedily with rows of at most `cap` a page. A finding that fits a page goes whole on one (a new page when the rest of this one is too short);
 * a finding that needs more rows than `cap` starts on a page of its own and is cut into pages of `cap` rows.
 */
function pack(groups: FindingGroup[], cap: number): FindingBlock[][] {
  const pages: FindingBlock[][] = [];
  let page: FindingBlock[] = [];
  let used = 0;
  const closePage = () => {
    if (page.length) pages.push(page);
    page = [];
    used = 0;
  };
  const textMax = charsFor(FP_TEXT_W, FP_BOX.textFs, TEXT_LINES);
  const subMax = charsFor(FP_TEXT_W, FP_BOX.subFs, SUB_LINES);
  for (const g of groups) {
    const rows = rowsOf(g.cells);
    const block = (part: FindingPhotoCell[][]): FindingBlock => ({ key: g.key, text: clip(g.text, textMax), teeth: clip(g.teeth, subMax), isKey: g.isKey, rows: part });
    if (rows.length <= cap) {
      if (used + rows.length > cap) closePage();
      page.push(block(rows));
      used += rows.length;
      continue;
    }
    closePage();
    for (let i = 0; i < rows.length; i += cap) {
      page.push(block(rows.slice(i, i + cap)));
      closePage();
    }
  }
  closePage();
  return pages;
}

/**
 * The slides of the findings' pictures. No finding with a picture = no page. The findings are packed into as few slides as the three-rows-a-slide rule
 * allows, then spread evenly over those slides (so the last slide is never nearly empty).
 */
export function planFindingPhotos(ctx: Pick<DeckContext, 'findings' | 'photos' | 'L' | 'look'>): FindingPhotoPage[] {
  if (ctx.look?.patient) return [];
  const groups = findingGroups(ctx);
  if (!groups.length) return [];
  const count = pack(groups, FP_MAX_ROWS).length;
  const totalRows = groups.reduce((n, g) => n + rowsOf(g.cells).length, 0);
  let packed = pack(groups, FP_MAX_ROWS);
  // a cap below the tallest finding that fits a slide would cut that finding, which the rule forbids
  const widest = Math.max(1, ...groups.map((g) => rowsOf(g.cells).length).filter((n) => n <= FP_MAX_ROWS));
  for (let cap = Math.max(Math.ceil(totalRows / count), widest); cap < FP_MAX_ROWS; cap++) {
    const tried = pack(groups, cap);
    if (tried.length === count) {
      packed = tried;
      break;
    }
  }
  const avail = FP_BOX.bottom - FP_BOX.y;
  return packed.map((blocks, i) => {
    const rowCount = blocks.reduce((n, b) => n + b.rows.length, 0);
    const rowH = Math.min(FP_BOX.rowMax, (avail - FP_BOX.gap * (blocks.length - 1)) / rowCount);
    return { index: i + 1, count, blocks, rowCount, rowH, pictures: blocks.reduce((n, b) => n + b.rows.reduce((m, r) => m + r.length, 0), 0) };
  });
}

/** How many slides the entry makes. */
export const findingPhotoPageCount = (ctx: Pick<DeckContext, 'findings' | 'photos' | 'L' | 'look'>): number => planFindingPhotos(ctx).length;
