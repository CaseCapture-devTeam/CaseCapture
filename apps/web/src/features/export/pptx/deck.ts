/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Slide builders — ported from the v1 prototype. They draw against a "target" that is either a real
 * PptxGenJS instance or the PDF recorder (same API subset), so PPTX and PDF share one layout.
 * All inputs come from the DeckContext; there are no globals.
 */
import { justifyKey, type Tag } from '@/domain/types';
import { beforeAfterPhotos, catPhotos, galleryPhotos, type DeckContext, type DeckPhoto } from '../context';
import { markColors, tokens } from '../looks/tokens';
import { slidePlan, type SlideEntry } from '../slidePlan';
import { planDisplayRows } from '../planRows';
import { fillLabel, presetAr } from '../labels';
import { CHIP_DASH, CHIP_SEP, JOURNEY_COLS, JOURNEY_FS, JOURNEY_TOP, STEPS_TABLE, planJourney, planSteps, type JourneyRow, type MarkKind } from '../journeyPlan';
import { TEAM_COLS, TEAM_FS, TEAM_MARGIN, TEAM_TOP, planTeam } from '../teamPlan';
import { JP_BOX, JP_COLS, planJourneyPhotos, planStepGallery } from '../journeyPhotoPlan';
import { FP_BOX, FP_CELL_W, FP_TEXT_W, planFindingPhotos } from '../findingPhotoPlan';
import { madeWithHost } from '../madeWith';
import { pageTitle, renderWidgetSlide, widgetPages } from '@/features/specialties/widgets/slides';

export const HLY = 'FFE873';
export const HLTX = '4A3B00';
/** Width ÷ height of the two-tone wordmark (viewBox 1216 × 338). */
const LOGO_RATIO = 1216 / 338;
const W = 13.333;
const H = 7.5;

type Slide = any;
type Target = any;

const dcol = (ctx: DeckContext, v: string) => ((ctx.C as any)[v] !== undefined ? (ctx.C as any)[v] : v);
const slideBg = (ctx: DeckContext) => dcol(ctx, ctx.D.bg);
export const thOpt = (ctx: DeckContext, extra?: object) =>
  Object.assign({ fill: { color: dcol(ctx, ctx.D.thFill) }, color: dcol(ctx, ctx.D.thText), bold: true, valign: 'middle' }, extra || {});
export const tblBorder = (ctx: DeckContext) => ({ type: 'solid', color: dcol(ctx, ctx.D.line), pt: ctx.D.lineW || 1 });
export { tokens };
const tk = (ctx: DeckContext) => tokens(ctx.C);
export const zfill = (ctx: DeckContext, r: number) => (ctx.D.zebra ? (r % 2 ? tk(ctx).page : dcol(ctx, ctx.D.soft)) : tk(ctx).page);
const isRec = (t: Target) => !!t.__rec;
const isAr = (ctx: DeckContext) => ctx.c.output.lang === 'ar';
const rtl = (ctx: DeckContext) => (isAr(ctx) ? { rtlMode: true } : {});

/** Fit an image inside a box preserving its aspect ratio, centred. Never stretches. */
export function fitImage(s: Slide, p: DeckPhoto, bx: number, by: number, bw: number, bh: number, inset = 0.06) {
  const iw = p.w && p.h ? p.w : bw;
  const ih = p.w && p.h ? p.h : bh;
  const availW = bw - 2 * inset;
  const availH = bh - 2 * inset;
  const scale = Math.min(availW / iw, availH / ih);
  const w = iw * scale;
  const h = ih * scale;
  s.addImage({ data: p.dataUrl, x: bx + (bw - w) / 2, y: by + (bh - h) / 2, w, h });
}

/** A picture in its frame: the design's frame colour and width (classic: the theme line, 1 pt) and its room around the picture when it sets one. */
function framedPhoto(ctx: DeckContext, s: Slide, p: DeckPhoto, x: number, y: number, w: number, h: number, opt: { inset?: number; radius?: number } = {}) {
  const D = ctx.D;
  s.addShape('roundRect', { x, y, w, h, rectRadius: opt.radius ?? 0.05, fill: { color: ctx.C.soft }, line: { color: dcol(ctx, D.frame ?? 'line'), width: D.frameW ?? 1 } });
  fitImage(s, p, x, y, w, h, D.inset ?? opt.inset ?? 0.06);
}

/** The slide number of the section being drawn (journal style prints "3. Title"); 0 = no number. Set by buildDeckSections around each entry. */
let SECTION_NO = 0;
/** "Figure N." counters, one per target, so the numbers run across the whole deck. */
const FIGURES = new WeakMap<object, { n: number }>();
function figureCaption(ctx: DeckContext, s: Slide, t: Target, label: string, x: number, y: number, w: number) {
  const f = FIGURES.get(t) ?? { n: 0 };
  FIGURES.set(t, f);
  f.n += 1;
  s.addText(`${ctx.L.figure} ${f.n}. ${label}`, { x, y, w, h: 0.3, fontSize: 11, italic: true, color: ctx.C.muted, align: 'center', valign: 'middle', ...rtl(ctx) });
}
const FIG_H = 0.34;

/** A box at least this wide (inches) is a body of text, not a title or a label: in a right-to-left deck it starts at the right edge. */
const WIDE_BOX = 10.5;

/** One text run (or table cell) option set for a right-to-left deck: the paragraph runs right to left. */
const rtlRun = (r: any) => (r && typeof r === 'object' ? { ...r, options: { rtlMode: true, ...(r.options || {}) } } : r);

/**
 * Right-to-left decks (Arabic): every text and table cell is a right-to-left paragraph, table cells and wide text blocks start at the
 * right edge, and a table runs from the right (its first column is the rightmost). Rich-text runs carry the flag on each run, because
 * PptxGenJS reads a paragraph's direction from its first run. Everything is applied here, once, so every slide builder (and the clinical
 * widget tables) gets it without knowing.
 */
function rtlText(t: any, o: any) {
  const opts: any = { rtlMode: true, ...(o || {}) };
  if (opts.align === 'left' && (opts.w || 0) >= WIDE_BOX) opts.align = 'right';
  return [Array.isArray(t) ? t.map(rtlRun) : t, opts];
}
function rtlTable(rows: any[][], o: any) {
  const startAlign = (a: unknown) => (a === undefined || a === 'left' ? 'right' : a);
  const cell = (c: any) => {
    const base = c && typeof c === 'object' && !Array.isArray(c) ? c : { text: c, options: {} };
    const text = Array.isArray(base.text) ? base.text.map(rtlRun) : base.text;
    return { ...base, text, options: { rtlMode: true, ...(base.options || {}), align: startAlign(base.options?.align ?? o?.align) } };
  };
  return [rows.map((r) => r.map(cell)), { ...(o || {}), rtlMode: true, align: startAlign(o?.align) }];
}

/** A journal deck is set in a serif face: every text and table of the slide gets it unless it names its own. */
function styled(ctx: DeckContext, s: Slide) {
  const face = ctx.look?.fontFace;
  const ar = isAr(ctx);
  if (!face && !ar) return s;
  const addText = s.addText.bind(s);
  const addTable = s.addTable.bind(s);
  s.addText = (t: any, o: any) => {
    const [text, opts] = ar ? rtlText(t, o) : [t, o];
    return addText(text, face ? { fontFace: face, ...(opts || {}) } : opts);
  };
  s.addTable = (r: any, o: any) => {
    const [rows, opts] = ar ? rtlTable(r, o) : [r, o];
    return addTable(rows, face ? { fontFace: face, ...(opts || {}) } : opts);
  };
  return s;
}
const faceOpt = (ctx: DeckContext) => (ctx.look?.fontFace ? { fontFace: ctx.look.fontFace } : {});

/** Key findings as coloured pills (flags red, others teal). Returns bottom Y. */
function drawPills(s: Slide, T: ReturnType<typeof tokens>, items: { text: string; flag: boolean }[], x: number, y: number, maxW: number, opt: { fontSize?: number; h?: number } = {}) {
  const fs = opt.fontSize || 12.5;
  const h = opt.h || 0.42;
  const gap = 0.12;
  const rowGap = 0.1;
  let cx = x;
  let cy = y;
  items.forEach((it) => {
    const label = (it.flag ? '⚑  ' : '') + it.text;
    let w = it.text.length * 0.088 + (it.flag ? 0.3 : 0) + 0.4;
    if (w > maxW) w = maxW;
    if (cx + w > x + maxW + 0.001) {
      cx = x;
      cy += h + rowGap;
    }
    const fill = it.flag ? 'FFE7E7' : T.pill;
    const line = it.flag ? 'F0A3A3' : T.pillLine;
    const col = it.flag ? 'C81E1E' : T.pillText;
    s.addShape('roundRect', { x: cx, y: cy, w, h, rectRadius: h / 2, fill: { color: fill }, line: { color: line, width: 1.25 } });
    s.addText(label, { x: cx, y: cy, w, h, align: 'center', valign: 'middle', fontSize: fs, bold: true, color: col });
    cx += w + gap;
  });
  return cy + h;
}

