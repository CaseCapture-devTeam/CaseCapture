/**
 * Words on a canvas, laid out one by one so they can appear one after the other, in English or Arabic (right to left). Pure layout on top of a `measure` function,
 * so it is testable without a browser.
 *
 * An Arabic line is laid out from the right edge, word by word in reading order. A run of words with no Arabic letter in it ("Dr. Salma", "16", "29 Aug") is kept as ONE
 * piece so it still reads left to right inside the Arabic line.
 */

export interface Tok {
  s: string;
  /** Left edge, relative to the left edge of the text box. */
  x: number;
  /** Baseline, relative to the top of the text box. */
  y: number;
  w: number;
  line: number;
}

export interface TextLayout {
  toks: Tok[];
  lines: number;
  /** Height of the box in pixels. */
  height: number;
  /** The widest line. */
  width: number;
}

export interface LayoutOptions {
  maxW: number;
  size: number;
  /** Line height in pixels. */
  lh: number;
  rtl: boolean;
  align: 'start' | 'center';
  /** Width of one space. */
  space: number;
}

export const ARABIC = /\p{Script=Arabic}/u;

/** The pieces of a text: words, except that in right-to-left text a run of words without Arabic letters is one piece. */
export function pieces(text: string, rtl: boolean): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (!rtl) return words;
  const out: string[] = [];
  let run: string[] = [];
  const flush = () => {
    if (run.length) out.push(run.join(' '));
    run = [];
  };
  for (const w of words) {
    if (ARABIC.test(w)) {
      flush();
      out.push(w);
    } else run.push(w);
  }
  flush();
  return out;
}

export function layoutText(text: string, measure: (s: string) => number, o: LayoutOptions): TextLayout {
  const items = pieces(text, o.rtl).map((s) => ({ s, w: measure(s) }));
  const lines: { s: string; w: number }[][] = [];
  let cur: { s: string; w: number }[] = [];
  let curW = 0;
  for (const it of items) {
    const next = cur.length ? curW + o.space + it.w : it.w;
    if (next > o.maxW && cur.length) {
      lines.push(cur);
      cur = [it];
      curW = it.w;
    } else {
      cur.push(it);
      curW = next;
    }
  }
  if (cur.length) lines.push(cur);
  const toks: Tok[] = [];
  let widest = 0;
  lines.forEach((line, li) => {
    const lineW = line.reduce((a, b) => a + b.w, 0) + o.space * Math.max(0, line.length - 1);
    widest = Math.max(widest, lineW);
    const y = li * o.lh + o.size * 0.92;
    if (o.rtl) {
      let right = o.align === 'center' ? (o.maxW + lineW) / 2 : o.maxW;
      for (const it of line) {
        toks.push({ s: it.s, x: right - it.w, y, w: it.w, line: li });
        right -= it.w + o.space;
      }
    } else {
      let left = o.align === 'center' ? (o.maxW - lineW) / 2 : 0;
      for (const it of line) {
        toks.push({ s: it.s, x: left, y, w: it.w, line: li });
        left += it.w + o.space;
      }
    }
  });
  return { toks, lines: lines.length, height: lines.length * o.lh, width: widest };
}
