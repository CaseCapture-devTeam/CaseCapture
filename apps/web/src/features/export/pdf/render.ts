/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * PDF output: the deck builders draw into a recorder (same API subset as PptxGenJS), then the recorded
 * ops are rendered with pdf-lib as vector text + images, using the same layout numbers. Ported from v1.
 *
 * Text is set with the built-in Helvetica/Times (nothing embedded) and, only when a slide holds Arabic (or another
 * right-to-left script), with IBM Plex Sans Arabic embedded as a subset: the file is fetched on demand, the letters are
 * joined and ordered by the font engine (fontkit) and by the bidi pass in `bidiText.ts`. Nothing is ever dropped silently:
 * a character no font can draw is printed as "?" and reported in `warnings`.
 */
import { wrapParagraphs, wrapRuns } from '../layout/wrap';
import { hasRtlLetters, layoutLine, type BaseDir, type Coverage, type Piece, type Seg } from './bidiText';

export interface Recorder {
  __rec: true;
  slides: { background: { color: string }; _ops: any[] }[];
  defineLayout(): void;
  defineSlideMaster(): void;
  addSlide(): any;
}

/** Is this PowerPoint face name a serif one (the journal style's)? The PDF then uses Times, the preview a serif stack. */
export const isSerifFace = (face: unknown): boolean => /times|georgia|garamond|serif/i.test(String(face ?? '')) && !/sans/i.test(String(face ?? ''));

export function makeRecorder(): Recorder {
  const rec: Recorder = {
    __rec: true,
    slides: [],
    defineLayout() {},
    defineSlideMaster() {},
    addSlide() {
      const ops: any[] = [];
      const s = {
        background: { color: 'FFFFFF' },
        _ops: ops,
        addShape: (t: string, o: any) => ops.push(['shape', t, o]),
        addText: (t: any, o: any) => ops.push(['text', t, o]),
        addTable: (r: any, o: any) => ops.push(['table', r, o]),
        addImage: (o: any) => ops.push(['image', o]),
      };
      rec.slides.push(s);
      return s;
    },
  };
  return rec;
}

/** The two Arabic font files (public/fonts, made by scripts/gen-pdf-fonts.mjs). */
export type ArabicFontFile = 'plexar-400.ttf' | 'plexar-700.ttf';

export interface PdfOptions {
  /** Fetches an Arabic font file. Default: the app's own `/fonts/<file>` (precached by the service worker, so it also works offline). */
  loadFont?: (file: ArabicFontFile) => Promise<Uint8Array>;
}

/** What the dentist reads when the Arabic PDF could not be made because its font did not load. */
export const ARABIC_FONT_FAILED = 'The Arabic font for the PDF could not be loaded. Connect to the internet once and try again.';

export interface PdfResult {
  bytes: Uint8Array;
  /** Things that did not come out as drawn (a character no font has, a picture that could not be embedded, a failed op). Empty when all is well. */
  warnings: string[];
  /** The Arabic font was needed but could not be loaded (no internet the first time): the Arabic text came out as "?". */
  arabicFontFailed?: boolean;
}