export function header(ctx: DeckContext, slide: Slide, rawTitle: string, right?: string) {
  const { C, D } = ctx;
  const title = SECTION_NO ? `${SECTION_NO}. ${rawTitle}` : rawTitle;
  const st = D.header || 'bar';
  if (st === 'rule') {
    slide.addText(title, { x: 0.5, y: 0.26, w: 9.2, h: 0.62, fontSize: D.titleFS || 26, bold: true, color: C.ink, align: 'left', valign: 'middle', ...rtl(ctx) });
    if (right) slide.addText(String(right).toUpperCase(), { x: 8.8, y: 0.34, w: 4.0, h: 0.46, fontSize: 12, bold: true, color: C.muted, align: 'right', valign: 'middle', charSpacing: 2 });
    slide.addShape('rect', { x: 0.5, y: 0.98, w: 12.33, h: 0.04, fill: { color: C.accent } });
    return;
  }
  if (st === 'band') {
    slide.addShape('roundRect', { x: 0.4, y: 0.26, w: 12.53, h: 0.86, rectRadius: 0.13, fill: { color: C.accentD } });
    slide.addText(title, { x: 0.8, y: 0.26, w: 8.6, h: 0.86, fontSize: D.titleFS || 22, bold: true, color: C.white, align: 'left', valign: 'middle', ...rtl(ctx) });
    if (right) slide.addText(right, { x: 9.2, y: 0.26, w: 3.55, h: 0.86, fontSize: 13, bold: true, color: C.accent2, align: 'right', valign: 'middle' });
    return;
  }
  const bh = D.barH || 0.9;
  slide.addShape('rect', { x: 0, y: 0, w: W, h: bh, fill: { color: C.dark } });
  slide.addShape('rect', { x: 0, y: 0, w: 0.18, h: bh, fill: { color: C.accent } });
  slide.addText(title, { x: 0.5, y: 0, w: 9, h: bh, fontSize: D.titleFS || 22, bold: true, color: C.white, align: 'left', valign: 'middle', ...rtl(ctx) });
  if (right) slide.addText(right, { x: 9.3, y: 0, w: 3.6, h: bh, fontSize: 14, bold: true, color: C.accent2, align: 'right', valign: 'middle' });
}

/* ---------- masters (locked branding) ---------- */
function capGeo() {
  const lh = 0.3, lw = lh * LOGO_RATIO, mR = 0.14, mB = 0.1;
  const lx = W - lw - mR, ly = H - lh - mB;
  const tw = 0.95, tx = lx - tw - 0.06;
  return { lh, lw, lx, ly, tw, tx };
}
/**
 * The small sign-up line ("Made with CaseCapture · casecapture.pro/register?src=file"): muted, 7.5 pt, one line. The words come from the
 * case's language; the address is printed without "https://" so it can be read (and typed) from paper. It is also a link in PowerPoint
 * (the colour stays the muted one: pptxgenjs asks PowerPoint to use the text colour, not the theme's blue). The PDF printer ignores links.
 */
function madeWithText(ctx: DeckContext, box: { x: number; y: number; w: number; h: number }, color: string, align: 'left' | 'center' | 'right') {
  const mw = ctx.madeWith!;
  return {
    text: {
      text: `${mw.line} · ${madeWithHost(mw.url)}`,
      options: { ...box, align, valign: 'middle', fontSize: 7.5, color, hyperlink: { url: mw.url, tooltip: mw.cta, _rId: MW_RID }, ...faceOpt(ctx), ...rtl(ctx) },
    },
  };
}
/**
 * PptxGenJS cannot link a text on a slide master by itself (it writes a link that points nowhere, and PowerPoint then offers to repair
 * the file). So the link's relationship is added by hand: the text names it (`_rId`), and this adds it to the master that was just defined.
 * Where the target has no masters to add it to (the PDF recorder, which ignores links anyway), the link is taken off instead.
 */
const MW_RID = 900;
const xmlAttr = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!);
function defineMaster(ctx: DeckContext, t: Target, def: { title: string; background: object; objects: any[] }) {
  const canLink = !!ctx.madeWith && !isRec(t) && Array.isArray(t.slideLayouts);
  const objects = canLink
    ? def.objects
    : def.objects.map((o) => {
        if (!o.text?.options?.hyperlink) return o;
        const { hyperlink: _link, ...options } = o.text.options;
        return { text: { ...o.text, options } };
      });
  t.defineSlideMaster({ ...def, objects });
  if (canLink && objects.some((o) => o.text?.options?.hyperlink)) {
    t.slideLayouts[t.slideLayouts.length - 1]._rels.push({ type: 'hyperlink', data: 'dummy', rId: MW_RID, Target: xmlAttr(ctx.madeWith!.url) });
  }
}
function capObjs(ctx: DeckContext) {
  const g = capGeo();
  const objs: any[] = [];
  const mark = ctx.look?.dark ? ctx.assets.capCard : ctx.assets.cap;
  // With the sign-up line the footer is shared out so that nothing overlaps: the clinic on the left (3 in), the trial watermark in the
  // middle (3.5 in), the line (3.9 in), then "Generated by" and the wordmark on the right.
  const mwRight = mark ? g.tx - 0.12 : W - 0.14;
  if (mark) {
    objs.push({ text: { text: ctx.L.generatedBy, options: { x: g.tx, y: g.ly, w: g.tw, h: g.lh, align: 'right', valign: 'middle', fontSize: 8, italic: true, color: ctx.C.muted, ...faceOpt(ctx), ...rtl(ctx) } } });
    objs.push({ image: { x: g.lx, y: g.ly, w: g.lw, h: g.lh, data: mark } });
  }
  if (ctx.madeWith) objs.push(madeWithText(ctx, { x: mwRight - 3.9, y: g.ly, w: 3.9, h: g.lh }, ctx.C.muted, 'right'));
  if (ctx.brand.clinic) objs.push({ text: { text: ctx.brand.clinic, options: { x: 0.4, y: g.ly, w: ctx.madeWith ? 3 : 5, h: g.lh, align: 'left', valign: 'middle', fontSize: 8.5, bold: true, color: ctx.C.muted, ...faceOpt(ctx), ...rtl(ctx) } } });
  if (ctx.watermark) objs.push({ text: { text: ctx.watermark, options: { x: ctx.madeWith ? 3.5 : 4.2, y: g.ly, w: ctx.madeWith ? 3.5 : 5, h: g.lh, align: 'center', valign: 'middle', fontSize: 8, color: ctx.C.muted, ...faceOpt(ctx), ...rtl(ctx) } } });
  return objs;
}
function ensureBaseMaster(ctx: DeckContext, t: Target) {
  if (t.__ccBase) return;
  t.__ccBase = true;
  defineMaster(ctx, t, { title: 'CCBASE', background: { color: 'FFFFFF' }, objects: capObjs(ctx) });
}
function coverGeo() {
  const HH = 1.8, ch = 0.62, cw = ch * LOGO_RATIO, cx = W - cw - 0.22, cy = (HH - ch) / 2;
  return { HH, ch, cw, cx, cy };
}
function coverChrome(ctx: DeckContext) {
  const { C, L } = ctx;
  const g = coverGeo();
  const objs: any[] = [
    { rect: { x: 0, y: 0, w: W, h: g.HH, fill: { color: C.dark } } },
    { rect: { x: 0, y: 0, w: 0.26, h: g.HH, fill: { color: C.accent } } },
  ];
  if (ctx.brand.logoDataUrl) {
    objs.push({ image: { x: g.cx + g.cw / 2 - 0.55, y: 0.18, w: 1.1, h: 1.1, data: ctx.brand.logoDataUrl, sizing: { type: 'contain', w: 1.1, h: 1.1 } } });
  } else if (ctx.assets.capCard) {
    objs.push({ text: { text: L.generatedBy, options: { x: g.cx, y: g.cy - 0.28, w: g.cw, h: 0.24, align: 'center', valign: 'middle', fontSize: 9, italic: true, color: C.headLo, ...rtl(ctx) } } });
    objs.push({ image: { x: g.cx, y: g.cy, w: g.cw, h: g.ch, data: ctx.assets.capCard } });
  }
  if (ctx.doctor)
    objs.push({ text: { text: `${L.presentedBy} ${ctx.doctor}`, options: { x: g.cx - 0.35, y: g.cy + g.ch + 0.03, w: g.cw + 0.7, h: 0.24, align: 'center', valign: 'middle', fontSize: 8.5, italic: true, color: C.headLo, ...faceOpt(ctx), ...rtl(ctx) } } });
  // The sign-up line sits under the wordmark (and under "Presented by"), centred on it. A clinic logo replaces the wordmark, so then the content slides carry it alone.
  if (ctx.madeWith && !ctx.brand.logoDataUrl) {
    const w = 3.6;
    const y = g.cy + g.ch + 0.03 + (ctx.doctor ? 0.25 : 0);
    objs.push(madeWithText(ctx, { x: Math.min(g.cx + g.cw / 2 - w / 2, W - w - 0.1), y, w, h: 0.22 }, C.headLo, 'center'));
  }
  return objs;
}
function ensureCoverMaster(ctx: DeckContext, t: Target) {
  if (t.__ccCover) return;
  t.__ccCover = true;
  defineMaster(ctx, t, { title: 'CCCOVER', background: { color: 'FFFFFF' }, objects: coverChrome(ctx) });
}
/** Replays master objects on a recorder slide (the PDF path isn't master-aware). */
function drawObjs(s: Slide, objs: any[]) {
  for (const o of objs) {
    if (o.rect) s.addShape('rect', o.rect);
    else if (o.text) s.addText(o.text.text, o.text.options);
    else if (o.image) s.addImage(o.image);
  }
}
export function footerBar(ctx: DeckContext, s: Slide) {
  if (s._ops) drawObjs(s, capObjs(ctx));
}
function baseSlide(ctx: DeckContext, t: Target) {
  const s = t.addSlide({ masterName: 'CCBASE' });
  s.background = { color: slideBg(ctx) };
  return styled(ctx, s);
}

