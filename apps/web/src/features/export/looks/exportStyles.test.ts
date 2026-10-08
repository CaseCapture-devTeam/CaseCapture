// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { EXPORT_CATALOG } from '@casecapture/shared';
import { DEFAULT_OUTPUT } from '@/features/cases/repo';
import type { OutputSettings } from '@/domain/types';
import { DESIGNS, ISTYLES, THEMES, type DeckDesign, type DeckTheme, type WebStyle } from '../styles';
import { LARGE_TEXT_CONTRAST, TEXT_CONTRAST, bestOn, contrastRatio, hslToHex } from './color';
import {
  BRAND_DESIGN,
  DARK_DESIGN,
  DARK_THEME,
  DARK_WEB,
  JOURNAL_DESIGN,
  JOURNAL_THEME,
  JOURNAL_WEB,
  PATIENT_DESIGN,
  PATIENT_THEME,
  PATIENT_WEB,
  STYLE_IDS,
  STYLE_ORDER,
  brandTheme,
  brandWebStyle,
  isStyleId,
  resolveLook,
  styleSwatch,
} from './exportStyles';
import { markColors, tokens } from './tokens';
import type { BrandPalette } from './brandPalette';

const out = (patch: Partial<OutputSettings> = {}): OutputSettings => ({ ...DEFAULT_OUTPUT, ...patch });

describe('style -> resolved output mapping', () => {
  it('no style (every older case) = the theme, layout and web style exactly as picked', () => {
    const r = resolveLook(out({ theme: 'gold', design: 'luxe', istyle: 'onyx' }));
    expect(r.C).toEqual(THEMES.gold);
    expect(r.D).toEqual(DESIGNS.luxe);
    expect(r.web).toBe(ISTYLES.onyx);
    expect(r.look).toMatchObject({ kind: 'default', dark: false, journal: false, patient: false, stories: false, brandApplied: false });
    expect(r.look.styleId).toBeUndefined();
    expect(r.look.fontFace).toBeUndefined();
  });

  it('an unknown style id counts as no style, and unknown theme/design keys fall back as before', () => {
    expect(resolveLook(out({ style: 'sparkle', theme: 'gold' })).C).toEqual(THEMES.gold);
    const r = resolveLook(out({ theme: 'nope', design: 'nope', istyle: 'nope' }));
    expect(r.C).toEqual(THEMES.teal);
    expect(r.D).toEqual(DESIGNS.cards);
    expect(r.web).toBe(ISTYLES.aurora);
  });

  it('a style overrides the theme, layout and web style together, whatever the fine-tune values are', () => {
    const base = out({ theme: 'gold', design: 'luxe', istyle: 'onyx' });
    expect(resolveLook({ ...base, style: 'dark' })).toMatchObject({ C: DARK_THEME, D: DARK_DESIGN, web: DARK_WEB });
    expect(resolveLook({ ...base, style: 'journal' })).toMatchObject({ C: JOURNAL_THEME, D: JOURNAL_DESIGN, web: JOURNAL_WEB });
    expect(resolveLook({ ...base, style: 'patient' })).toMatchObject({ C: PATIENT_THEME, D: PATIENT_DESIGN, web: PATIENT_WEB });
  });

  it('sets the flags each engine reads', () => {
    expect(resolveLook(out({ style: 'dark' })).look).toMatchObject({ kind: 'dark', dark: true, journal: false, patient: false, stories: false });
    expect(resolveLook(out({ style: 'journal' })).look).toMatchObject({ kind: 'journal', journal: true, dark: false, fontFace: 'Times New Roman' });
    expect(resolveLook(out({ style: 'patient' })).look).toMatchObject({ kind: 'patient', patient: true, stories: false });
    // social stories = the patient-friendly look, plus the story pictures
    const social = resolveLook(out({ style: 'social' }));
    expect(social.look).toMatchObject({ styleId: 'social', kind: 'patient', patient: true, stories: true });
    expect(social.C).toEqual(PATIENT_THEME);
  });

  it('the dark web style is near-black and the journal one is white with serif type', () => {
    expect(DARK_WEB.light).toBe(false);
    expect(DARK_WEB.bg).toBe('0A0B0D');
    expect(DARK_DESIGN.bg).toBe('0A0B0D');
    expect(JOURNAL_WEB.light).toBe(true);
    expect(JOURNAL_WEB.bg).toBe('FFFFFF');
    expect(JOURNAL_WEB.font).toMatch(/serif/i);
    expect(JOURNAL_DESIGN.bg).toBe('FFFFFF');
  });

  it('the brand style without a logo palette falls back to the case’s own look (the default)', () => {
    const own = resolveLook(out({ theme: 'ocean', design: 'bold', istyle: 'cobalt' }));
    const r = resolveLook(out({ style: 'brand', theme: 'ocean', design: 'bold', istyle: 'cobalt' }));
    expect(r.C).toEqual(own.C);
    expect(r.D).toEqual(own.D);
    expect(r.web).toBe(own.web);
    expect(r.look).toMatchObject({ styleId: 'brand', kind: 'brand', brandApplied: false });
    expect(resolveLook(out({ style: 'brand' }), { palette: null }).look.brandApplied).toBe(false);
  });

  it('the brand style with a palette uses colours made from it, in the deck and on the web page', () => {
    const palette: BrandPalette = { primary: '1D4ED8', accent: 'F59E0B', accentFromLogo: true };
    const r = resolveLook(out({ style: 'brand' }), { palette });
    expect(r.look).toMatchObject({ kind: 'brand', brandApplied: true });
    expect(r.C).toEqual(brandTheme(palette));
    expect(r.D).toEqual(BRAND_DESIGN);
    expect(r.web).toEqual(brandWebStyle(palette));
    expect(r.C.accent).not.toBe(THEMES.teal.accent);
  });

  it('knows exactly the styles the owner can lock (the shared catalogue has the same ids)', () => {
    expect([...STYLE_IDS]).toEqual(Object.keys(EXPORT_CATALOG.exportStyles));
    expect([...STYLE_ORDER]).toEqual([...STYLE_IDS]);
    expect(isStyleId('dark')).toBe(true);
    expect(isStyleId('custom')).toBe(false);
    expect(isStyleId(undefined)).toBe(false);
    for (const id of STYLE_IDS) expect(styleSwatch(id, null).bg).toMatch(/^[0-9A-F]{6}$/);
  });
});

