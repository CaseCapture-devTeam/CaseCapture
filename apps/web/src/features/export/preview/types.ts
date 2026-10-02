/* eslint-disable @typescript-eslint/no-explicit-any */
import type { SlideEntry } from '../slidePlan';

/**
 * One drawing instruction recorded by the PDF recorder (`makeRecorder`), in the same shapes the deck builders
 * pass to PptxGenJS:  ['shape', type, opts] · ['text', stringOrRuns, opts] · ['table', rows, opts] · ['image', opts].
 * Kept loose on purpose: the preview must never throw on an op it does not know.
 */
export type PreviewOp = any[];

/** One physical slide: its background colour (hex, no #) and its ops in drawing order. */
export interface PreviewSlide {
  /** Hash of the background and ops: equal hash means an identical picture (used to skip re-rendering). */
  hash: string;
  background: string;
  ops: PreviewOp[];
}

/** The slides one plan entry produced (several for a multi-page notes entry, none if it draws nothing). */
export interface PreviewSection {
  entry: SlideEntry;
  slides: PreviewSlide[];
}

export interface PreviewDeck {
  /** Every plan entry in the case's current order, hidden ones included (flagged on the entry). */
  sections: PreviewSection[];
}

/** One page of the deck in reading order, as the large preview and the thumbnail strip walk it. */
export interface PreviewPage {
  /** Stable key: the entry id plus the page number. */
  key: string;
  entry: SlideEntry;
  /** 0-based page inside its entry. */
  page: number;
  pages: number;
  slide: PreviewSlide;
}

export function flattenPages(deck: PreviewDeck | null, includeHidden: boolean): PreviewPage[] {
  if (!deck) return [];
  const out: PreviewPage[] = [];
  for (const sec of deck.sections) {
    if (sec.entry.hidden && !includeHidden) continue;
    sec.slides.forEach((slide, page) => out.push({ key: `${sec.entry.id}#${page}`, entry: sec.entry, page, pages: sec.slides.length, slide }));
  }
  return out;
}