/* ---------- slides ---------- */
function coverPhotos(ctx: DeckContext) {
  let sel = ctx.photos.filter((p) => p.cover);
  if (!sel.length) {
    const faceP = ctx.cats.filter((c) => c.kind === 'face').flatMap((c) => catPhotos(ctx, c.id));
    const intraP = ctx.cats.filter((c) => c.kind === 'intra').flatMap((c) => catPhotos(ctx, c.id));
    const lead = catPhotos(ctx, 'profile')[0] || faceP[0] || intraP[0];
    sel = [lead, ...faceP, ...intraP.slice(0, 3)].filter(Boolean) as DeckPhoto[];
    sel = sel.filter((p, i) => sel.indexOf(p) === i);
  }
  return sel.slice(0, 5);
}

function coverSlide(ctx: DeckContext, t: Target) {
  if (ctx.look?.patient) return patientCover(ctx, t);
  const { C, L, c } = ctx;
  const rec = isRec(t);
  if (!rec) ensureCoverMaster(ctx, t);
  const s = styled(ctx, rec ? t.addSlide() : t.addSlide({ masterName: 'CCCOVER' }));
  s.background = { color: slideBg(ctx) };
  const HH = coverGeo().HH;
  if (rec) drawObjs(s, coverChrome(ctx));
  const hero = ctx.photos.find((p) => p.id === c.heroId);
  let nameX = 0.55;
  let nameW = 6.4;
  if (hero) {
    const pw = 1.62, ph = HH - 0.4;
    s.addShape('roundRect', { x: 0.42, y: 0.2, w: pw, h: ph, rectRadius: 0.1, fill: { color: C.heroBox }, line: { color: C.accent2, width: 1.5 } });
    fitImage(s, hero, 0.42, 0.2, pw, ph, 0.05);
    nameX = 2.28;
    nameW = 4.65;
  }
  // The case-type chip only when a case type was chosen; none is invented for a case without one.
  const chipTxt = (c.casetype || '').trim().toUpperCase();
  if (chipTxt) {
    const chipW = Math.min(5.2, Math.max(1.7, chipTxt.length * 0.108 + 0.5));
    s.addShape('roundRect', { x: nameX, y: 0.2, w: chipW, h: 0.34, rectRadius: 0.17, fill: { color: C.accent } });
    s.addText(chipTxt, { x: nameX, y: 0.2, w: chipW, h: 0.34, align: 'center', valign: 'middle', fontSize: 11, bold: true, color: C.chipText, charSpacing: 1 });
  }
  const nm = c.patient.name || L.patientLabel;
  const nameFS = Math.min(32, Math.max(15, (nameW * 72) / (Math.max(nm.length, 1) * 0.6)));
  s.addText(nm, { x: nameX, y: 0.66, w: nameW, h: 0.56, fontSize: nameFS, bold: true, color: C.white, valign: 'middle', ...rtl(ctx) });
  const metaRuns: any[] = [];
  const push = (l: string, v: string) => {
    if (metaRuns.length) metaRuns.push({ text: '     •     ', options: { color: C.headLo } });
    metaRuns.push({ text: l, options: { color: C.headLo } });
    metaRuns.push({ text: v, options: { bold: true, color: C.headHi } });
  };
  if (ctx.ageStr) push(L.age, ctx.ageStr);
  if (c.patient.dob) push(L.dob, c.patient.dob);
  if (c.patient.gender) push(L.gender, c.patient.gender);
  if (metaRuns.length) s.addText(metaRuns, { x: nameX + 0.03, y: 1.36, w: 6.9 - nameX, h: 0.3, fontSize: 13, valign: 'middle' });
  s.addShape('rect', { x: 7.05, y: 0.36, w: 0.02, h: HH - 0.72, fill: { color: '334155' } });
  const ccTop = (HH - 1.24) / 2;
  s.addText(L.chiefComplaint, { x: 7.4, y: ccTop, w: 3.25, h: 0.3, fontSize: 12, bold: true, color: C.accent2, charSpacing: 2 });
  s.addText(c.patient.cc ? `“${c.patient.cc}”` : '—', { x: 7.4, y: ccTop + 0.36, w: 3.25, h: 0.9, fontSize: 17, italic: true, color: C.white, valign: 'top', lineSpacingMultiple: 1.02, ...rtl(ctx) });

  const fitems = c.findings.filter((f) => f.text);
  const fY = HH + 0.04;
  s.addText(L.keyFindings, { x: 0.5, y: fY, w: 3, h: 0.26, fontSize: 11.5, bold: true, color: C.accentD, charSpacing: 1 });
  s.addShape('rect', { x: 0.52, y: fY + 0.26, w: 0.55, h: 0.03, fill: { color: C.accent } });
  let findBottom = fY + 0.38;
  if (fitems.length) findBottom = drawPills(s, tk(ctx), fitems, 0.5, fY + 0.4, 12.4, { fontSize: 12.5, h: 0.42 });

  const stripY = Math.max(fY + 0.86, findBottom + 0.16);
  const stripH = 4.24 - stripY;
  const strip = coverPhotos(ctx);
  if (strip.length && stripH > 0.4) {
    const gap = 0.16, x0 = 0.5, totalW = 12.33;
    const cw = (totalW - gap * (strip.length - 1)) / strip.length;
    strip.forEach((p, i) => {
      const x = x0 + i * (cw + gap);
      framedPhoto(ctx, s, p, x, stripY, cw, stripH, { inset: 0.06 });
    });
  } else if (stripH > 0.4) {
    s.addShape('roundRect', { x: 0.5, y: stripY, w: 12.33, h: stripH, rectRadius: 0.05, fill: { color: C.soft }, line: { color: C.line, width: 1 } });
    s.addText(L.addPhotos, { x: 0.5, y: stripY, w: 12.33, h: stripH, align: 'center', valign: 'middle', color: C.muted, fontSize: 13 });
  }

  const botY = 4.34, botH = 2.86;
  const plX = 0.4, plW = 6.5;
  s.addText(presetAr(ctx.sp.titles.problem || L.problemList, c.output.lang).toUpperCase(), { x: plX, y: botY, w: plW, h: 0.3, fontSize: 12, bold: true, color: C.accentD, charSpacing: 1 });
  s.addShape('rect', { x: plX + 0.02, y: botY + 0.28, w: 0.55, h: 0.03, fill: { color: C.accent } });
  const cols = ctx.problemCols.filter((col) => col.items.length);
  // the findings that are not problems: one quiet line under the problem list (it takes its height from the table)
  const notedH = ctx.noted?.length ? 0.3 : 0;
  const plH = botH - notedH;
  if (cols.length) {
    const head = cols.map((col) => ({ text: col.name, options: thOpt(ctx, { fontSize: 10.5, align: 'center' }) }));
    const maxR = Math.max(...cols.map((col) => col.items.length));
    const plfs = Math.max(6.5, Math.min(9.5, (((plH - 0.34) / (maxR + 1)) * 72) / 1.5));
    const body: any[] = [];
    for (let r = 0; r < maxR; r++)
      body.push(cols.map((col) => {
        const it = col.items[r];
        return { text: it ? '• ' + it.text : '', options: { fontSize: plfs, color: it && it.hl ? HLTX : tk(ctx).body, valign: 'middle', fill: { color: it && it.hl ? HLY : zfill(ctx, r) } } };
      }));
    s.addTable([head, ...body], { x: plX, y: botY + 0.34, w: plW, colW: Array(cols.length).fill(plW / cols.length), border: tblBorder(ctx), rowH: (plH - 0.34) / (maxR + 1), valign: 'middle', align: 'left', margin: 3 });
  } else {
    s.addText('—', { x: plX, y: botY + 0.34, w: plW, h: 0.5, color: C.muted, fontSize: 12 });
  }
  if (notedH) notedLine(ctx, s, plX, botY + botH - notedH + 0.02, plW, notedH - 0.04, 8.5);
  const tsX = 7.15, tsW = 5.78;
  s.addText(presetAr(ctx.sp.titles.steps || L.treatmentSteps, c.output.lang).toUpperCase(), { x: tsX, y: botY, w: tsW, h: 0.3, fontSize: 12, bold: true, color: C.accentD, charSpacing: 1 });
  s.addShape('rect', { x: tsX + 0.02, y: botY + 0.28, w: 0.55, h: 0.03, fill: { color: C.accent } });
  const phases = coverSteps(ctx);
  if (phases.length) {
    const availH = botH - 0.34;
    const totItems = phases.reduce((a, p) => a + p.items.length, 0);
    const fs = Math.max(6.5, Math.min(11, (availH * 72) / (1.34 * Math.max(totItems, 3))));
    const rawH = phases.map((p) => Math.max(0.34, p.items.length));
    const sumH = rawH.reduce((a, b) => a + b, 0);
    const rowHs = rawH.map((v) => (availH * v) / sumH);
    const rows = phases.map((p, i) => [
      { text: p.label, options: { bold: true, color: tk(ctx).onPhase, fill: { color: phaseColor(ctx, i) }, fontSize: Math.min(12, fs + 1), align: 'center', valign: 'middle' } },
      { text: runs(p.items, tk(ctx).body, fs), options: { fontSize: fs, valign: 'middle', fill: { color: tk(ctx).page } } },
    ]);
    s.addTable(rows, { x: tsX, y: botY + 0.34, w: tsW, colW: [1.5, tsW - 1.5], border: tblBorder(ctx), rowH: rowHs, valign: 'middle', align: 'left', margin: 4 });
  } else {
    s.addText('—', { x: tsX, y: botY + 0.34, w: tsW, h: 0.5, color: C.muted, fontSize: 12 });
  }
  if (ctx.watermark) s.addText(ctx.watermark, { x: 4.2, y: H - 0.35, w: 5, h: 0.25, align: 'center', fontSize: 8, color: C.muted });
}