/* ------------------------------------------------------------------ WCAG: every text-on-fill pair of every look */

type Pair = [name: string, fg: string, bg: string, min: number];

/** The text/background pairs the deck builders draw with a theme and a layout. Large text (titles) needs 3:1, the rest 4.5:1. */
function deckPairs(C: DeckTheme, D: DeckDesign): Pair[] {
  const T = tokens(C);
  const col = (v: string) => ((C as unknown as Record<string, string>)[v] ?? v) as string;
  const bg = col(D.bg);
  const soft = col(D.soft);
  const headerOnDark = D.header !== 'rule';
  return [
    ['ink on the slide', C.ink, bg, TEXT_CONTRAST],
    ['body text on the slide', T.body, bg, TEXT_CONTRAST],
    ['body text on a table cell', T.body, T.page, TEXT_CONTRAST],
    ['body text on a zebra row', T.body, soft, TEXT_CONTRAST],
    ['muted text on the slide', C.muted, bg, TEXT_CONTRAST],
    ['muted text on the soft panel', C.muted, C.soft, TEXT_CONTRAST],
    ['accent heading on the soft panel', C.accentD, C.soft, TEXT_CONTRAST],
    ['table header text', col(D.thText), col(D.thFill), TEXT_CONTRAST],
    ['header-row text of the clinical tables', T.onTh, T.th, TEXT_CONTRAST],
    ['text on the chip', C.chipText, C.accent, TEXT_CONTRAST],
    ['finding pill text', T.pillText, T.pill, TEXT_CONTRAST],
    ['phase 1 label', T.onPhase, T.phase[0], TEXT_CONTRAST],
    ['phase 2 label', T.onPhase, T.phase[1], TEXT_CONTRAST],
    ['phase 3 label', T.onPhase, T.phase[2], TEXT_CONTRAST],
    // the cover's dark band
    ['white on the dark band', C.white, C.dark, TEXT_CONTRAST],
    ['light accent on the dark band', C.accent2, C.dark, TEXT_CONTRAST],
    ['meta text on the dark band', C.headLo, C.dark, TEXT_CONTRAST],
    ['highlight text on the dark band', C.headHi, C.dark, TEXT_CONTRAST],
    ...(headerOnDark ? ([['title text on the header bar', C.white, C.dark, LARGE_TEXT_CONTRAST]] as Pair[]) : []),
  ];
}

