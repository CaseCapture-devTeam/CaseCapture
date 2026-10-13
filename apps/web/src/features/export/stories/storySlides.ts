/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeAfterPhotos, type DeckContext, type DeckPhoto } from '../context';
import { makeRecorder } from '../pdf/render';
import { fitImage, patientStepsView } from '../pptx/deck';
import { madeWithHost } from '../madeWith';
import { tokens } from '../looks/tokens';
import type { PreviewOp } from '../preview/types';

/**
 * The vertical story pictures (Instagram / Facebook / WhatsApp status, 9:16). They are drawn with the same slide ops as the deck,
 * on a 7.5 x 13.333 inch page: at 144 pixels per inch that is 1080 x 1920, and 1 pt of text is 2 pixels tall.
 *
 * They are made from the patient-friendly content, in the case's language, and never carry the patient's NAME (a picture shared on
 * social media should not): only the photos the dentist chose, the plain steps, and the clinic's mark.
 */

export const STORY_W_IN = 7.5;
export const STORY_H_IN = 13.333;
export const STORY_PX = { w: 1080, h: 1920 } as const;

export type StoryId = 'cover' | 'beforeAfter' | 'whatWeDid' | 'result' | 'clinic';

export interface StorySlide {
  id: StoryId;
  /** Background colour, hex without #. */
  background: string;
  ops: PreviewOp[];
  /** True when the picture shows a photo of the patient (so the consent reminder applies). */
  hasPhotos: boolean;
}

const M = 0.55; // side margin
const CW = STORY_W_IN - 2 * M; // content width
const TOP = 1.5; // keep clear of the app's own top bar and the bottom reply bar
const BOTTOM = STORY_H_IN - 1.7;

const rtl = (ctx: DeckContext) => (ctx.c.output.lang === 'ar' ? { rtlMode: true } : {});

/** A framed, rounded photo inside a box, never stretched. */
function photo(s: any, ctx: DeckContext, p: DeckPhoto, x: number, y: number, w: number, h: number) {
  s.addShape('roundRect', { x, y, w, h, rectRadius: 0.18, fill: { color: ctx.C.heroBox }, line: { color: ctx.C.accent2, width: 2 } });
  fitImage(s, p, x, y, w, h, 0.06);
}

/** A small pill label ("Before", "After") laid over the top corner of a photo. */
export const tagWidth = (text: string): number => Math.min(3.2, Math.max(1.5, text.length * 0.2 + 0.7));
export function tag(s: any, ctx: DeckContext, text: string, x: number, y: number) {
  const w = tagWidth(text);
  s.addShape('roundRect', { x, y, w, h: 0.6, rectRadius: 0.3, fill: { color: ctx.C.accent2 }, line: { color: ctx.C.accent2, width: 1 } });
  s.addText(text.toUpperCase(), { x, y, w, h: 0.6, align: 'center', valign: 'middle', fontSize: 20, bold: true, color: ctx.C.dark, charSpacing: 2, ...rtl(ctx) });
}

function clinicLine(s: any, ctx: DeckContext, y: number) {
  const name = ctx.brand?.clinic?.trim();
  if (name) s.addText(name, { x: M, y, w: CW, h: 0.7, align: 'center', valign: 'middle', fontSize: 28, bold: true, color: 'FFFFFF', ...rtl(ctx) });
  if (ctx.doctor) s.addText(`${ctx.L.presentedBy} ${ctx.doctor}`, { x: M, y: y + (name ? 0.7 : 0), w: CW, h: 0.55, align: 'center', valign: 'middle', fontSize: 20, color: ctx.C.accent2, ...rtl(ctx) });
}

/**
 * The story pictures for a case, in the order they should be posted. A picture whose content is missing is left out
 * (no after photo, no before and after; no steps, no "what we did"), so nothing empty is ever shared. The clinic card always ends the set.
 */
