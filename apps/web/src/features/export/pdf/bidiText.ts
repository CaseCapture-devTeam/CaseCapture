/**
 * Mixed-direction text for the PDF: turns one line of text into pieces that can be drawn left to right.
 *
 * pdf-lib does no bidirectional layout and the two fonts we draw with cover different characters (the built-in
 * Helvetica/Times know Latin, digits and punctuation; the embedded IBM Plex Sans Arabic knows Arabic). So a line is:
 *   1. given embedding levels by the Unicode Bidirectional Algorithm (bidi-js),
 *   2. cut into pieces of one font, one level and one style,
 *   3. put in visual order (the L2 rule: reverse runs from the highest level down), with mirrored brackets.
 * A piece in a right-to-left level that holds Arabic letters is handed to the Arabic font as ONE logical string: the font engine
 * (fontkit) joins the letters and lays the glyphs out right to left itself. Every other piece is already in drawing order.
 * Pure functions: the caller says which characters each font can draw, and measures/draws the pieces.
 */
import bidiFactory from 'bidi-js';

export type BaseDir = 'ltr' | 'rtl' | 'auto';
export type FaceKind = 'latin' | 'arabic';

export interface Coverage {
  /** Can the built-in (Latin) font draw this character as given? */
  latin: (ch: string) => boolean;
  /** Can the embedded Arabic font draw this character? False for everything when that font is not available. */
  arabic: (ch: string) => boolean;
}

export interface Seg<S> {
  text: string;
  style: S;
}

export interface Piece<S> {
  /** What to draw. Latin pieces and per-character pieces: left to right as drawn. Whole Arabic pieces: logical order (the font lays it out). */
  text: string;
  face: FaceKind;
  /** Draw one character at a time (digits and punctuation set in the Arabic font): the font engine must not reorder them. */
  perChar: boolean;
  level: number;
  style: S;
}

export interface LineLayout<S> {
  /** Pieces in left-to-right drawing order. */
  pieces: Piece<S>[];
  /** Characters neither font can draw (each replaced by `fallback` in the pieces). */
  missing: string[];
  /** The line's base direction was right to left. */
  rtl: boolean;
}

const bidi = bidiFactory();

