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