export function buildStorySlides(ctx: DeckContext): StorySlide[] {
  const { C, L, c } = ctx;
  const hidden = new Set(c.slides.hidden);
  const ba = beforeAfterPhotos(ctx);
  const before = ba.before[0];
  const after = ba.after[0];
  const out: StorySlide[] = [];
  const make = (id: StoryId, hasPhotos: boolean, draw: (s: any) => void, background = C.dark) => {
    const rec = makeRecorder();
    const s = rec.addSlide();
    draw(s);
    out.push({ id, background, ops: s._ops, hasPhotos });
  };

  // 1. Cover: the headline and the most telling picture.
  const lead = after ?? ctx.photos.find((p) => p.id === c.heroId) ?? ctx.photos.find((p) => p.cover) ?? before;
  make('cover', !!lead, (s) => {
    s.addText(L.yourSmile.toUpperCase(), { x: M, y: TOP, w: CW, h: 0.6, align: 'center', valign: 'middle', fontSize: 22, bold: true, color: C.accent2, charSpacing: 4, ...rtl(ctx) });
    s.addText(`${L.before}  ·  ${L.after}`, { x: M, y: TOP + 0.7, w: CW, h: 1.2, align: 'center', valign: 'middle', fontSize: 50, bold: true, color: 'FFFFFF', ...rtl(ctx) });
    const py = TOP + 2.2, ph = BOTTOM - py - 1.6;
    if (lead) photo(s, ctx, lead, M, py, CW, ph);
    else s.addText(L.noPhotoYet, { x: M, y: py, w: CW, h: ph, align: 'center', valign: 'middle', fontSize: 24, color: C.headLo });
    clinicLine(s, ctx, BOTTOM - 1.4);
  });

  // 2. Before and after, stacked.
  if ((before || after) && !(hidden.has('before') && hidden.has('after'))) {
    make('beforeAfter', true, (s) => {
      const gap = 0.35;
      const h = (BOTTOM - TOP - gap) / 2;
      const slots: [string, DeckPhoto | undefined, number][] = [[L.before, before, TOP], [L.after, after, TOP + h + gap]];
      for (const [label, p, y] of slots) {
        if (p) photo(s, ctx, p, M, y, CW, h);
        else s.addText(L.noPhotoYet, { x: M, y, w: CW, h, align: 'center', valign: 'middle', fontSize: 22, color: C.headLo });
        tag(s, ctx, label, M + 0.3, y + 0.3);
      }
    });
  }

  // 3. What we did: the steps as a short list (a step marked done in the journey gets a tick, a skipped one is left out).
  const steps = patientStepsView(ctx);
  if (steps.length && !hidden.has('steps')) {
    make('whatWeDid', false, (s) => {
      s.addText(c.slides.titles.steps?.trim() || L.whatWeDid, { x: M, y: TOP, w: CW, h: 1.3, align: 'center', valign: 'middle', fontSize: 50, bold: true, color: 'FFFFFF', ...rtl(ctx) });
      const y = TOP + 1.7, h = BOTTOM - y - 0.4;
      s.addShape('roundRect', { x: M, y, w: CW, h, rectRadius: 0.25, fill: { color: C.heroBox }, line: { color: C.accent2, width: 2 } });
      const fs = steps.length <= 4 ? 34 : steps.length <= 6 ? 30 : 26;
      s.addText(
        steps.slice(0, 6).map((x) => ({ text: (x.done ? '✓  ' : '•  ') + x.text, options: { breakLine: true, color: 'FFFFFF', fontSize: fs } })),
        { x: M + 0.45, y: y + 0.3, w: CW - 0.9, h: h - 0.6, fontSize: fs, valign: 'middle', align: 'left', lineSpacingMultiple: 1.3, ...rtl(ctx) },
      );
    });
  }

  // 4. The result.
  if (after && !hidden.has('after')) {
    make('result', true, (s) => {
      s.addText(L.result, { x: M, y: TOP, w: CW, h: 1.2, align: 'center', valign: 'middle', fontSize: 52, bold: true, color: 'FFFFFF', ...rtl(ctx) });
      const y = TOP + 1.5, h = BOTTOM - y - 0.3;
      photo(s, ctx, after, M, y, CW, h);
    });
  }

  // 5. The clinic card.
  make('clinic', false, (s) => {
    const T = tokens(C);
    const box = 3.6;
    const bx = (STORY_W_IN - box) / 2, by = TOP + 1.4;
    s.addShape('roundRect', { x: bx, y: by, w: box, h: box, rectRadius: 0.4, fill: { color: 'FFFFFF' }, line: { color: C.accent2, width: 3 } });
    if (ctx.brand?.logoDataUrl) s.addImage({ data: ctx.brand.logoDataUrl, x: bx + 0.35, y: by + 0.35, w: box - 0.7, h: box - 0.7, sizing: { type: 'contain', w: box - 0.7, h: box - 0.7 } });
    else s.addText((ctx.brand?.clinic || ctx.doctor || '·').trim().slice(0, 1).toUpperCase(), { x: bx, y: by, w: box, h: box, align: 'center', valign: 'middle', fontSize: 120, bold: true, color: C.accentD });
    const name = ctx.brand?.clinic?.trim() || ctx.doctor;
    if (name) s.addText(name, { x: M, y: by + box + 0.7, w: CW, h: 1.4, align: 'center', valign: 'middle', fontSize: 42, bold: true, color: 'FFFFFF', ...rtl(ctx) });
    if (ctx.brand?.clinic?.trim() && ctx.doctor) s.addText(`${L.presentedBy} ${ctx.doctor}`, { x: M, y: by + box + 2.1, w: CW, h: 0.7, align: 'center', valign: 'middle', fontSize: 24, color: C.accent2, ...rtl(ctx) });
    s.addShape('rect', { x: STORY_W_IN / 2 - 0.6, y: by + box + 3.1, w: 1.2, h: 0.06, fill: { color: T.pillLine } });
    if (ctx.assets?.capCard) {
      s.addText(L.generatedBy, { x: M, y: BOTTOM - 1.2, w: CW, h: 0.4, align: 'center', valign: 'middle', fontSize: 14, italic: true, color: C.headLo });
      const lh = 0.5, lw = lh * (1216 / 338);
      s.addImage({ data: ctx.assets.capCard, x: (STORY_W_IN - lw) / 2, y: BOTTOM - 0.75, w: lw, h: lh });
    }
    // The sign-up line under the wordmark: small and muted. A picture cannot be tapped, so the address is printed too (the hyperlink only matters if the page is ever turned into a document).
    if (ctx.madeWith) {
      s.addText(`${ctx.madeWith.line} · ${madeWithHost(ctx.madeWith.url)}`, { x: M, y: BOTTOM - 0.2, w: CW, h: 0.4, align: 'center', valign: 'middle', fontSize: 12, color: C.headLo, hyperlink: { url: ctx.madeWith.url, tooltip: ctx.madeWith.cta }, ...rtl(ctx) });
    }
  });

  return out;
}