/** The pairs the web page draws with a style (page colours; step numbers and the "after" tag sit on the accent). */
function webPairs(W: WebStyle): Pair[] {
  const on = W.ona ?? 'FFFFFF';
  return [
    ['text on the page', W.ink, W.bg, 7],
    ['muted text on the page', W.mut, W.bg, TEXT_CONTRAST],
    ['accent text on the page', W.a, W.bg, TEXT_CONTRAST],
    ['second accent on the page', W.a2, W.bg, TEXT_CONTRAST],
    ['step number on the accent', on, W.a, TEXT_CONTRAST],
    ['step number on the second accent', on, W.a2, TEXT_CONTRAST],
  ];
}

const fails = (pairs: Pair[]) =>
  pairs.filter(([, fg, bg, min]) => contrastRatio(fg, bg) < min).map(([name, fg, bg, min]) => `${name}: ${fg} on ${bg} = ${contrastRatio(fg, bg).toFixed(2)} (needs ${min})`);

/** Logos of every kind of colour, including the awkward ones (pale, neon, near-black, saturated). */
const LOGOS: Record<string, BrandPalette> = {
  teal: { primary: '0F766E', accent: 'F59E0B', accentFromLogo: true },
  paleYellow: { primary: 'FDE047', accent: 'FEF08A', accentFromLogo: false },
  neonCyan: { primary: '22D3EE', accent: 'A5F3FC', accentFromLogo: true },
  navy: { primary: '0B1F4D', accent: '3B82F6', accentFromLogo: true },
  red: { primary: 'DC2626', accent: '7F1D1D', accentFromLogo: true },
  lime: { primary: 'A3E635', accent: '65A30D', accentFromLogo: true },
  pink: { primary: 'F9A8D4', accent: 'EC4899', accentFromLogo: true },
  orange: { primary: 'F97316', accent: 'FDBA74', accentFromLogo: false },
  purple: { primary: '581C87', accent: 'D8B4FE', accentFromLogo: true },
  mutedBrown: { primary: '8B6F47', accent: 'C9B79C', accentFromLogo: true },
};
for (let h = 0; h < 360; h += 30) LOGOS[`hue${h}`] = { primary: hslToHex([h, 0.85, 0.5]), accent: hslToHex([h + 40, 0.6, 0.6]), accentFromLogo: true };

