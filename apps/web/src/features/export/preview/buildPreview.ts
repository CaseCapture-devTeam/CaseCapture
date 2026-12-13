/* eslint-disable @typescript-eslint/no-explicit-any */
import type { DeckContext } from '../context';
import { buildDeckSections } from '../pptx/deck';
import { makeRecorder } from '../pdf/render';
import type { PreviewDeck, PreviewOp, PreviewSlide } from './types';

/** Two cheap 32-bit string hashes joined: collisions are not a practical concern for a handful of slides. */
export function hashString(s: string): string {
  let a = 0x811c9dc5;
  let b = 5381;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = (Math.imul(b, 33) + c) | 0;
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36) + s.length.toString(36);
}

let unhashable = 0;
export function hashSlide(background: string, ops: PreviewOp[]): string {
  try {
    return hashString(JSON.stringify([background, ops]));
  } catch {
    return `x${++unhashable}`; // not serialisable: never equal to anything else
  }
}

/**
 * Run the deck builders into the PDF recorder and keep what each plan entry drew. Synchronous and free of
 * PptxGenJS, so it adds nothing to the load: it only reuses code the export step already ships.
 * Hidden entries are included (and flagged on `entry.hidden`) so the review screen can show them dimmed.
 */
export function buildPreviewDeck(ctx: DeckContext): PreviewDeck {
  const rec = makeRecorder();
  const sections = buildDeckSections(ctx, rec, { includeHidden: true });
  return {
    sections: sections.map((sec) => ({
      entry: sec.entry,
      slides: rec.slides.slice(sec.first, sec.first + sec.count).map((s: any): PreviewSlide => {
        const background = String(s.background?.color ?? 'FFFFFF');
        const ops: PreviewOp[] = s._ops;
        return { background, ops, hash: hashSlide(background, ops) };
      }),
    })),
  };
}

/** Just the cover slide of the case, for the sample cards of the style picker (nothing else is drawn). */
export function buildCoverSlide(ctx: DeckContext): PreviewSlide | null {
  const rec = makeRecorder();
  buildDeckSections(ctx, rec, { only: ['cover'] });
  const s: any = rec.slides[0];
  if (!s) return null;
  const background = String(s.background?.color ?? 'FFFFFF');
  const ops: PreviewOp[] = s._ops;
  return { background, ops, hash: hashSlide(background, ops) };
}
