/**
 * Line breaking shared by the PDF renderer and the on-screen slide preview, so both wrap text the same way.
 * Pure functions: the caller supplies how wide a piece of text is (pdf-lib font metrics for the PDF, a canvas
 * measurement for the preview).
 */

export type WidthOf = (text: string) => number;

/** Greedy word wrap on single spaces. A word wider than the box stays on its own line (never split). */
export function wrapWords(text: string, maxW: number, widthOf: WidthOf): string[] {
  const words = String(text).split(' ');
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const s = cur ? cur + ' ' + w : w;
    if (widthOf(s) <= maxW || !cur) cur = s;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur !== '') lines.push(cur);
  return lines.length ? lines : [''];
}

/** Wrap every paragraph (split on newlines) and join the lines. `prepare` can clean each paragraph first. */
export function wrapParagraphs(text: string, maxW: number, widthOf: WidthOf, prepare: (paragraph: string) => string = (p) => p): string[] {
  const lines: string[] = [];
  String(text)
    .split('\n')
    .forEach((par) => wrapWords(prepare(par), maxW, widthOf).forEach((l) => lines.push(l)));
  return lines.length ? lines : [''];
}

export interface RunPiece<R> {
  run: R;
  text: string;
}

/**
 * Wrap one logical line made of styled runs. Each run keeps its own style, so the caller measures a piece with
 * `widthOf(run, text)`. Spaces at the start and end of a wrapped line are dropped. Always returns at least one line.
 */
export function wrapRuns<R>(runs: R[], textOf: (run: R) => string, maxW: number, widthOf: (run: R, text: string) => number): RunPiece<R>[][] {
  interface Token {
    run: R;
    text: string;
    space: boolean;
    w: number;
  }
  const tokens: Token[] = [];
  for (const run of runs) {
    for (const part of textOf(run).split(/(\s+)/)) {
      if (part === '') continue;
      tokens.push({ run, text: part, space: /^\s+$/.test(part), w: widthOf(run, part) });
    }
  }
  const lines: Token[][] = [];
  let line: Token[] = [];
  let lineW = 0;
  let hasWord = false;
  const commit = () => {
    while (line.length && line[line.length - 1].space) line.pop();
    lines.push(line);
    line = [];
    lineW = 0;
    hasWord = false;
  };
  for (const tk of tokens) {
    if (tk.space) {
      if (line.length) {
        line.push(tk);
        lineW += tk.w;
      }
      continue;
    }
    if (hasWord && lineW + tk.w > maxW + 0.001) commit();
    line.push(tk);
    lineW += tk.w;
    hasWord = true;
  }
  if (line.length || !lines.length) commit();
  return lines.map((tokensOfLine) => {
    const pieces: RunPiece<R>[] = [];
    for (const tk of tokensOfLine) {
      const last = pieces[pieces.length - 1];
      if (last && last.run === tk.run) last.text += tk.text;
      else pieces.push({ run: tk.run, text: tk.text });
    }
    return pieces;
  });
}