async function defaultLoadFont(file: ArabicFontFile): Promise<Uint8Array> {
  const base = (import.meta as any).env?.BASE_URL ?? '/';
  const res = await fetch(`${base}fonts/${file}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

/** Which Arabic weights does this deck need? Only slides with right-to-left letters make the fonts load at all. */
export function arabicWeightsNeeded(rec: Pick<Recorder, 'slides'>): { regular: boolean; bold: boolean } {
  const need = { regular: false, bold: false };
  const mark = (text: unknown, bold: unknown) => {
    if (typeof text === 'string' && hasRtlLetters(text)) need[bold ? 'bold' : 'regular'] = true;
  };
  const runs = (r: any, bold: unknown) => {
    if (Array.isArray(r)) r.forEach((x) => mark(x?.text, x?.options?.bold ?? bold));
    else mark(r == null ? '' : String(r), bold);
  };
  for (const s of rec.slides)
    for (const op of s._ops) {
      if (op[0] === 'text') runs(op[1], op[2]?.bold);
      else if (op[0] === 'table') for (const row of op[1] ?? []) for (const cell of row ?? []) runs(cell?.text, cell?.options?.bold);
    }
  return need;
}

export async function renderPdf(rec: Recorder, opts: PdfOptions = {}): Promise<PdfResult> {
  const { PDFDocument, StandardFonts, rgb, pushGraphicsState, popGraphicsState, rectangle, clip, endPath } = await import('pdf-lib');
  const warnings: string[] = [];
  const warned = new Set<string>();
  const warn = (msg: string) => {
    if (!warned.has(msg)) {
      warned.add(msg);
      warnings.push(msg);
    }
  };
  const doc = await PDFDocument.create();
  const Fr = await doc.embedFont(StandardFonts.Helvetica);
  const Fb = await doc.embedFont(StandardFonts.HelveticaBold);
  const Fo = await doc.embedFont(StandardFonts.HelveticaOblique);
  const Fbo = await doc.embedFont(StandardFonts.HelveticaBoldOblique);
  // The journal style sets everything in a serif face: the standard Times family (nothing is embedded, they are built into every reader).
  const wantsSerif = rec.slides.some((sl) => sl._ops.some((op: any[]) => isSerifFace(op[2]?.fontFace)));
  const [Tr, Tb, Ti, Tbi] = wantsSerif
    ? await Promise.all([StandardFonts.TimesRoman, StandardFonts.TimesRomanBold, StandardFonts.TimesRomanItalic, StandardFonts.TimesRomanBoldItalic].map((f) => doc.embedFont(f)))
    : [Fr, Fb, Fo, Fbo];
  type Font = typeof Fr;

  // Arabic: fetched and embedded only when some text needs it.
  let ArR: Font | null = null;
  let ArB: Font | null = null;
  let arabicFontFailed = false;
  const need = arabicWeightsNeeded(rec);
  if (need.regular || need.bold) {
    try {
      const { default: fontkit } = await import('@pdf-lib/fontkit');
      doc.registerFontkit(fontkit as any);
      const load = opts.loadFont ?? defaultLoadFont;
      // A subset keeps the PDF small (a few KB of glyphs instead of the whole 110 KB font) and keeps the letters joined.
      if (need.regular || need.bold) ArR = await doc.embedFont(await load('plexar-400.ttf'), { subset: true });
      if (need.bold) ArB = await doc.embedFont(await load('plexar-700.ttf'), { subset: true });
      if (!ArR) ArR = ArB;
      if (!ArB) ArB = ArR;
    } catch (e) {
      arabicFontFailed = true;
      warn(`The Arabic font could not be loaded (${String((e as Error)?.message ?? e)}): Arabic text is shown as "?".`);
    }
  }
  const arabicSet = new Map<Font, Set<number>>();
  for (const f of [ArR, ArB]) if (f && !arabicSet.has(f)) arabicSet.set(f, new Set(f.getCharacterSet()));

  const PW = 960, PH = 540, SC = 72;
  const col = (hx: string) => {
    hx = String(hx || '000000').replace('#', '');
    if (hx.length !== 6) hx = '000000';
    return rgb(parseInt(hx.slice(0, 2), 16) / 255, parseInt(hx.slice(2, 4), 16) / 255, parseInt(hx.slice(4, 6), 16) / 255);
  };
  const font = (o: any): Font => {
    const serif = isSerifFace(o?.fontFace);
    if (o?.bold) return o?.italic ? (serif ? Tbi : Fbo) : serif ? Tb : Fb;
    return o?.italic ? (serif ? Ti : Fo) : serif ? Tr : Fr;
  };
  const arabicFont = (o: any): Font | null => (o?.bold ? ArB : ArR);
  /** A table's own font face applies to every cell and run that does not name one. */
  const withFace = (o: any, face: unknown) => (o?.fontFace || !face ? o : { ...(o || {}), fontFace: face });

  /* ---------- text: styles, measuring and drawing of laid-out lines ---------- */

  interface St {
    f: Font;
    ar: Font | null;
    sz: number;
    c: ReturnType<typeof rgb>;
    hl?: string;
  }
  const latinOk = new Map<string, boolean>();
  const canLatin = (ch: string) => {
    let r = latinOk.get(ch);
    if (r === undefined) {
      try {
        Fr.encodeText(ch);
        r = true;
      } catch {
        r = false;
      }
      latinOk.set(ch, r);
    }
    return r;
  };
  const coverageFor = (ar: Font | null): Coverage => ({
    latin: canLatin,
    arabic: (ch) => (ar ? !!arabicSet.get(ar)?.has(ch.codePointAt(0)!) : false),
  });
  const dirOf = (rtlMode: unknown): BaseDir => (rtlMode === true ? 'rtl' : 'auto');
  /** Plain printable ASCII needs no bidi or font choice: it is drawn exactly as before. */
  const isAscii = (s: string) => !/[^\x20-\x7e]/.test(s);

  const pieceW = (p: Piece<St>): number => {
    if (!p.text) return 0;
    if (p.face === 'latin') return p.style.f.widthOfTextAtSize(p.text, p.style.sz);
    const ar = p.style.ar!;
    return p.perChar ? Array.from(p.text).reduce((a, ch) => a + ar.widthOfTextAtSize(ch, p.style.sz), 0) : ar.widthOfTextAtSize(p.text, p.style.sz);
  };
  function layout(segs: Seg<St>[], dir: BaseDir): Piece<St>[] {
    const text = segs.map((s) => s.text).join('');
    if (isAscii(text)) return segs.filter((s) => s.text).map((s) => ({ text: s.text, face: 'latin' as const, perChar: false, level: 0, style: s.style }));
    // all segments of a line share the Arabic weight of the first one that has a say; per-run weights come from each style
    const out = layoutLine(segs, dir, coverageFor(segs[0]?.style.ar ?? ArR));
    out.missing.forEach((ch) => warn(`No font has the character U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')} ("${ch}"): printed as "?".`));
    return out.pieces;
  }
  const lineWidth = (segs: Seg<St>[], dir: BaseDir) => layout(segs, dir).reduce((a, p) => a + pieceW(p), 0);
  const widthOfStr = (st: St, dir: BaseDir) => (s: string) => (isAscii(s) ? st.f.widthOfTextAtSize(s, st.sz) : lineWidth([{ text: s, style: st }], dir));

  function drawPieces(page: any, pieces: Piece<St>[], x: number, y: number) {
    let lx = x;
    for (const p of pieces) {
      const w = pieceW(p);
      if (!p.text) continue;
      if (p.style.hl) page.drawRectangle({ x: lx - 1, y: y - p.style.sz * 0.22, width: w + 2, height: p.style.sz * 1.02, color: col(p.style.hl) });
      if (p.face === 'latin') page.drawText(p.text, { x: lx, y, size: p.style.sz, font: p.style.f, color: p.style.c });
      else if (p.perChar) {
        let cx = lx;
        for (const ch of p.text) {
          page.drawText(ch, { x: cx, y, size: p.style.sz, font: p.style.ar!, color: p.style.c });
          cx += p.style.ar!.widthOfTextAtSize(ch, p.style.sz);
        }
      } else page.drawText(p.text, { x: lx, y, size: p.style.sz, font: p.style.ar!, color: p.style.c });
      lx += w;
    }
  }
  const startX = (align: string | undefined, x: number, w: number, lw: number) => (align === 'center' ? x + (w - lw) / 2 : align === 'right' ? x + w - lw : x);
  const firstBaseline = (valign: string | undefined, top: number, h: number, totalH: number, asc: number) =>
    valign === 'top' ? top - asc : valign === 'bottom' ? top - h + totalH - asc : top - (h - totalH) / 2 - asc;


  function textPt(page: any, text: string, a: { x: number; top: number; w: number; h: number; st: St; align?: string; valign?: string; ls?: number; dir: BaseDir }) {
    const { st } = a;
    const size = st.sz, lh = size * (a.ls || 1.15);
    const lines = wrapParagraphs(text, a.w, widthOfStr(st, a.dir));
    const totalH = lines.length * lh, asc = size * 0.76;
    const fb = firstBaseline(a.valign, a.top, a.h, totalH, asc);
    lines.forEach((ln, i) => {
      const pieces = layout([{ text: ln, style: st }], a.dir);
      const lw = pieces.reduce((acc, p) => acc + pieceW(p), 0);
      drawPieces(page, pieces, startX(a.align, a.x, a.w, lw), fb - i * lh);
    });
  }
  const styleOf = (o: any, fallbackColor = '000000'): St => ({ f: font(o), ar: arabicFont(o), sz: o?.fontSize || 14, c: col(o?.color || fallbackColor) });
  const strBox = (page: any, text: any, o: any) =>
    textPt(page, text == null ? '' : text, { x: o.x * SC, top: PH - o.y * SC, w: (o.w || 2) * SC, h: (o.h || 0.5) * SC, st: styleOf(o), align: o.align, valign: o.valign, ls: o.lineSpacingMultiple, dir: dirOf(o.rtlMode) });

  interface RunSt extends St {
    breakLine: boolean;
  }
  /** Styled runs → lines: a run with `breakLine` ends its line, then every line is wrapped to the box width like PowerPoint does. */
  function runLines(runs: any[], defSize: number, defColor: string, face: unknown, maxW: number, dir: BaseDir): Piece<St>[][] {
    const logical: RunSt[][] = [[]];
    const text = new Map<RunSt, string>();
    runs.forEach((r) => {
      const fo = withFace(r?.options || {}, face);
      const st: RunSt = { ...styleOf({ ...fo, fontSize: fo.fontSize || defSize }, defColor), hl: fo.highlight, breakLine: !!fo.breakLine };
      text.set(st, r?.text == null ? '' : String(r.text));
      logical[logical.length - 1].push(st);
      if (st.breakLine) logical.push([]);
    });
    const out: Piece<St>[][] = [];
    logical
      .filter((l) => l.length)
      .forEach((line) => {
        const measure = (run: RunSt, t: string) => lineWidth([{ text: t, style: run }], dir);
        wrapRuns(line, (r) => text.get(r) ?? '', maxW, measure).forEach((wl) => out.push(layout(wl.map((p) => ({ text: p.text, style: p.run })), dir)));
      });
    return out;
  }
  function runsPt(page: any, runs: any[], a: { x: number; top: number; w: number; h: number; size: number; align?: string; valign?: string; ls?: number; defColor?: string; face?: unknown; dir: BaseDir }) {
    const s0 = a.size, lh = s0 * (a.ls || 1.2);
    const lines = runLines(runs, s0, a.defColor || '000000', a.face, a.w, a.dir);
    const totalH = lines.length * lh, asc = s0 * 0.76;
    const y0 = firstBaseline(a.valign, a.top, a.h, totalH, asc);
    lines.forEach((pieces, li) => {
      const lw = pieces.reduce((acc, p) => acc + pieceW(p), 0);
      drawPieces(page, pieces, startX(a.align, a.x, a.w, lw), y0 - li * lh);
    });
  }
  const runsBox = (page: any, runs: any[], o: any) =>
    runsPt(page, runs, { x: o.x * SC, top: PH - o.y * SC, w: (o.w || 4) * SC, h: (o.h || 0.5) * SC, size: o.fontSize || 14, align: o.align, valign: o.valign, ls: o.lineSpacingMultiple, defColor: o.color, face: o.fontFace, dir: dirOf(o.rtlMode) });

  function drawTable(page: any, rows: any[][], o: any) {
    const x0 = o.x * SC, top = PH - o.y * SC, totalW = o.w * SC;
    const nC = rows[0].length;
    let colW: number[] = (o.colW || []).map((c: number) => c * SC);
    if (!colW.length) colW = Array(nC).fill(totalW / nC);
    const sumW = row0Sum(colW, nC, totalW);
    const tableRtl = o.rtlMode === true;
    const mg = 6;
    const rowHArr: number[] | null = Array.isArray(o.rowH) ? o.rowH.map((v: number) => v * SC) : null;
    const minRow = (Array.isArray(o.rowH) ? 0 : o.rowH || 0.4) * SC;
    const dirFor = (co: any): BaseDir => dirOf(co.rtlMode ?? o.rtlMode);
    const cellH = (cell: any, cw: number) => {
      const co = withFace(cell?.options || {}, o.fontFace);
      const t = cell?.text;
      const sz = co.fontSize || 12;
      const avail = cw - 2 * mg;
      const n = Array.isArray(t)
        ? Math.max(1, runLines(t, sz, co.color || '334155', co.fontFace, avail, dirFor(co)).length)
        : wrapParagraphs(t != null ? String(t) : '', avail, widthOfStr(styleOf({ ...co, fontSize: sz }), dirFor(co))).length;
      return n * sz * 1.2 + 2 * mg;
    };
    let cy = top;
    rows.forEach((row, ri) => {
      let rh: number;
      if (rowHArr) rh = rowHArr[ri];
      else {
        rh = minRow;
        row.forEach((cell, ci) => (rh = Math.max(rh, cellH(cell, colW[ci] || totalW / nC))));
      }
      let cx = x0;
      row.forEach((cell, ci) => {
        const cw = colW[ci] || totalW / nC;
        // a right-to-left table runs from the right: its first column is the rightmost one
        const left = tableRtl ? x0 + sumW - (cx - x0) - cw : cx;
        const co = withFace(cell?.options || {}, o.fontFace);
        if (co.fill?.color) page.drawRectangle({ x: left, y: cy - rh, width: cw, height: rh, color: col(co.fill.color) });
        if (o.border?.color) page.drawRectangle({ x: left, y: cy - rh, width: cw, height: rh, borderColor: col(o.border.color), borderWidth: o.border.pt || 1 });
        const t = cell?.text;
        const cbox = { x: left + mg, top: cy - mg, w: cw - 2 * mg, h: rh - 2 * mg, align: co.align || o.align || 'left', valign: co.valign || 'middle', ls: 1.12, dir: dirFor(co) };
        if (Array.isArray(t)) runsPt(page, t, { ...cbox, size: co.fontSize || 12, defColor: co.color || '334155', face: co.fontFace });
        else textPt(page, t != null ? String(t) : '', { ...cbox, st: styleOf({ ...co, fontSize: co.fontSize || 12 }, '334155') });
        cx += cw;
      });
      cy -= rh;
    });
  }

  /* ---------- shapes ---------- */

  const opacityOf = (t: unknown): number | undefined => (typeof t === 'number' && t > 0 ? Math.max(0, Math.min(1, 1 - t / 100)) : undefined);
  const dashOf = (o: any, lw: number): number[] | undefined => {
    const d = String(o.line?.dashType ?? '');
    if (/^(dash|lgDash|sysDash)$/.test(d)) return [lw * 4, lw * 3];
    if (/dot/i.test(d)) return [lw, lw * 2];
    return undefined;
  };
  /** Rounded rectangle as an SVG path (y down, origin at the top-left corner): corners of radius r made of cubic curves. */
  const roundRectPath = (w: number, h: number, r: number) => {
    const k = r * 0.5523;
    return `M ${r} 0 L ${w - r} 0 C ${w - r + k} 0 ${w} ${r - k} ${w} ${r} L ${w} ${h - r} C ${w} ${h - r + k} ${w - r + k} ${h} ${w - r} ${h} L ${r} ${h} C ${r - k} ${h} 0 ${h - r + k} 0 ${h - r} L 0 ${r} C 0 ${r - k} ${r - k} 0 ${r} 0 Z`;
  };
  function drawShape(page: any, type: string, o: any) {
    const x = o.x * SC, w = o.w * SC, h = o.h * SC, y = PH - (o.y + o.h) * SC;
    const fillColor = typeof o.fill === 'string' ? o.fill : o.fill?.color;
    const lineColor = typeof o.line === 'string' ? o.line : o.line?.color;
    const lw = lineColor ? o.line?.width || 1 : 0;
    const common: any = {};
    if (fillColor) {
      common.color = col(fillColor);
      const op = opacityOf(o.fill?.transparency);
      if (op !== undefined) common.opacity = op;
    }
    if (lineColor) {
      common.borderColor = col(lineColor);
      common.borderWidth = lw;
      const op = opacityOf(o.line?.transparency);
      if (op !== undefined) common.borderOpacity = op;
      const dash = dashOf(o, lw);
      if (dash) common.borderDashArray = dash;
    }
    if (type === 'line') {
      // A line runs from the top-left corner of its box to the bottom-right one; `flipV` / `flipH` mirror it (a rising stroke, like a tick's second leg).
      const top = PH - o.y * SC, bottom = PH - (o.y + o.h) * SC;
      page.drawLine({ start: { x: o.flipH ? x + w : x, y: o.flipV ? bottom : top }, end: { x: o.flipH ? x : x + w, y: o.flipV ? top : bottom }, thickness: lw || 1, color: col(lineColor || fillColor), dashArray: dashOf(o, lw || 1) });
    } else if (type === 'ellipse') {
      page.drawEllipse({ x: x + w / 2, y: y + h / 2, xScale: w / 2, yScale: h / 2, ...common });
    } else if (type === 'roundRect' && o.rectRadius > 0) {
      const r = Math.max(0, Math.min(o.rectRadius * SC, w / 2, h / 2));
      page.drawSvgPath(roundRectPath(w, h, r), { x, y: y + h, scale: 1, ...common });
    } else {
      page.drawRectangle({ x, y, width: w, height: h, ...common });
    }
  }

  /* ---------- images ---------- */

  const bytesOf = (u: string) => {
    const b = atob(u.split(',')[1] || '');
    const a = new Uint8Array(b.length);
    for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i);
    return a;
  };
  const imgCache = new Map<string, any>();
  async function embedImage(data: string) {
    let img = imgCache.get(data);
    if (!img) {
      img = /^data:image\/png/i.test(data) ? await doc.embedPng(bytesOf(data)) : await doc.embedJpg(bytesOf(data));
      imgCache.set(data, img);
    }
    return img;
  }

  let slideNo = 0;
  for (const s of rec.slides) {
    slideNo++;
    const page = doc.addPage([PW, PH]);
    if (s.background?.color) page.drawRectangle({ x: 0, y: 0, width: PW, height: PH, color: col(s.background.color) });
    for (const op of s._ops) {
      try {
        if (op[0] === 'shape') drawShape(page, String(op[1] ?? 'rect'), op[2]);
        else if (op[0] === 'text') {
          if (Array.isArray(op[1])) runsBox(page, op[1], op[2]);
          else strBox(page, op[1], op[2]);
        } else if (op[0] === 'table') drawTable(page, op[1], op[2]);
        else if (op[0] === 'image') {
          const o = op[1];
          const img = await embedImage(o.data);
          const r = placeImage(String(o.sizing?.type ?? ''), { x: o.x * SC, y: PH - (o.y + o.h) * SC, w: o.w * SC, h: o.h * SC }, img.width, img.height);
          const opacity = opacityOf(o.transparency);
          if (r.clipTo) page.pushOperators(pushGraphicsState(), rectangle(r.clipTo.x, r.clipTo.y, r.clipTo.width, r.clipTo.height), clip(), endPath());
          page.drawImage(img, { x: r.x, y: r.y, width: r.width, height: r.height, ...(opacity !== undefined ? { opacity } : {}) });
          if (r.clipTo) page.pushOperators(popGraphicsState());
        }
      } catch (e) {
        warn(`Slide ${slideNo}: a ${String(op?.[0])} could not be drawn (${String((e as Error)?.message ?? e)}).`);
      }
    }
  }
  return { bytes: await doc.save(), warnings, ...(arabicFontFailed ? { arabicFontFailed } : {}) };
}