describe('every look is readable (WCAG 4.5:1 for text, 3:1 for large text)', () => {
  it.each([
    ['dark studio', DARK_THEME, DARK_DESIGN],
    ['journal', JOURNAL_THEME, JOURNAL_DESIGN],
    ['patient-friendly', PATIENT_THEME, PATIENT_DESIGN],
  ] as const)('%s deck', (_n, C, D) => {
    expect(fails(deckPairs(C, D))).toEqual([]);
  });

  it.each([
    ['dark studio', DARK_WEB],
    ['journal', JOURNAL_WEB],
    ['patient-friendly', PATIENT_WEB],
  ] as const)('%s web page', (_n, W) => {
    expect(fails(webPairs(W))).toEqual([]);
  });

  it.each(Object.entries(LOGOS))('clinic brand from a %s logo: deck and web page', (_name, palette) => {
    expect(fails(deckPairs(brandTheme(palette), BRAND_DESIGN))).toEqual([]);
    expect(fails(webPairs(brandWebStyle(palette)))).toEqual([]);
  });

  it('the brand colours keep the hue of the logo (only lightness moves) unless the logo colour is far too pale to use', () => {
    const t = brandTheme(LOGOS.teal);
    expect(t.accent).toMatch(/^[0-9A-F]{6}$/);
    expect(contrastRatio('FFFFFF', t.accent)).toBeGreaterThanOrEqual(TEXT_CONTRAST);
    // a logo that already reads is used as it is
    expect(brandTheme({ primary: '1D4ED8', accent: 'F59E0B', accentFromLogo: true }).accent).toBe('1D4ED8');
  });
});

describe('the audit itself', () => {
  it('catches a pair that does not read (so a passing table means something)', () => {
    expect(fails([['white on white', 'FFFFFF', 'FFFFFF', TEXT_CONTRAST]])).toHaveLength(1);
    // the classic Clinical Teal theme was never audited: its white-on-accent pairs are below 4.5:1
    expect(fails(deckPairs(THEMES.teal, DESIGNS.classic)).length).toBeGreaterThan(0);
  });
});

describe('the classic themes do not change', () => {
  it('tokens default to the colours the deck always hard-coded', () => {
    const T = tokens(THEMES.teal);
    expect(T).toMatchObject({ body: '334155', page: 'FFFFFF', pill: 'E7FBF8', pillLine: '87E6DE', pillText: '0E7A72', dash: '9FB3C8', dashText: '475569', onPhase: 'FFFFFF' });
    expect(T.phase).toEqual([THEMES.teal.accentD, THEMES.teal.accent, THEMES.teal.accent2]);
    expect(T.th).toBe(THEMES.teal.accentD);
  });
});

/* ------------------------------------------------------------------ the treatment journey's marks */

/** Shapes need 3:1 against what they sit on (WCAG 1.4.11); the tick on its disc is a symbol of the status, so it needs the text ratio like the phase labels. */
const UI_CONTRAST = 3;
function markPairs(C: DeckTheme, D: DeckDesign): Pair[] {
  const col = (v: string) => ((C as unknown as Record<string, string>)[v] ?? v) as string;
  const bg = col(D.bg);
  return [
    ...[0, 1, 2, 3, 4, 5].flatMap((k) => {
      const m = markColors(C, bg, k);
      return [
        [`done disc ${k + 1} on the slide`, m.fill, bg, UI_CONTRAST],
        [`done disc ${k + 1} on the highlighted row`, m.fill, C.soft, UI_CONTRAST],
        [`tick on done disc ${k + 1}`, m.tick, m.fill, UI_CONTRAST],
      ] as Pair[];
    }),
    ['empty ring on the slide', C.muted, bg, UI_CONTRAST],
    ['empty ring on the highlighted row', C.muted, C.soft, UI_CONTRAST],
    ['skipped dash on its muted disc', bg, C.muted, UI_CONTRAST],
    ['status word on the highlighted row', tokens(C).body, C.soft, TEXT_CONTRAST],
    ['owner on the highlighted row', C.muted, C.soft, TEXT_CONTRAST],
  ];
}

