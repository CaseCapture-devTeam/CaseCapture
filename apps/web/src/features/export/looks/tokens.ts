import { bestOn, contrastRatio } from './color';
import type { DeckTheme } from '../styles';

/**
 * Colours the classic light slide hard-coded (body text, plain cell fill, finding pills, dashed frames, phase cells, table header).
 * A theme may override any of them (dark studio, brand, journal...); the defaults are the classic values, so the nine built-in
 * themes look exactly as before.
 */
export const tokens = (C: DeckTheme) => ({
  body: C.body ?? '334155',
  page: C.page ?? 'FFFFFF',
  pill: C.pill ?? 'E7FBF8',
  pillLine: C.pillLine ?? '87E6DE',
  pillText: C.pillText ?? '0E7A72',
  dash: C.dash ?? '9FB3C8',
  dashText: C.dashText ?? '475569',
  phase: C.phase ?? ([C.accentD, C.accent, C.accent2] as [string, string, string]),
  onPhase: C.onPhase ?? 'FFFFFF',
  /** Header row of the clinical-records tables and the text on it. */
  th: C.th ?? C.accentD,
  onTh: C.onTh ?? 'FFFFFF',
});

/**
 * The colours of one treatment-journey mark: a shape that must stand out from the slide and from the highlighted row (3:1), with a tick that
 * reads on it. It is the stage's phase colour when that is bright enough on this look (every classic and light look: unchanged), else the
 * first of the look's other accents that is; the tick is whichever of the look's "on phase" colour, the slide colour, white or black reads best.
 */
export function markColors(C: DeckTheme, bg: string, i: number): { fill: string; tick: string } {
  const T = tokens(C);
  const ok = (c: string) => contrastRatio(c, bg) >= 3 && contrastRatio(c, C.soft) >= 3;
  const candidates = [T.phase[i % 3], C.accentD, C.accent, C.accent2, C.ink];
  const fill = candidates.find(ok) ?? candidates.reduce((best, c) => (Math.min(contrastRatio(c, bg), contrastRatio(c, C.soft)) > Math.min(contrastRatio(best, bg), contrastRatio(best, C.soft)) ? c : best));
  return { fill, tick: bestOn(fill, [T.onPhase, bg, 'FFFFFF', '000000']) };
}