/**
 * Where a picture lands in its box (PDF points, y up): `contain` keeps it whole and centred, `cover`/`crop` fill the box (the overflow is
 * clipped by `clipTo`), anything else stretches to the box.
 */
export function placeImage(kind: string, box: { x: number; y: number; w: number; h: number }, iw: number, ih: number) {
  if ((kind === 'contain' || kind === 'cover' || kind === 'crop') && iw > 0 && ih > 0) {
    const k = kind === 'contain' ? Math.min(box.w / iw, box.h / ih) : Math.max(box.w / iw, box.h / ih);
    const w = iw * k, h = ih * k;
    return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, width: w, height: h, clipTo: kind === 'contain' ? null : { x: box.x, y: box.y, width: box.w, height: box.h } };
  }
  return { x: box.x, y: box.y, width: box.w, height: box.h, clipTo: null };
}

/** Sum of the column widths of a table (the columns the PDF draws, as given; falls back to the table width). */
function row0Sum(colW: number[], nC: number, totalW: number): number {
  const s = colW.slice(0, nC).reduce((a, b) => a + b, 0);
  return s > 0 ? s : totalW;
}

/**
 * The PDF bytes only (what the export step wants). Problems are reported on the console; use `renderPdf` to get them as a list.
 * An Arabic PDF whose font could not be loaded is NOT handed back: a file with "?" instead of the patient's Arabic text must not be
 * delivered as if it were fine, so this fails with a message the dentist can act on (the export step shows it and the other files still come out).
 */
export async function renderPdfBytes(rec: Recorder, opts: PdfOptions = {}): Promise<Uint8Array> {
  const { bytes, warnings, arabicFontFailed } = await renderPdf(rec, opts);
  if (arabicFontFailed) throw new Error(ARABIC_FONT_FAILED);
  if (warnings.length) console.warn('[pdf export]', warnings);
  return bytes;
}