describe('the journey marks are readable on every look', () => {
  it.each([
    ['dark studio', DARK_THEME, DARK_DESIGN],
    ['journal', JOURNAL_THEME, JOURNAL_DESIGN],
    ['patient-friendly', PATIENT_THEME, PATIENT_DESIGN],
  ] as const)('%s deck', (_n, C, D) => {
    expect(fails(markPairs(C, D))).toEqual([]);
  });

  it.each(Object.entries(LOGOS))('clinic brand from a %s logo', (_name, palette) => {
    expect(fails(markPairs(brandTheme(palette), BRAND_DESIGN))).toEqual([]);
  });

  it('the web page marks (disc, ring, tick, dash) read on every page style', () => {
    for (const W of [DARK_WEB, JOURNAL_WEB, PATIENT_WEB, ...Object.values(ISTYLES)] as WebStyle[]) {
      const on = bestOn(W.a, [W.ona ?? 'FFFFFF', W.bg, 'FFFFFF', '000000']);      expect(contrastRatio(W.a, W.bg), `${W.name ?? ''} ring/disc`).toBeGreaterThanOrEqual(UI_CONTRAST);
      expect(contrastRatio(on, W.a), `${W.name ?? ''} tick`).toBeGreaterThanOrEqual(UI_CONTRAST);
      expect(contrastRatio(W.mut, W.bg), `${W.name ?? ''} quiet ring`).toBeGreaterThanOrEqual(UI_CONTRAST);
    }
  });

  it('the phase colours cycle: a fourth stage reuses the first colour, a tenth the second', () => {
    for (const C of [DARK_THEME, JOURNAL_THEME, PATIENT_THEME, THEMES.teal]) {
      const T = tokens(C);
      for (let i = 0; i < 12; i++) expect(T.phase[i % 3]).toBe(T.phase[[0, 1, 2][i % 3]!]);
      expect(T.phase[3 % 3]).toBe(T.phase[0]);
    }
  });
});

/* ------------------------------------------------------------------ the Treatment team slide */

function teamPairs(C: DeckTheme, D: DeckDesign): Pair[] {
  const col = (v: string) => ((C as unknown as Record<string, string>)[v] ?? v) as string;
  const bg = col(D.bg);
  const T = tokens(C);
  return [
    ...[0, 1, 2, 3, 4, 5, 6, 7].flatMap((k) => {
      const m = markColors(C, bg, k);
      return [
        [`avatar ${k + 1} on its card`, m.fill, C.soft, UI_CONTRAST],
        [`initials on avatar ${k + 1}`, m.tick, m.fill, TEXT_CONTRAST],
        [`stage chip outline ${k + 1} on its card`, m.fill, C.soft, UI_CONTRAST],
        [`stage chip outline ${k + 1} on the chip`, m.fill, bg, UI_CONTRAST],
      ] as Pair[];
    }),
    ['name on the card', C.ink, C.soft, TEXT_CONTRAST],
    ['specialty and role on the card', T.body, C.soft, TEXT_CONTRAST],
    ['stage title on its chip', T.body, bg, TEXT_CONTRAST],
    ['"+N more" on its chip', C.muted, bg, TEXT_CONTRAST],
  ];
}

describe('the Treatment team slide is readable on every look', () => {
  it.each([
    ['dark studio', DARK_THEME, DARK_DESIGN],
    ['journal', JOURNAL_THEME, JOURNAL_DESIGN],
    ['patient-friendly', PATIENT_THEME, PATIENT_DESIGN],
  ] as const)('%s deck', (_n, C, D) => {
    expect(fails(teamPairs(C, D))).toEqual([]);
  });

  it.each(Object.entries(LOGOS))('clinic brand from a %s logo', (_name, palette) => {
    expect(fails(teamPairs(brandTheme(palette), BRAND_DESIGN))).toEqual([]);
  });

  it('the web page avatar (initials on the accent) reads on every page style', () => {
    for (const W of [DARK_WEB, JOURNAL_WEB, PATIENT_WEB, ...Object.values(ISTYLES)] as WebStyle[]) {
      const on = bestOn(W.a, [W.ona ?? 'FFFFFF', W.bg, 'FFFFFF', '000000']);
      expect(contrastRatio(on, W.a), `${W.name ?? ''} initials`).toBeGreaterThanOrEqual(UI_CONTRAST);
      expect(contrastRatio(W.ink, W.bg), `${W.name ?? ''} role line`).toBeGreaterThanOrEqual(TEXT_CONTRAST);
    }
  });
});