/** Letters of the right-to-left scripts (Hebrew, Arabic, Syriac, Thaana, N'Ko ... and the Arabic presentation forms). */
export const RTL_LETTER = /[\u0590-\u05FF\u0600-\u06FF\u0700-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
const STRONG_RTL = /[\u0590-\u05FF\u0608\u060B\u060D\u061B-\u064A\u066D-\u066F\u0671-\u06D5\u06E5\u06E6\u06EE\u06EF\u06FA-\u0710\u0712-\u072F\u074D-\u07A5\u07B1-\u07EA\u07F4\u07F5\u07FA\u0800-\u0815\u081A\u0824\u0828\u0830-\u083E\u0840-\u0858\u085E\u0860-\u086A\u0870-\u088E\u08A0-\u08C9\uFB1D-\uFDFF\uFE70-\uFEFF]/;

/** Does this text contain a letter of a right-to-left script (so the Arabic font is needed)? */
export const hasRtlLetters = (text: string): boolean => RTL_LETTER.test(text);

/** Characters the standard fonts draw in their own way: the slide builders use them, the built-in fonts do not have a good glyph. */
export const LATIN_SYMBOLS: Record<string, string> = { '⚑': '! ', '＋': '+', '🖼': '', '⭐': '', '🏷': '', '●': '•', '“': '"', '”': '"', '’': "'", '‘': "'", '–': '-', '—': '-', '−': '-', '→': '>', '×': 'x', '≥': '>=', '≤': '<=', '≈': '~', '′': "'", '″': '"', '✓': 'v', '✔': 'v', '✗': 'x', '✘': 'x', '≠': '!=', '↔': '<>', '←': '<', '↑': '^', '↓': 'v', '\u00a0': ' ', '\u202f': ' ', '\u2009': ' ', '\u200b': '', '\u200e': '', '\u200f': '', '\u2066': '', '\u2067': '', '\u2068': '', '\u2069': '' };

/** The character drawn for one that no font can draw. */
export const FALLBACK_CHAR = '?';

interface Cell<S> {
  ch: string;
  level: number;
  face: FaceKind;
  style: S;
}

export function layoutLine<S>(segs: Seg<S>[], baseDir: BaseDir, cov: Coverage): LineLayout<S> {
  const text = segs.map((s) => s.text).join('');
  const missing: string[] = [];
  // style of every UTF-16 unit
  const styleAt: S[] = [];
  for (const sg of segs) for (let i = 0; i < sg.text.length; i++) styleAt.push(sg.style);

  // Plain left-to-right text (the usual case) needs no bidi work at all.
  const needsBidi = baseDir === 'rtl' || STRONG_RTL.test(text);
  let levels: Uint8Array | null = null;
  let baseRtl = false;
  if (needsBidi && text) {
    const res = bidi.getEmbeddingLevels(text, baseDir);
    levels = res.levels;
    baseRtl = (res.paragraphs[0]?.level ?? 0) % 2 === 1;
  }

  const cells: Cell<S>[] = [];
  let unit = 0;
  for (const raw of text) {
    const level = levels ? levels[unit] : 0;
    const style = styleAt[unit];
    unit += raw.length;
    let ch = raw;
    if (level % 2 === 1) ch = bidi.getMirroredCharacter(ch) ?? ch;
    const odd = level % 2 === 1;
    let face: FaceKind | null = null;
    // Right-to-left levels prefer the Arabic font (it joins letters, and has the spaces and signs); left-to-right levels prefer the built-in one.
    let mapped = LATIN_SYMBOLS[ch] !== undefined ? LATIN_SYMBOLS[ch] : ch;
    if (mapped !== '' && ![...mapped].every(cov.latin)) {
      // subscript digits, ligatures, full-width forms ... have a plain compatibility spelling ("₂" is "2")
      const k = mapped.normalize('NFKC');
      if (k !== mapped && [...k].every(cov.latin)) mapped = k;
    }
    if (odd) {
      if (cov.arabic(ch)) face = 'arabic';
      else if (mapped === '' || [...mapped].every(cov.latin)) face = 'latin';
    } else if (mapped === '' || [...mapped].every(cov.latin)) face = 'latin';
    else if (cov.arabic(ch)) face = 'arabic';
    if (face === 'latin') {
      for (const m of mapped) cells.push({ ch: m, level, face: 'latin', style });
    } else if (face === 'arabic') {
      cells.push({ ch, level, face: 'arabic', style });
    } else {
      missing.push(ch);
      cells.push({ ch: FALLBACK_CHAR, level, face: 'latin', style });
    }
  }

  // Group into pieces: same face, level and style (combining marks follow their letter automatically).
  const pieces: Piece<S>[] = [];
  for (const c of cells) {
    const last = pieces[pieces.length - 1];
    if (last && last.face === c.face && last.level === c.level && last.style === c.style) last.text += c.ch;
    else pieces.push({ text: c.ch, face: c.face, perChar: false, level: c.level, style: c.style });
  }

  // L2: from the highest level down to the lowest odd one, reverse every run of consecutive pieces at that level or above.
  if (levels && pieces.length > 1) {
    const max = Math.max(...pieces.map((p) => p.level));
    const minOdd = Math.min(...pieces.filter((p) => p.level % 2 === 1).map((p) => p.level), Infinity);
    for (let lvl = max; lvl >= minOdd && Number.isFinite(minOdd); lvl--) {
      let i = 0;
      while (i < pieces.length) {
        if (pieces[i].level >= lvl) {
          let j = i;
          while (j + 1 < pieces.length && pieces[j + 1].level >= lvl) j++;
          for (let a = i, b = j; a < b; a++, b--) [pieces[a], pieces[b]] = [pieces[b], pieces[a]];
          i = j + 1;
        } else i++;
      }
    }
  }

  // Orientation of each piece's own characters.
  for (const p of pieces) {
    const odd = p.level % 2 === 1;
    if (p.face === 'arabic') {
      if (odd && STRONG_RTL.test(p.text)) continue; // whole logical string: the Arabic font reverses and joins it
      p.perChar = true;
      if (odd) p.text = [...p.text].reverse().join('');
    } else if (odd) {
      p.text = [...p.text].reverse().join('');
    }
  }
  return { pieces, missing, rtl: baseRtl };
}