/** The fill of the i-th treatment phase: the look's three phase colours, cycling, so a fourth stage (or a tenth) still gets a colour. */
const phaseColor = (ctx: DeckContext, i: number) => tk(ctx).phase[i % 3];

/** The most step lines the cover's small table holds at its smallest size (6.5 pt); beyond it each phase keeps its share and says "+N more". */
const COVER_STEP_LINES = 20;
/** The phases of the cover's small steps table: every phase with a step, trimmed only when the table could not hold them. */
function coverSteps(ctx: DeckContext) {
  const phases = ctx.phases.filter((p) => p.items.length);
  const total = phases.reduce((a, p) => a + p.items.length, 0);
  if (total <= COVER_STEP_LINES) return phases;
  return phases.map((p) => {
    const keep = Math.max(1, Math.floor((p.items.length * COVER_STEP_LINES) / total));
    if (keep >= p.items.length) return p;
    return { ...p, items: [...p.items.slice(0, keep), { text: fillLabel(ctx.L.more, { n: p.items.length - keep }), hl: false }] };
  });
}

const runs = (items: Tag[], body: string, fs?: number) =>
  items.map((it) => ({ text: '• ' + it.text, options: Object.assign({ breakLine: true, color: it.hl ? HLTX : body }, fs ? { fontSize: fs } : {}, it.hl ? { highlight: HLY } : {}) }));

function notesSlides(ctx: DeckContext, t: Target, title: string) {
  const { c, C, L } = ctx;
  const n = Math.max(4, Math.min(60, c.notes.rows || 12));
  const PER = 6;
  const pages = Math.ceil(n / PER);
  const total = 11.95;
  const cols: { k: string; t: string; w: number }[] = [{ k: 'visit', t: L.visit, w: 0.95 }];
  if (c.notes.date !== false) cols.push({ k: 'date', t: L.date, w: 1.6 });
  if (c.notes.wire) cols.push({ k: 'wire', t: L.wire, w: 2.8 });
  cols.push({ k: 'notes', t: L.notesCol, w: 0 });
  if (c.notes.next !== false) cols.push({ k: 'next', t: L.nextVisit, w: 1.6 });
  const fixed = cols.reduce((a, x) => a + x.w, 0);
  cols.find((x) => x.w === 0)!.w = total - fixed;
  const colW = cols.map((x) => x.w);
  for (let pg = 0; pg < pages; pg++) {
    const s = baseSlide(ctx, t);
    header(ctx, s, title + (pages > 1 ? `  (${pg + 1}/${pages})` : ''), c.patient.name || '');
    const start = pg * PER;
    const end = Math.min(start + PER, n);
    const head = cols.map((x) => ({ text: x.t, options: thOpt(ctx, { fontSize: 13, align: 'center' }) }));
    const body: any[] = [];
    for (let r = start; r < end; r++)
      body.push(cols.map((x) => ({ text: x.k === 'visit' ? String(r + 1) : '', options: { fontSize: 14, bold: x.k === 'visit', color: x.k === 'visit' ? C.accentD : tk(ctx).body, align: x.k === 'visit' ? 'center' : 'left', valign: 'middle', fill: { color: zfill(ctx, r) } } })));
    const y = 1.1, h = H - y - 0.72;
    s.addTable([head, ...body], { x: 0.4, y, w: total, colW, border: tblBorder(ctx), rowH: h / (end - start + 1), valign: 'middle', align: 'left', margin: 8 });
    footerBar(ctx, s);
  }
}

function recGeo(ctx: DeckContext) {
  const cols = 3, rows = 2, gx = 0.4, gy = 1.2, gw = W - 0.8, gh = H - 1.2 - 0.95, gap = 0.2;
  const cw = (gw - gap * (cols - 1)) / cols, ch = (gh - gap * (rows - 1)) / rows;
  return ctx.L.recLabels.map((lb, i) => {
    const r = Math.floor(i / cols), c = i % cols;
    return { lb, x: gx + c * (cw + gap), y: gy + r * (ch + gap), w: cw, h: ch };
  });
}
function ensurePicMaster(ctx: DeckContext, t: Target) {
  if (t.__picMaster) return;
  t.__picMaster = true;
  const objs: any[] = recGeo(ctx).map((g, i) => ({
    placeholder: {
      options: { name: 'pic' + i, type: 'image', idx: 100 + i, x: g.x, y: g.y, w: g.w, h: g.h, fill: { color: ctx.C.soft }, line: { color: tokens(ctx.C).dash, width: 1.5, dashType: 'dash' }, align: 'center', valign: 'middle', color: tokens(ctx.C).dashText, fontSize: 14, bold: true },
      text: g.lb + '\n' + ctx.L.clickToAddPhoto,
    },
  }));
  capObjs(ctx).forEach((o) => objs.push(o));
  defineMaster(ctx, t, { title: 'PICGRID5', background: { color: 'FFFFFF' }, objects: objs });
}
function recordSlide(ctx: DeckContext, t: Target, title: string, catId: string, caption: string) {
  const pics = catPhotos(ctx, catId);
  if (pics.length) return photoGridSlide(ctx, t, pics, title);
  if (isRec(t)) {
    const s = baseSlide(ctx, t);
    header(ctx, s, title, ctx.c.patient.name || '');
    recGeo(ctx).forEach((g) => {
      s.addShape('roundRect', { x: g.x, y: g.y, w: g.w, h: g.h, rectRadius: 0.06, fill: { color: ctx.C.soft }, line: { color: tk(ctx).dash, width: 1.5, dashType: 'dash' } });
      s.addText(g.lb, { x: g.x, y: g.y + g.h / 2 - 0.2, w: g.w, h: 0.4, align: 'center', color: tk(ctx).dashText, fontSize: 15, bold: true });
    });
    s.addText(caption, { x: 0.4, y: H - 0.82, w: 12.5, h: 0.3, align: 'center', color: ctx.C.muted, fontSize: 12, italic: true });
    footerBar(ctx, s);
    return;
  }
  ensurePicMaster(ctx, t);
  const s = styled(ctx, t.addSlide({ masterName: 'PICGRID5' }));
  header(ctx, s, title, ctx.c.patient.name || '');
  s.addText(`${caption}   ${ctx.L.clickToAdd}`, { x: 0.4, y: H - 0.82, w: 12.5, h: 0.3, align: 'center', color: ctx.C.muted, fontSize: 12, italic: true });
}

