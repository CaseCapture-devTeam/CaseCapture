/* eslint-disable @typescript-eslint/no-explicit-any */
import type { DeckContext, DeckPhoto } from '../context';
import { makeRecorder } from '../pdf/render';
import { madeWithHost } from '../madeWith';
import { tokens } from '../looks/tokens';
import type { Measure } from '../preview/measure';
import type { PreviewOp } from '../preview/types';
import { fitPt, fitText, placePhoto, socialLayout, type Box, type SocialShape } from './socialLayout';
import type { SocialCopy } from './socialText';

/**
 * The before / after picture for social media, drawn with the same slide ops, colours (the case's own look and the dentist's brand colours), photo
 * frames and "Before" / "After" labels as the story pictures, on a square (1080 x 1080) or a story (1080 x 1920) page.
 *
 * It carries only what the dentist chose to show: the two photos, the clinic's name, logo and doctor, a short title, and (when the Made-with rule
 * says so) the app's public address and "Made with CaseCapture". Never the patient's name, age or file number, and never a link to the case.
 */

export interface SocialSlide {
  background: string;
  ops: PreviewOp[];
}

export interface SocialInput {
  shape: SocialShape;
  before: DeckPhoto;
  after: DeckPhoto;
  copy: SocialCopy;
}

/** The plain host of an address ("https://casecapture.pro/register?src=file" -> "casecapture.pro"). */
export const addressText = (url: string): string => madeWithHost(url).split(/[/?#]/)[0] ?? '';

/** "Made with CaseCapture" without the name (the wordmark picture follows it); the whole line when the words do not end with the name. */
export function madeWithLead(line: string): { text: string; wordmark: boolean } {
  const lead = line.replace(/\s*CaseCapture\s*$/i, '').trim();
  return lead && lead !== line.trim() ? { text: lead, wordmark: true } : { text: line, wordmark: false };
}

/** Every piece of text a list of ops draws, in order (a run list is read run by run). */
export function drawnTexts(ops: readonly PreviewOp[]): string[] {
  const out: string[] = [];
  for (const op of ops) {
    if (op[0] !== 'text') continue;
    const t = op[1];
    if (typeof t === 'string') out.push(t);
    else if (Array.isArray(t)) for (const r of t) if (typeof r?.text === 'string') out.push(r.text);
  }
  return out;
}

/** The "Before" / "After" label: a small pill in the case's accent colour (smaller than the story pictures' own, so the photo stays the picture). */
export function pillSize(text: string, story: boolean): { w: number; h: number; pt: number } {
  const pt = story ? 18 : 15;
  return { w: Math.max(1, [...text].length * (pt / 72) * 0.8 + 0.5), h: story ? 0.5 : 0.42, pt };
}

export function buildSocialSlide(ctx: DeckContext, input: SocialInput, measure: Measure): SocialSlide {
  const { C, L } = ctx;
  const T = tokens(C);
  const rtl = ctx.c.output.lang === 'ar';
  const story = input.shape === 'story';
  const clinic = ctx.brand?.clinic?.trim() ?? '';
  const doctor = ctx.doctor?.trim() ?? '';
  const logo = ctx.brand?.logoDataUrl || null;
  const madeWith = ctx.madeWith;
  const lead = madeWith ? madeWithLead(madeWith.line) : null;
  const wordmark = !!(lead?.wordmark && ctx.assets?.capCard);
  const ratio = (p: DeckPhoto) => (p.w > 0 && p.h > 0 ? p.w / p.h : 1);
  const lay = socialLayout({ shape: input.shape, rtl, logo: !!logo, footer: !!madeWith, subtitle: !!input.copy.subtitle, aspects: { before: ratio(input.before), after: ratio(input.after) } });

  const rec = makeRecorder();
  const s: any = rec.addSlide();
  const start = rtl ? 'right' : 'left';
  const end = rtl ? 'left' : 'right';
  const dir = rtl ? { rtlMode: true } : {};
  const m = (bold: boolean) => (text: string, pt: number) => measure(text, pt, bold, false);
  const text = (t: string, b: Box, o: Record<string, unknown>) => s.addText(t, { x: b.x, y: b.y, w: b.w, h: b.h, valign: 'middle', ...dir, ...o });

  // Header: the clinic's logo, its name, and the doctor.
  if (logo && lay.logo) {
    const b = lay.logo;
    s.addShape('roundRect', { x: b.x, y: b.y, w: b.w, h: b.h, rectRadius: 0.12, fill: { color: 'FFFFFF' }, line: { color: C.accent2, width: 1.5 } });
    s.addImage({ data: logo, x: b.x + 0.07, y: b.y + 0.07, w: b.w - 0.14, h: b.h - 0.14, sizing: { type: 'contain', w: b.w - 0.14, h: b.h - 0.14 } });
  }
  if (clinic) {
    const pt = fitPt(clinic, lay.clinic.w, story ? 32 : 28, 16, m(true));
    text(fitText(clinic, lay.clinic.w, pt, m(true)), lay.clinic, { align: start, fontSize: pt, bold: true, color: 'FFFFFF' });
  }
  if (doctor) {
    const pt = fitPt(doctor, lay.doctor.w, 22, 14, m(true));
    text(fitText(doctor, lay.doctor.w, pt, m(true)), lay.doctor, { align: end, fontSize: pt, bold: true, color: C.accent2 });
  }

  // The two photos, each in its frame with its label.
  const slots: [string, DeckPhoto, Box][] = [
    [L.before, input.before, lay.before],
    [L.after, input.after, lay.after],
  ];
  for (const [label, p, slot] of slots) {
    const placed = placePhoto(slot, p.w, p.h);
    s.addShape('roundRect', { x: placed.frame.x, y: placed.frame.y, w: placed.frame.w, h: placed.frame.h, rectRadius: 0.18, fill: { color: C.heroBox }, line: { color: C.accent2, width: 2 } });
    s.addImage({ data: p.dataUrl, ...placed.image, ...(placed.mode === 'cover' ? { sizing: { type: 'cover', w: placed.image.w, h: placed.image.h } } : {}) });
    const pill = pillSize(label, story);
    const px = rtl ? placed.frame.x + placed.frame.w - 0.2 - pill.w : placed.frame.x + 0.2;
    const py = placed.frame.y + 0.2;
    s.addShape('roundRect', { x: px, y: py, w: pill.w, h: pill.h, rectRadius: pill.h / 2, fill: { color: C.accent2 }, line: { color: C.accent2, width: 1 } });
    s.addText(label.toUpperCase(), { x: px, y: py, w: pill.w, h: pill.h, align: 'center', valign: 'middle', fontSize: pill.pt, bold: true, color: C.dark, charSpacing: rtl ? 0 : 2, ...dir });
  }

  // The headline and the treatment in plain words.
  if (input.copy.title) {
    const pt = fitPt(input.copy.title, lay.title.w, story ? 46 : 38, 22, m(true));
    text(fitText(input.copy.title, lay.title.w, pt, m(true)), lay.title, { align: start, fontSize: pt, bold: true, color: 'FFFFFF' });
  }
  if (input.copy.subtitle && lay.subtitle) {
    const pt = fitPt(input.copy.subtitle, lay.subtitle.w, story ? 24 : 20, 14, m(false));
    text(fitText(input.copy.subtitle, lay.subtitle.w, pt, m(false)), lay.subtitle, { align: start, fontSize: pt, color: C.headLo });
  }

  // The footer, only when the Made-with rule says this file carries it: the app's public address and "Made with CaseCapture".
  if (madeWith && lay.rule && lay.address && lay.madeText) {
    const b = lay.rule;
    s.addShape('rect', { x: b.x, y: b.y, w: b.w, h: b.h, fill: { color: T.pillLine } });
    const a = lay.address;
    s.addShape('roundRect', { x: a.x, y: a.y + 0.03, w: a.w, h: a.h - 0.06, rectRadius: (a.h - 0.06) / 2, fill: { color: C.heroBox }, line: { color: T.pillLine, width: 1 } });
    text(addressText(madeWith.url), a, { align: 'center', fontSize: 18, bold: true, color: 'FFFFFF' });
    if (wordmark && lay.madeLogo) {
      text(lead!.text, lay.madeText, { align: end, fontSize: 15, color: C.headLo });
      const lg = lay.madeLogo;
      const ratio = 1216 / 338;
      const h = Math.min(lg.h, lg.w / ratio);
      const w = h * ratio;
      s.addImage({ data: ctx.assets.capCard, x: rtl ? lg.x : lg.x + lg.w - w, y: lg.y + (lg.h - h) / 2, w, h });
    } else {
      const b2 = { x: lay.madeText.x, y: lay.madeText.y, w: lay.madeText.w + (lay.madeLogo?.w ?? 0), h: lay.madeText.h };
      const bx = rtl ? lay.madeLogo?.x ?? b2.x : b2.x;
      text(madeWith.line, { ...b2, x: bx }, { align: end, fontSize: 15, color: C.headLo });
    }
  }

  return { background: C.dark, ops: s._ops };
}
