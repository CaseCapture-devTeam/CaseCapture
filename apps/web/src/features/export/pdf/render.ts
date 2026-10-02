/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * PDF output: the deck builders draw into a recorder (same API subset as PptxGenJS), then the recorded
 * ops are rendered with pdf-lib as vector text + images, using the same layout numbers. Ported from v1.
 */
import { wrapParagraphs, wrapWords } from '../layout/wrap';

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

export async function renderPdfBytes(rec: Recorder): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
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
  const PW = 960, PH = 540, SC = 72;
  type Font = typeof Fr;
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
  /** A table's own font face applies to every cell and run that does not name one. */
  const withFace = (o: any, face: unknown) => (o?.fontFace || !face ? o : { ...(o || {}), fontFace: face });
  const SYM: Record<string, string> = { '⚑': '! ', '＋': '+', '🖼': '', '⭐': '', '🏷': '', '●': '•', '“': '"', '”': '"', '’': "'", '‘': "'", '–': '-', '—': '-', '→': '>', '×': 'x' };
  const safe = (f: Font, str: unknown) => {
    let out = '';
    for (const ch of String(str)) {
      const c = SYM[ch] !== undefined ? SYM[ch] : ch;
      if (c === '') continue;
      try {
        f.encodeText(c);
        out += c;
      } catch {
        /* glyph not in the standard font */
      }
    }
    return out;
  };
  // Line breaking lives in layout/wrap.ts so the on-screen preview wraps text exactly the same way.
  const wrap = (f: Font, t: string, sz: number, mw: number) => wrapWords(t, mw, (s) => f.widthOfTextAtSize(s, sz));
  function textPt(page: any, text: string, a: any) {
    const size = a.size, f = a.f, lh = size * (a.ls || 1.15);
    const lines = wrapParagraphs(text, a.w, (s) => f.widthOfTextAtSize(s, size), (par) => safe(f, par));
    const totalH = lines.length * lh, asc = size * 0.76;
    const fb = a.valign === 'top' ? a.top - asc : a.valign === 'bottom' ? a.top - a.h + totalH - asc : a.top - (a.h - totalH) / 2 - asc;
    lines.forEach((ln, i) => {
      const lw = f.widthOfTextAtSize(ln, size);
      let lx = a.x;
      if (a.align === 'center') lx = a.x + (a.w - lw) / 2;
      else if (a.align === 'right') lx = a.x + a.w - lw;
      page.drawText(ln, { x: lx, y: fb - i * lh, size, font: f, color: a.color });
    });
  }
  const strBox = (page: any, text: any, o: any) =>
    textPt(page, text == null ? '' : text, { x: o.x * SC, top: PH - o.y * SC, w: (o.w || 2) * SC, h: (o.h || 0.5) * SC, size: o.fontSize || 14, f: font(o), color: col(o.color || '000000'), align: o.align, valign: o.valign, ls: o.lineSpacingMultiple });
  function runsPt(page: any, runs: any[], a: any) {
    const s0 = a.size, lh = s0 * (a.ls || 1.2);
    const lines: any[][] = [[]];
    runs.forEach((r) => {
      lines[lines.length - 1].push(r);
      if (r.options?.breakLine) lines.push([]);
    });
    const shown = lines.filter((l) => l.length);
    const totalH = shown.length * lh, asc = s0 * 0.76;
    const y0 = a.valign === 'top' ? a.top - asc : a.valign === 'bottom' ? a.top - a.h + totalH - asc : a.top - (a.h - totalH) / 2 - asc;
    let li = 0;
    lines.forEach((line) => {
      if (!line.length) return;
      const P = line.map((r) => {
        const fo = withFace(r.options || {}, a.face);
        const f = font(fo);
        const sz = fo.fontSize || s0;
        return { t: safe(f, r.text || ''), f, sz, c: col(fo.color || a.defColor || '000000'), hl: fo.highlight };
      });
      const lw = P.reduce((acc, p) => acc + p.f.widthOfTextAtSize(p.t, p.sz), 0);
      let lx = a.x;
      if (a.align === 'center') lx = a.x + (a.w - lw) / 2;
      else if (a.align === 'right') lx = a.x + a.w - lw;
      const y = y0 - li * lh;
      P.forEach((p) => {
        const pw = p.f.widthOfTextAtSize(p.t, p.sz);
        if (p.hl) page.drawRectangle({ x: lx - 1, y: y - p.sz * 0.22, width: pw + 2, height: p.sz * 1.02, color: col(p.hl) });
        page.drawText(p.t, { x: lx, y, size: p.sz, font: p.f, color: p.c });
        lx += pw;
      });
      li++;
    });
  }
  const runsBox = (page: any, runs: any[], o: any) =>
    runsPt(page, runs, { x: o.x * SC, top: PH - o.y * SC, w: (o.w || 4) * SC, h: (o.h || 0.5) * SC, size: o.fontSize || 14, align: o.align, valign: o.valign, ls: o.lineSpacingMultiple, defColor: o.color, face: o.fontFace });
  function drawTable(page: any, rows: any[][], o: any) {
    const x0 = o.x * SC, top = PH - o.y * SC, totalW = o.w * SC;
    const nC = rows[0].length;
    let colW: number[] = (o.colW || []).map((c: number) => c * SC);
    if (!colW.length) colW = Array(nC).fill(totalW / nC);
    const mg = 6;
    const rowHArr: number[] | null = Array.isArray(o.rowH) ? o.rowH.map((v: number) => v * SC) : null;
    const minRow = (Array.isArray(o.rowH) ? 0 : o.rowH || 0.4) * SC;
    const cellH = (cell: any, cw: number) => {
      const co = withFace(cell?.options || {}, o.fontFace);
      const t = cell?.text;
      const sz = co.fontSize || 12;
      const avail = cw - 2 * mg;
      let n = 1;
      if (Array.isArray(t)) {
        let lines: any[][] = [[]];
        t.forEach((r: any) => {
          lines[lines.length - 1].push(r);
          if (r.options?.breakLine) lines.push([]);
        });
        lines = lines.filter((l) => l.length);
        n = 0;
        lines.forEach((line) => {
          let w = 0;
          line.forEach((r) => {
            const rf = font(withFace(r.options || {}, o.fontFace));
            w += rf.widthOfTextAtSize(safe(rf, r.text || ''), r.options?.fontSize || sz);
          });
          n += Math.max(1, Math.ceil(w / avail - 0.02));
        });
        n = Math.max(1, n);
      } else {
        const f = font(co);
        n = wrap(f, safe(f, t != null ? String(t) : ''), sz, avail).length;
      }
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
        const co = withFace(cell?.options || {}, o.fontFace);
        if (co.fill?.color) page.drawRectangle({ x: cx, y: cy - rh, width: cw, height: rh, color: col(co.fill.color) });
        if (o.border?.color) page.drawRectangle({ x: cx, y: cy - rh, width: cw, height: rh, borderColor: col(o.border.color), borderWidth: o.border.pt || 1 });
        const t = cell?.text;
        const cbox = { x: cx + mg, top: cy - mg, w: cw - 2 * mg, h: rh - 2 * mg, size: co.fontSize || 12, align: co.align || 'left', valign: co.valign || 'middle', ls: 1.12, defColor: co.color || '334155', face: co.fontFace };
        if (Array.isArray(t)) runsPt(page, t, cbox);
        else textPt(page, t != null ? String(t) : '', { ...cbox, f: font(co), color: col(co.color || '334155') });
        cx += cw;
      });
      cy -= rh;
    });
  }
  const bytesOf = (u: string) => {
    const b = atob(u.split(',')[1] || '');
    const a = new Uint8Array(b.length);
    for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i);
    return a;
  };
  const imgCache = new Map<string, any>();
  for (const s of rec.slides) {
    const page = doc.addPage([PW, PH]);
    if (s.background?.color) page.drawRectangle({ x: 0, y: 0, width: PW, height: PH, color: col(s.background.color) });
    for (const op of s._ops) {
      try {
        if (op[0] === 'shape') {
          const o = op[2];
          const r: any = { x: o.x * SC, y: PH - (o.y + o.h) * SC, width: o.w * SC, height: o.h * SC };
          if (o.fill?.color) r.color = col(o.fill.color);
          if (o.line?.color) {
            r.borderColor = col(o.line.color);
            r.borderWidth = o.line.width || 1;
          }
          page.drawRectangle(r);
        } else if (op[0] === 'text') {
          if (Array.isArray(op[1])) runsBox(page, op[1], op[2]);
          else strBox(page, op[1], op[2]);
        } else if (op[0] === 'table') drawTable(page, op[1], op[2]);
        else if (op[0] === 'image') {
          const o = op[1];
          let img = imgCache.get(o.data);
          if (!img) {
            img = /^data:image\/png/i.test(o.data) ? await doc.embedPng(bytesOf(o.data)) : await doc.embedJpg(bytesOf(o.data));
            imgCache.set(o.data, img);
          }
          page.drawImage(img, { x: o.x * SC, y: PH - (o.y + o.h) * SC, width: o.w * SC, height: o.h * SC });
        }
      } catch {
        /* skip a single failed op rather than failing the whole PDF */
      }
    }
  }
  return doc.save();
}