function photoGridSlide(ctx: DeckContext, t: Target, items: DeckPhoto[], title: string) {
  if (items.length === 1) return singlePhotoSlide(ctx, t, items[0], title);
  const capH = ctx.look?.journal ? FIG_H : 0;
  const s = baseSlide(ctx, t);
  header(ctx, s, title, ctx.c.patient.name || '');
  const n = items.length;
  let cols = Math.ceil(Math.sqrt(n));
  if (n <= 3) cols = n;
  if (n === 4) cols = 2;
  if (n === 5 || n === 6) cols = 3;
  const rows = Math.ceil(n / cols);
  const gx = 0.4, gy = 1.15, gw = 11.95, gh = H - gy - 0.72, gap = 0.16;
  const cw = (gw - gap * (cols - 1)) / cols, ch = (gh - gap * (rows - 1)) / rows;
  items.forEach((p, i) => {
    const r = Math.floor(i / cols), c = i % cols;
    const x = gx + c * (cw + gap), y = gy + r * (ch + gap);
    framedPhoto(ctx, s, p, x, y, cw, ch - capH, { inset: 0.07 });
    if (capH) figureCaption(ctx, s, t, title, x, y + ch - capH + 0.02, cw);
  });
  footerBar(ctx, s);
}

function singlePhotoSlide(ctx: DeckContext, t: Target, p: DeckPhoto, title: string) {
  const s = baseSlide(ctx, t);
  header(ctx, s, title, ctx.c.patient.name || '');
  const capH = ctx.look?.journal ? FIG_H : 0;
  const y = 1.15, h = H - y - 0.72 - capH, w = 11.85, x = 0.5;
  framedPhoto(ctx, s, p, x, y, w, h, { inset: 0.12 });
  if (capH) figureCaption(ctx, s, t, title, x, y + h + 0.02, w);
  footerBar(ctx, s);
}

function problemSlide(ctx: DeckContext, t: Target, title: string) {
  const s = baseSlide(ctx, t);
  header(ctx, s, title, ctx.c.casetype);
  const heads = ctx.problemCols.filter((col) => col.items.length);
  const noted = ctx.noted ?? [];
  if (!heads.length) {
    s.addText(ctx.L.noEntries, { x: 0.5, y: noted.length ? 1.6 : 3, w: 12, h: noted.length ? 0.6 : 1, align: 'center', color: ctx.C.muted, fontSize: 16 });
    if (noted.length) notedLine(ctx, s, 0.4, 2.5, 11.95, 1.4, 14, true);
    footerBar(ctx, s);
    return;
  }
  const headRow = heads.map((col) => ({ text: col.name, options: thOpt(ctx, { fontSize: 15, align: 'center' }) }));
  const maxR = Math.max(...heads.map((col) => col.items.length));
  const body: any[] = [];
  for (let r = 0; r < maxR; r++)
    body.push(heads.map((col) => {
      const it = col.items[r];
      return { text: it ? '•  ' + it.text : '', options: { fontSize: 13.5, color: it && it.hl ? HLTX : tk(ctx).body, valign: 'middle', fill: { color: it && it.hl ? HLY : zfill(ctx, r) } } };
    }));
  const y = 1.2, full = H - y - 0.72;
  // the findings that are not problems sit quietly under the table, which gives up that much height
  const h = noted.length ? full - 0.8 : full;
  s.addTable([headRow, ...body], { x: 0.4, y, w: 11.95, colW: Array(heads.length).fill(11.95 / heads.length), border: tblBorder(ctx), rowH: h / (maxR + 1), valign: 'middle', align: 'left', margin: 6 });
  if (noted.length) notedLine(ctx, s, 0.4, y + h + 0.1, 11.95, full - h - 0.1, 12.5, true);
  footerBar(ctx, s);
}

/** The findings that are not problems, as a quiet "Findings: a · b · c" (the heading bold and muted, the words muted): one line on the cover, a few on the problem slide. Too long is cut with "…". */
function notedLine(ctx: DeckContext, s: any, x: number, y: number, w: number, h: number, fontSize: number, wrap = false) {
  const words = (ctx.noted ?? []).map((t) => t.text).join('  ·  ');
  const max = wrap ? 400 : 110;
  const body = words.length > max ? `${words.slice(0, max - 1).trimEnd()}…` : words;
  s.addText(
    [
      { text: `${ctx.L.findingsNoted}:  `, options: { bold: true, color: ctx.C.muted } },
      { text: body, options: { color: ctx.C.muted } },
    ],
    { x, y, w, h, fontSize, valign: wrap ? 'top' : 'middle', ...rtl(ctx) },
  );
}

function planSlide(ctx: DeckContext, t: Target, title: string) {
  const { C } = ctx;
  const s = baseSlide(ctx, t);
  header(ctx, s, title, ctx.c.casetype);
  const rows = planDisplayRows(ctx.c, ctx.L.caseType).map((r) => {
    const vals = r.values;
    const valCell = vals.length > 1
      ? { text: vals.map((v) => ({ text: '• ' + v, options: { breakLine: true } })), options: { color: tk(ctx).body, fontSize: 15, valign: 'middle' } }
      : { text: vals[0] || '—', options: { color: tk(ctx).body, fontSize: 16, valign: 'middle' } };
    return [{ text: r.label, options: { bold: true, color: C.ink, fill: { color: C.soft }, fontSize: 16, valign: 'middle' } }, valCell];
  });
  if (rows.length) {
    const y = 1.3, h = H - y - 0.72;
    s.addTable(rows, { x: 0.6, y, w: 11.75, colW: [3.6, 11.75 - 3.6], border: tblBorder(ctx), rowH: h / rows.length, valign: 'middle', align: 'left', margin: 8 });
  }
  footerBar(ctx, s);
}

function justifySlide(ctx: DeckContext, t: Target, title: string) {
  const { C, L } = ctx;
  const data: [string, string, string][] = [];
  ctx.c.plan.filter((r) => r.label.trim()).forEach((r) =>
    r.values.filter((v) => v.trim()).forEach((v) => data.push([r.label.trim(), v.trim(), ctx.c.justify[justifyKey(r.label.trim(), v.trim())] || ''])),
  );
  if (!data.some((d) => d[2])) return;
  const s = baseSlide(ctx, t);
  header(ctx, s, title, ctx.c.casetype);
  const head = [L.item, L.choice, L.why].map((x) => ({ text: x, options: thOpt(ctx, { fontSize: 14, align: 'left' }) }));
  const body = data.map((d, i) => [
    { text: d[0], options: { bold: true, color: C.ink, fill: { color: C.soft }, fontSize: 14, valign: 'middle' } },
    { text: d[1], options: { bold: true, color: C.accentD, fontSize: 14, valign: 'middle' } },
    { text: d[2] || '—', options: { color: tk(ctx).body, fontSize: 13.5, valign: 'middle', fill: { color: zfill(ctx, i) } } },
  ]);
  const y = 1.25, h = H - y - 0.72;
  s.addTable([head, ...body], { x: 0.4, y, w: 11.95, colW: [2.8, 3.0, 11.95 - 5.8], border: tblBorder(ctx), rowH: h / (data.length + 1), valign: 'middle', align: 'left', margin: 8 });
  footerBar(ctx, s);
}

function stepsSlide(ctx: DeckContext, t: Target, title: string) {
  const pages = planSteps(ctx);
  // A case whose phases all fit is one slide drawn exactly as it always was; more than fits is drawn smaller, then split over slides.
  (pages.length ? pages : [null]).forEach((page, n, all) => {
    const s = baseSlide(ctx, t);
    header(ctx, s, title + (all.length > 1 ? ` (${n + 1}/${all.length})` : ''));
    const rows = (page?.phases ?? []).map(({ phase: p, index: i }) => [
      { text: p.label, options: { bold: true, color: tk(ctx).onPhase, fill: { color: phaseColor(ctx, i) }, fontSize: page!.labelFs, align: 'center', valign: 'middle' } },
      { text: runs(p.items, tk(ctx).body, page!.fs === STEPS_TABLE.fs ? undefined : page!.fs), options: { fontSize: page!.fs, valign: 'middle', fill: { color: tk(ctx).page } } },
    ]);
    const tableW = STEPS_TABLE.wide;
    const y = STEPS_TABLE.y, h = H - y - 0.72;
    if (rows.length) s.addTable(rows, { x: 0.6, y, w: tableW, colW: [STEPS_TABLE.labelW, tableW - STEPS_TABLE.labelW], border: tblBorder(ctx), rowH: page!.rowH ?? h / rows.length, valign: 'middle', align: 'left', margin: STEPS_TABLE.margin });
    footerBar(ctx, s);
  });
}

/* ---------- patient-friendly slides ---------- */

/** Cover of the patient-friendly deck: a big picture, the name in large type, the doctor and the clinic. No clinical words. */
function patientCover(ctx: DeckContext, t: Target) {
  const { C, L, c } = ctx;
  const s = baseSlide(ctx, t);
  const ba = beforeAfterPhotos(ctx);
  const lead = ctx.photos.find((p) => p.id === c.heroId) ?? ctx.photos.find((p) => p.cover) ?? ba.after[0] ?? ba.before[0];
  s.addShape('rect', { x: 0, y: 0, w: W, h: 0.22, fill: { color: C.accent } });
  const px = 0.6, py = 0.7, pw = 6.1, ph = 5.9;
  if (lead) framedPhoto(ctx, s, lead, px, py, pw, ph, { inset: 0.05, radius: 0.12 });
  else {
    s.addShape('roundRect', { x: px, y: py, w: pw, h: ph, rectRadius: 0.12, fill: { color: C.soft }, line: { color: tk(ctx).dash, width: 1.5, dashType: 'dash' } });
    s.addText(L.addPhotos, { x: px, y: py, w: pw, h: ph, align: 'center', valign: 'middle', fontSize: 16, color: C.muted });
  }
  const tx = 7.25, tw = W - tx - 0.6;
  s.addText(L.yourSmile.toUpperCase(), { x: tx, y: 1.5, w: tw, h: 0.4, fontSize: 14, bold: true, color: C.accentD, charSpacing: 3, valign: 'middle', ...rtl(ctx) });
  s.addShape('rect', { x: tx + 0.02, y: 1.95, w: 0.9, h: 0.06, fill: { color: C.accent } });
  const nm = c.patient.name || L.yourSmile;
  const nameFS = Math.min(46, Math.max(24, (tw * 72) / (Math.max(nm.length, 1) * 0.58)));
  s.addText(nm, { x: tx, y: 2.2, w: tw, h: 1.5, fontSize: nameFS, bold: true, color: C.ink, valign: 'top', ...rtl(ctx) });
  let y = 4.1;
  if (ctx.doctor) {
    s.addText(`${L.presentedBy} ${ctx.doctor}`, { x: tx, y, w: tw, h: 0.45, fontSize: 18, color: tk(ctx).body, valign: 'middle', ...rtl(ctx) });
    y += 0.55;
  }
  if (ctx.brand.clinic) s.addText(ctx.brand.clinic, { x: tx, y, w: tw, h: 0.45, fontSize: 18, bold: true, color: C.accentD, valign: 'middle', ...rtl(ctx) });
  if (ctx.brand.logoDataUrl) s.addImage({ data: ctx.brand.logoDataUrl, x: W - 0.6 - 1.2, y: H - 0.5 - 1.2, w: 1.2, h: 1.2, sizing: { type: 'contain', w: 1.2, h: 1.2 } });
  footerBar(ctx, s);
}

/** "Before" / "After": one big picture, or two side by side, and nothing else. */
function beforeAfterSlide(ctx: DeckContext, t: Target, title: string, photos: DeckPhoto[]) {
  const s = baseSlide(ctx, t);
  header(ctx, s, title);
  const shown = photos.slice(0, 2);
  const y = 1.25, h = H - y - 0.72;
  if (!shown.length) {
    s.addText(ctx.L.noPhotoYet, { x: 0.5, y, w: 12.33, h, align: 'center', valign: 'middle', fontSize: 20, color: ctx.C.muted, ...rtl(ctx) });
  } else if (shown.length === 1) {
    framedPhoto(ctx, s, shown[0], 0.6, y, 12.13, h, { inset: 0.05, radius: 0.1 });
  } else {
    const gap = 0.25, w = (12.13 - gap) / 2;
    shown.forEach((p, i) => framedPhoto(ctx, s, p, 0.6 + i * (w + gap), y, w, h, { inset: 0.05, radius: 0.1 }));
  }
  footerBar(ctx, s);
}

/** "What we did": the treatment steps as a short bulleted list in large type. */
export function patientSteps(ctx: DeckContext): string[] {
  return patientStepsView(ctx).map((x) => x.text);
}
/**
 * The same list with what the journey knows about each step: done steps are flagged (the story pictures put a tick before them), and a step the
 * dentist skipped is left out (it did not happen). A case without a started journey is exactly the first eight steps, as before.
 */
export function patientStepsView(ctx: DeckContext): { text: string; done: boolean }[] {
  return ctx.phases
    .flatMap((p) =>
      p.items.map((it, i) => {
        const status = p.steps?.[i]?.status;
        return { text: it.text, done: status === 'done', skipped: status === 'skipped' };
      }),
    )
    .filter((x) => x.text.trim() && !x.skipped)
    .slice(0, 8)
    .map(({ text, done }) => ({ text, done }));
}
function patientStepsSlide(ctx: DeckContext, t: Target, title: string) {
  const { C } = ctx;
  const s = baseSlide(ctx, t);
  header(ctx, s, title);
  const items = patientSteps(ctx);
  const fs = items.length <= 4 ? 28 : items.length <= 6 ? 24 : 21;
  const y = 1.4, h = H - y - 0.9;
  s.addShape('roundRect', { x: 0.7, y, w: 11.93, h, rectRadius: 0.12, fill: { color: C.soft }, line: { color: C.line, width: 1 } });
  if (items.length) {
    const runsOut = items.map((x) => ({ text: '•  ' + x, options: { breakLine: true, color: tk(ctx).body, fontSize: fs } }));
    s.addText(runsOut, { x: 1.2, y: y + 0.2, w: 10.9, h: h - 0.4, fontSize: fs, valign: 'middle', align: 'left', lineSpacingMultiple: 1.25, ...rtl(ctx) });
  } else {
    s.addText(ctx.L.noEntries, { x: 0.7, y, w: 11.93, h, align: 'center', valign: 'middle', fontSize: 18, color: C.muted });
  }
  footerBar(ctx, s);
}

/* ---------- treatment journey ---------- */

/** A left-to-right x (and width) as it is drawn: the whole layout mirrors in an Arabic deck (marks on the right). */
const mx = (ctx: DeckContext, x: number, w = 0) => (isAr(ctx) ? W - x - w : x);

/**
 * One status mark, drawn with shapes only (no font glyph, nothing that can be missing): a filled disc with a tick (done), a ring with a dot
 * (now), an empty ring (still to come), a muted disc with a dash (skipped). The word beside it says the same, so colour is never the only cue.
 * The tick's second stroke rises to the right, which the shape engine draws with a vertical flip (`flipV`).
 */
function journeyMark(ctx: DeckContext, s: Slide, kind: MarkKind, cx: number, top: number, d: number, i: number) {
  const x = cx - d / 2;
  const bg = slideBg(ctx);
  const { fill: col, tick } = markColors(ctx.C, bg, i);
  if (kind === 'done') {
    s.addShape('ellipse', { x, y: top, w: d, h: d, fill: { color: col }, line: { color: col, width: 1 } });
    s.addShape('line', { x: x + 0.27 * d, y: top + 0.52 * d, w: 0.17 * d, h: 0.17 * d, line: { color: tick, width: 2.25 } });
    s.addShape('line', { x: x + 0.44 * d, y: top + 0.33 * d, w: 0.31 * d, h: 0.36 * d, flipV: true, line: { color: tick, width: 2.25 } });
  } else if (kind === 'now') {
    s.addShape('ellipse', { x, y: top, w: d, h: d, fill: { color: bg }, line: { color: col, width: 3 } });
    s.addShape('ellipse', { x: x + 0.3 * d, y: top + 0.3 * d, w: 0.4 * d, h: 0.4 * d, fill: { color: col }, line: { color: col, width: 1 } });
  } else if (kind === 'next') {
    s.addShape('ellipse', { x, y: top, w: d, h: d, fill: { color: bg }, line: { color: ctx.C.muted, width: 1.75 } });
  } else {
    s.addShape('ellipse', { x, y: top, w: d, h: d, fill: { color: ctx.C.muted }, line: { color: ctx.C.muted, width: 1 } });
    s.addShape('line', { x: x + 0.28 * d, y: top + 0.5 * d, w: 0.44 * d, h: 0, line: { color: bg, width: 2.25 } });
  }
}

/** The runs of one row's steps: the step, then " – " and its date or its word in muted type, steps apart by a bullet. */
function journeyStepRuns(ctx: DeckContext, row: JourneyRow, body: string) {
  const muted = ctx.C.muted;
  const out: any[] = [];
  row.chips.forEach((c, k) => {
    if (k) out.push({ text: CHIP_SEP, options: { color: muted } });
    out.push({ text: c.text, options: { color: c.status === 'skipped' ? muted : c.hl ? HLTX : body, ...(c.hl && c.status !== 'skipped' ? { highlight: HLY } : {}) } });
    if (c.suffix) out.push({ text: CHIP_DASH + c.suffix, options: { color: muted } });
  });
  if (row.more) out.push({ text: (row.chips.length ? CHIP_SEP : '') + row.more, options: { color: muted, italic: true } });
  return out.map((r) => ({ ...r, options: { ...r.options, fontSize: row.fs } }));
}

/**
 * The treatment journey: a timeline of the stages, one row each, joined by a line down the marks. Row sizes, the split over slides and the
 * cutting of long step lists are decided in `journeyPlan.ts` (the slide plan asks the same function how many slides there are).
 */
function journeySlides(ctx: DeckContext, t: Target, title: string) {
  const { C } = ctx;
  const T = tk(ctx);
  const align = isAr(ctx) ? 'right' : 'left';
  const cols = JOURNEY_COLS;
  let stageNo = 0;
  for (const page of planJourney(ctx)) {
    const s = baseSlide(ctx, t);
    header(ctx, s, title + (page.count > 1 ? ` (${page.index}/${page.count})` : ''));
    const d = Math.min(0.36, Math.max(0.26, page.rowH * 0.34));
    const markTop = (rowTop: number) => rowTop + 0.08;
    page.rows.forEach((row, r) => {
      const top = JOURNEY_TOP + r * page.rowH;
      const i = stageNo + r;
      if (row.mark === 'now') s.addShape('roundRect', { x: 0.4, y: top, w: W - 0.8, h: page.rowH - 0.06, rectRadius: 0.1, fill: { color: C.soft }, line: { color: C.soft, width: 0.5 } });
      // the line that joins this mark to the next one: solid once the stage is settled, dashed while it is still to come
      if (r < page.rows.length - 1) {
        const from = markTop(top) + d + 0.03;
        const to = markTop(top + page.rowH) - 0.03;
        const settled = row.mark === 'done' || row.mark === 'skipped';
        s.addShape('line', { x: mx(ctx, cols.markCx), y: from, w: 0, h: to - from, line: { color: settled ? markColors(C, slideBg(ctx), i).fill : T.dash, width: 2, ...(settled ? {} : { dashType: 'dash' }) } });
      }
      journeyMark(ctx, s, row.mark, mx(ctx, cols.markCx), markTop(top), d, i);
      const lines: any[] = [
        { text: row.title, options: { bold: true, fontSize: row.titleFs, color: C.ink, breakLine: true } },
        { text: `${row.word} · ${row.progress}`, options: { bold: true, fontSize: JOURNEY_FS.status, color: T.body, breakLine: !!row.owner } },
      ];
      if (row.owner) lines.push({ text: row.owner, options: { fontSize: JOURNEY_FS.status, color: C.muted } });
      s.addText(lines, { x: mx(ctx, cols.titleX, cols.titleW), y: top + 0.05, w: cols.titleW, h: page.rowH - 0.12, fontSize: row.titleFs, valign: 'top', align, ...rtl(ctx) });
      s.addText(journeyStepRuns(ctx, row, T.body), { x: mx(ctx, cols.stepsX, cols.stepsW), y: top + 0.05, w: cols.stepsW, h: page.rowH - 0.12, fontSize: row.fs, valign: 'top', align, ...rtl(ctx) });
    });
    stageNo += page.rows.length;
    footerBar(ctx, s);
  }
}

/* ---------- treatment team ---------- */

/**
 * The treatment team: one card per dentist (the lead first), each with a round avatar of initials, the name, "specialty · role" and the titles of the
 * stages they edit as small chips. Sizes, the split over slides and the cutting of long chip lists are decided in `teamPlan.ts` (the slide plan asks the
 * same function how many slides there are). A right-to-left deck mirrors every row.
 */
function teamSlides(ctx: DeckContext, t: Target, title: string) {
  const { C } = ctx;
  const T = tk(ctx);
  const bg = slideBg(ctx);
  const align = isAr(ctx) ? 'right' : 'left';
  const cols = TEAM_COLS;
  let n = 0;
  for (const page of planTeam(ctx)) {
    const s = baseSlide(ctx, t);
    header(ctx, s, title + (page.count > 1 ? ` (${page.index}/${page.count})` : ''));
    const d = Math.min(0.62, page.cardH - 0.2);
    page.rows.forEach((row, r) => {
      const top = TEAM_TOP + r * page.rowH;
      const i = n + r;
      s.addShape('roundRect', { x: TEAM_MARGIN, y: top, w: W - 2 * TEAM_MARGIN, h: page.cardH, rectRadius: 0.1, fill: { color: C.soft }, line: { color: C.soft, width: 0.5 } });
      // the avatar: the person's initials on a disc that stands out from the card (the same colours as the journey's marks)
      const { fill, tick } = markColors(C, bg, i);
      s.addShape('ellipse', { x: mx(ctx, cols.avatarCx, 0) - d / 2, y: top + (page.cardH - d) / 2, w: d, h: d, fill: { color: fill }, line: { color: fill, width: 1 } });
      s.addText(row.initials, { x: mx(ctx, cols.avatarCx, 0) - d / 2, y: top + (page.cardH - d) / 2, w: d, h: d, align: 'center', valign: 'middle', bold: true, fontSize: Math.round(d * 28), color: tick });
      const lines: any[] = [{ text: row.name, options: { bold: true, fontSize: row.nameFs, color: C.ink, breakLine: !!row.sub } }];
      if (row.sub) lines.push({ text: row.sub, options: { fontSize: TEAM_FS.sub, color: T.body } });
      s.addText(lines, { x: mx(ctx, cols.textX, cols.textW), y: top, w: cols.textW, h: page.cardH, fontSize: row.nameFs, valign: 'middle', align, ...rtl(ctx) });
      // the stage chips: outlined pills on the card, in the slide's body colour
      const y0 = top + (page.cardH - row.chipsH) / 2;
      row.chips.forEach((chip) => {
        const x = mx(ctx, cols.chipsX + chip.dx, chip.w);
        s.addShape('roundRect', { x, y: y0 + chip.dy, w: chip.w, h: row.chipH, rectRadius: row.chipH / 2, fill: { color: bg }, line: { color: fill, width: 1 } });
        s.addText(chip.text, { x, y: y0 + chip.dy, w: chip.w, h: row.chipH, align: 'center', valign: 'middle', fontSize: row.chipFs, color: chip.more ? C.muted : T.body, ...(chip.more ? { italic: true } : {}), ...rtl(ctx) });
      });
    });
    n += page.rows.length;
    footerBar(ctx, s);
  }
}

/* ---------- photos on the steps ---------- */

/**
 * The pictures the dentist put on treatment steps, step by step: up to six a slide, a before / after pair always side by side, each with its
 * caption ("Before · Bonding – 12 Oct"). Which picture goes where is decided in `journeyPhotoPlan.ts` (the slide plan asks the same function how
 * many slides there are). A right-to-left deck mirrors the rows: the first picture is on the right.
 */
function journeyPhotoSlides(ctx: DeckContext, t: Target, title: string) {
  const T = tk(ctx);
  const cellW = (JP_BOX.w - JP_BOX.gap * (JP_COLS - 1)) / JP_COLS;
  for (const page of planJourneyPhotos(ctx)) {
    const s = baseSlide(ctx, t);
    header(ctx, s, title + (page.count > 1 ? ` (${page.index}/${page.count})` : ''), page.stages);
    page.rows.forEach((row, r) => {
      const top = JP_BOX.y + r * (page.rowH + JP_BOX.gap);
      const rowW = row.cells.length * cellW + (row.cells.length - 1) * JP_BOX.gap;
      const x0 = JP_BOX.x + (JP_BOX.w - rowW) / 2;
      row.cells.forEach((cell, k) => {
        const x = mx(ctx, x0 + k * (cellW + JP_BOX.gap), cellW);
        framedPhoto(ctx, s, cell.photo, x, top, cellW, page.rowH - JP_BOX.capH, { inset: 0.07 });
        s.addText(cell.caption, { x, y: top + page.rowH - JP_BOX.capH + 0.03, w: cellW, h: JP_BOX.capH - 0.03, fontSize: JP_BOX.capFs, color: T.body, align: 'center', valign: 'top', ...rtl(ctx) });
      });
    });
    footerBar(ctx, s);
  }
}

/**
 * The findings of the diagnosis with their pictures: one card per finding (key findings first), its words (and its teeth) on the start side and its
 * pictures beside them, up to three a row; up to three rows a slide. Which finding goes where is decided in `findingPhotoPlan.ts` (the slide plan asks
 * the same function how many slides there are). A right-to-left deck mirrors every card: the words on the right, the first picture next to them.
 */
function findingPhotoSlides(ctx: DeckContext, t: Target, title: string) {
  const { C } = ctx;
  const T = tk(ctx);
  const align = isAr(ctx) ? 'right' : 'left';
  const picsX = FP_BOX.x + FP_BOX.inner + FP_BOX.textW + FP_BOX.textGap;
  for (const page of planFindingPhotos(ctx)) {
    const s = baseSlide(ctx, t);
    header(ctx, s, title + (page.count > 1 ? ` (${page.index}/${page.count})` : ''));
    let top = FP_BOX.y;
    page.blocks.forEach((block) => {
      const h = block.rows.length * page.rowH;
      s.addShape('roundRect', { x: mx(ctx, FP_BOX.x, FP_BOX.w), y: top, w: FP_BOX.w, h, rectRadius: 0.1, fill: { color: C.soft }, line: { color: block.isKey ? C.accent : C.soft, width: block.isKey ? 1.25 : 0.5 } });
      const subH = block.teeth ? FP_BOX.subH : 0;
      s.addText(block.text, { x: mx(ctx, FP_BOX.x + FP_BOX.inner, FP_TEXT_W), y: top + FP_BOX.pad, w: FP_TEXT_W, h: h - 2 * FP_BOX.pad - subH, fontSize: FP_BOX.textFs, bold: true, color: C.ink, valign: block.teeth ? 'bottom' : 'middle', align, ...rtl(ctx) });
      if (block.teeth) s.addText(block.teeth, { x: mx(ctx, FP_BOX.x + FP_BOX.inner, FP_TEXT_W), y: top + h - FP_BOX.pad - subH, w: FP_TEXT_W, h: subH, fontSize: FP_BOX.subFs, color: C.muted, valign: 'top', align, ...rtl(ctx) });
      block.rows.forEach((row, r) => {
        const rowTop = top + r * page.rowH;
        row.forEach((cell, k) => {
          const x = mx(ctx, picsX + k * (FP_CELL_W + FP_BOX.pad), FP_CELL_W);
          framedPhoto(ctx, s, cell.photo, x, rowTop + FP_BOX.pad, FP_CELL_W, page.rowH - 2 * FP_BOX.pad - FP_BOX.capH, { inset: 0.05 });
          if (cell.caption) s.addText(cell.caption, { x, y: rowTop + page.rowH - FP_BOX.pad - FP_BOX.capH, w: FP_CELL_W, h: FP_BOX.capH, fontSize: FP_BOX.capFs, color: T.body, align: 'center', valign: 'middle', ...rtl(ctx) });
        });
      });
      top += h + FP_BOX.gap;
    });
    footerBar(ctx, s);
  }
}

/** The step photos no step holds: ALL of them, up to six a slide (`planStepGallery`), drawn like any photo slide. */
function stepGallerySlides(ctx: DeckContext, t: Target, title: string) {
  const pages = planStepGallery(ctx.stepBucket);
  pages.forEach((items, n) => photoGridSlide(ctx, t, items, title + (pages.length > 1 ? ` (${n + 1}/${pages.length})` : '')));
}

/* ---------- journal: references ---------- */

/** The reference lines of the case, one per line (the dentist's own, or the placeholder lines to overwrite). */
export function referenceLines(ctx: DeckContext): string[] {
  const own = (ctx.c.references ?? []).map((x) => x.trim()).filter(Boolean);
  return own.length ? own : ctx.L.referencePlaceholders;
}
function referencesSlide(ctx: DeckContext, t: Target, title: string) {
  const s = baseSlide(ctx, t);
  header(ctx, s, title);
  const lines = referenceLines(ctx);
  const fs = lines.length > 12 ? 11 : lines.length > 8 ? 13 : 15;
  const runsOut = lines.map((x) => ({ text: x, options: { breakLine: true, color: tk(ctx).body, fontSize: fs } }));
  s.addText(runsOut, { x: 0.7, y: 1.3, w: 11.9, h: H - 1.3 - 0.9, fontSize: fs, valign: 'top', align: 'left', lineSpacingMultiple: 1.3, ...rtl(ctx) });
  footerBar(ctx, s);
}

/**
 * The closing slide with the QR code of the sign-up link: one slide at the very end of the deck, only when the file carries the "Made with CaseCapture" line (the QR code follows
 * that rule exactly: always on the free trial, the dentist's own switch on a paid plan). It is not one of the case's slides: it is not in the slide list and cannot be reordered or
 * hidden on its own. The code is black on white with its quiet zone (also on the dark looks, where the card stays white), 4.3 in (nearly 11 cm) wide, so a phone at the back of a
 * lecture room can read it; the three words and the address are under it. The footers of the other slides carry no code.
 */
export const CLOSING_QR = { card: 4.5, pad: 0.1, top: 0.55, captionY: 5.2, captionH: 0.7, lineY: 5.95, lineH: 0.4 };
function closingSlide(ctx: DeckContext, t: Target) {
  const q = ctx.closingQr!;
  const s = baseSlide(ctx, t);
  const k = CLOSING_QR;
  const x = (W - k.card) / 2;
  s.addShape('roundRect', { x, y: k.top, w: k.card, h: k.card, rectRadius: 0.16, fill: { color: 'FFFFFF' }, line: { color: dcol(ctx, ctx.D.line), width: 1 } });
  s.addImage({ data: q.png, x: x + k.pad, y: k.top + k.pad, w: k.card - 2 * k.pad, h: k.card - 2 * k.pad, altText: `${q.caption}: ${madeWithHost(q.url)}`, hyperlink: { url: q.url, tooltip: q.caption } });
  s.addText(q.caption, { x: 1.5, y: k.captionY, w: W - 3, h: k.captionH, align: 'center', valign: 'middle', fontSize: 30, bold: true, color: ctx.C.ink, ...faceOpt(ctx), ...rtl(ctx) });
  s.addText(`${q.line} · ${madeWithHost(q.url)}`, { x: 1.5, y: k.lineY, w: W - 3, h: k.lineH, align: 'center', valign: 'middle', fontSize: 14, color: ctx.C.muted, ...faceOpt(ctx), ...rtl(ctx) });
  footerBar(ctx, s);
}

function renderEntry(ctx: DeckContext, t: Target, e: SlideEntry) {
  switch (e.kind) {
    case 'cover': return coverSlide(ctx, t);
    case 'notes': return notesSlides(ctx, t, e.title);
    case 'photos': return e.ref === 'steps' ? stepGallerySlides(ctx, t, e.title) : photoGridSlide(ctx, t, galleryPhotos(ctx, e.ref!), e.title);
    case 'problem': return problemSlide(ctx, t, e.title);
    case 'plan': return planSlide(ctx, t, e.title);
    case 'justify': return justifySlide(ctx, t, e.title);
    case 'steps': return ctx.look?.patient ? patientStepsSlide(ctx, t, e.title) : stepsSlide(ctx, t, e.title);
    case 'journey': return journeySlides(ctx, t, e.title);
    case 'team': return teamSlides(ctx, t, e.title);
    case 'journeyPhotos': return journeyPhotoSlides(ctx, t, e.title);
    case 'findingPhotos': return findingPhotoSlides(ctx, t, e.title);
    case 'before': return beforeAfterSlide(ctx, t, e.title, beforeAfterPhotos(ctx).before);
    case 'after': return beforeAfterSlide(ctx, t, e.title, beforeAfterPhotos(ctx).after);
    case 'references': return referencesSlide(ctx, t, e.title);
    case 'record': return recordSlide(ctx, t, e.title, e.ref!, e.id === 'record:final' ? ctx.L.framesFinal : ctx.L.framesDuring);
    case 'widget': {
      // a widget makes one slide, or several (a slide per tooth, per site, per arch)
      // (worked out once for the entry, then each page is drawn)
      widgetPages(ctx, e.ref!).forEach((p) => {
        const s = baseSlide(ctx, t);
        header(ctx, s, pageTitle(e.title, p), ctx.c.patient.name || '');
        renderWidgetSlide(ctx, s, p);
        footerBar(ctx, s);
      });
      return;
    }
  }
}

/** Which physical slides of the target belong to one entry of the slide plan (a range into `target.slides`). */
export interface DeckSection {
  entry: SlideEntry;
  first: number;
  count: number;
}

/**
 * Build the deck against a target and report which slides each plan entry produced. With `includeHidden` the
 * hidden entries are drawn too (the review screen previews them dimmed); exports never pass it.
 */
export function buildDeckSections(ctx: DeckContext, t: Target, opts: { includeHidden?: boolean; only?: string[] } = {}): DeckSection[] {
  ensureBaseMaster(ctx, t);
  FIGURES.set(t, { n: 0 });
  const sections: DeckSection[] = [];
  const slideCount = () => (Array.isArray(t.slides) ? t.slides.length : 0);
  const plan = slidePlan(ctx);
  // Journal: sections after the cover are numbered 1, 2, 3... in the order they are shown (hidden ones take no number).
  const numbers = new Map<string, number>();
  if (ctx.look?.journal) {
    let n = 0;
    for (const e of plan) if (e.id !== 'cover' && !e.hidden) numbers.set(e.id, ++n);
  }
  for (const e of plan) {
    if (e.hidden && !opts.includeHidden) continue;
    // The style samples only draw the cover.
    if (opts.only && !opts.only.includes(e.id)) continue;
    const first = slideCount();
    SECTION_NO = numbers.get(e.id) ?? 0;
    try {
      renderEntry(ctx, t, e);
    } finally {
      SECTION_NO = 0;
    }
    sections.push({ entry: e, first, count: slideCount() - first });
  }
  // The QR closing slide: last, after every case slide (and after the hidden ones the review screen shows dimmed), never in the style samples.
  if (ctx.closingQr && !opts.only && sections.some((sec) => !sec.entry.hidden && sec.count > 0)) {
    const first = slideCount();
    closingSlide(ctx, t);
    const title = ctx.closingQr.caption;
    sections.push({ entry: { id: 'closing', kind: 'closing', title, defaultTitle: title, hidden: false, pages: 1 }, first, count: slideCount() - first });
  }
  return sections;
}

/** Build the whole deck against a target (real PptxGenJS or the PDF recorder). */
export function buildDeck(ctx: DeckContext, t: Target) {
  buildDeckSections(ctx, t);
}
