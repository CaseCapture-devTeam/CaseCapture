import type { OutputSettings } from '@/domain/types';
import { DESIGNS, IF_ROUND, IF_SANS, IF_SCRIPT, IF_SERIF, ISTYLES, THEMES, type DeckDesign, type DeckTheme, type WebStyle } from '../styles';
import type { BrandPalette } from './brandPalette';
import { TEXT_CONTRAST, contrastRatio, ensureContrast, hexToHsl, hslToHex } from './color';

/**
 * The one-tap export styles. A style sets the deck (PowerPoint, PDF, the on-screen preview) AND the web page together; the older
 * theme / layout / web-style pickers stay as "fine-tune" and apply when no style is chosen (every case made before the styles).
 *
 * `resolveLook` is the single place that turns a case's output settings into the colours, layout and flags the engines draw with.
 */

export const STYLE_IDS = ['brand', 'dark', 'journal', 'patient', 'social', 'pearl', 'atelier', 'navy'] as const;
export type StyleId = (typeof STYLE_IDS)[number];
export const isStyleId = (v: unknown): v is StyleId => typeof v === 'string' && (STYLE_IDS as readonly string[]).includes(v);

/** What the engines need to know about the look beyond colours. */
export interface Look {
  styleId?: StyleId;
  kind: 'default' | 'brand' | 'dark' | 'journal' | 'patient';
  /** Slides are dark: footer wordmark and photo frames switch to their light versions. */
  dark: boolean;
  /** Numbered sections, "Figure N." captions, a References slide, serif type. */
  journal: boolean;
  /** Plain words and few of them: before / what we did / after; the clinical tables are left out. */
  patient: boolean;
  /** Also make the vertical story pictures (social stories). */
  stories: boolean;
  /** Serif face used for every text of the deck (PowerPoint face name); PDF and preview map it to their own serif. */
  fontFace?: string;
  /** The brand style really used colours read from the logo (false: no logo, fell back to the case's own look). */
  brandApplied: boolean;
  /** Title font of the web page when the dentist left the font on "Auto". */
  webFont?: string;
}

export interface ResolvedLook {
  C: DeckTheme;
  D: DeckDesign;
  web: WebStyle;
  look: Look;
}

const SERIF_FACE = 'Times New Roman';

/* ------------------------------------------------------------------ dark studio */

export const DARK_THEME: DeckTheme = {
  name: 'Dark studio', sw: '38BDF8', accent: '38BDF8', accentD: '7DD3FC', accent2: 'BAE6FD', ink: 'F3F4F6', dark: '0A0B0D',
  muted: '9CA3AF', line: '2B3038', soft: '171B21', red: 'F87171', white: 'FFFFFF', headHi: 'E5E7EB', headLo: '9CA3AF',
  chipText: '06121A', heroBox: '171B21',
  body: 'D1D5DB', page: '0F1115', pill: '0E2A38', pillLine: '1D5F7A', pillText: 'BAE6FD', dash: '4B5563', dashText: '9CA3AF',
  phase: ['0369A1', '0E7490', '155E75'], onPhase: 'FFFFFF', th: '0369A1', onTh: 'FFFFFF',
};
export const DARK_DESIGN: DeckDesign = {
  name: 'Dark studio', bg: '0A0B0D', header: 'rule', titleFS: 26, thFill: 'soft', thText: 'accentD', line: 'line', lineW: 1, zebra: true, soft: 'soft',
  frame: 'C9D1DC', frameW: 0.75, inset: 0.03,
};
export const DARK_WEB: WebStyle = {
  name: 'Dark studio', bg: '0A0B0D', ink: 'F3F4F6', mut: 'A1A8B3', card: 'rgba(255,255,255,.04)', line: 'rgba(255,255,255,.18)', a: '38BDF8', ad: '0284C7',
  a2: '7DD3FC', gold: '38BDF8', nameFrom: '#ffffff', nameTo: '#cbd5e1', light: false, font: IF_SANS, script: IF_SCRIPT, align: 'left', caps: false,
  tw: 700, pre: 'label', titleFont: 'outfit', ona: '06121A',
};

/* ------------------------------------------------------------------ journal / case report */

export const JOURNAL_THEME: DeckTheme = {
  name: 'Journal', sw: '1F3A5F', accent: '1F3A5F', accentD: '1F3A5F', accent2: 'C7D2E3', ink: '111827', dark: '1F2937',
  muted: '4B5563', line: 'D1D5DB', soft: 'F3F4F6', red: 'B91C1C', white: 'FFFFFF', headHi: 'F3F4F6', headLo: 'CBD5E1',
  chipText: 'FFFFFF', heroBox: '374151', body: '1F2937',
  phase: ['1F3A5F', '374151', '4B5563'], onPhase: 'FFFFFF',
};
export const JOURNAL_DESIGN: DeckDesign = {
  name: 'Journal', bg: 'FFFFFF', header: 'rule', titleFS: 24, thFill: 'soft', thText: 'ink', line: 'line', lineW: 1, zebra: false, soft: 'F3F4F6',
  frame: 'line', frameW: 0.75, inset: 0.07,
};
export const JOURNAL_WEB: WebStyle = {
  name: 'Journal', bg: 'FFFFFF', ink: '111827', mut: '4B5563', card: 'rgba(17,24,39,.03)', line: 'rgba(17,24,39,.16)', a: '1F3A5F', ad: '1F3A5F',
  a2: '1F3A5F', gold: '4B5563', nameFrom: '#111827', nameTo: '#1F3A5F', light: true, font: IF_SERIF, script: IF_SCRIPT, align: 'left', caps: false,
  tw: 700, pre: 'italic', titleFont: 'crimson', ona: 'FFFFFF',
};

/* ------------------------------------------------------------------ patient-friendly (and social stories) */

export const PATIENT_THEME: DeckTheme = {
  name: 'Patient-friendly', sw: '0F766E', accent: '0F766E', accentD: '115E59', accent2: 'FCD34D', ink: '1F2937', dark: '134E4A',
  muted: '4B5563', line: 'D5EBE7', soft: 'EAF7F4', red: 'B91C1C', white: 'FFFFFF', headHi: 'ECFEFF', headLo: 'A7D8D2',
  chipText: 'FFFFFF', heroBox: '1B5E58', body: '1F2937',
  pill: 'E6F6F3', pillLine: '8FD3C9', pillText: '115E59', phase: ['115E59', '0F766E', 'B45309'], onPhase: 'FFFFFF',
};
export const PATIENT_DESIGN: DeckDesign = {
  name: 'Patient-friendly', bg: 'FFFBF5', header: 'band', titleFS: 30, thFill: 'accentD', thText: 'FFFFFF', line: 'line', lineW: 1, zebra: true, soft: 'EAF7F4',
  frame: 'accent', frameW: 2, inset: 0.05,
};
export const PATIENT_WEB: WebStyle = {
  name: 'Patient-friendly', bg: 'FFFBF5', ink: '1F2937', mut: '4B5563', card: 'rgba(15,118,110,.06)', line: 'rgba(15,118,110,.20)', a: '0F766E', ad: '115E59',
  a2: '0F766E', gold: 'B45309', nameFrom: '#134E4A', nameTo: '#0F766E', light: true, font: IF_ROUND, script: IF_SCRIPT, align: 'center', caps: false,
  tw: 800, pre: 'italic', titleFont: 'outfit', ona: 'FFFFFF',
};

/* ------------------------------------------------------------------ pearl: calm ivory and sage, serif headings */

const PEARL_THEME: DeckTheme = {
  name: 'Pearl', sw: '4F7A68', accent: '4F7A68', accentD: '3C6152', accent2: 'CFE0D6', ink: '24302B', dark: '2F4A3F',
  muted: '5F6F67', line: 'E4E8DF', soft: 'F4F3EC', red: 'B4533C', white: 'FFFFFF', headHi: 'F1F5EF', headLo: 'A9BDB2',
  chipText: 'FFFFFF', heroBox: '35574A', body: '33423B',
  pill: 'E8F0EA', pillLine: 'B7CDBF', pillText: '2F4A3F', phase: ['3C6152', '4F7A68', '8A6E3A'], onPhase: 'FFFFFF',
};
const PEARL_DESIGN: DeckDesign = {
  name: 'Pearl', bg: 'FBFAF5', header: 'rule', titleFS: 28, thFill: 'accentD', thText: 'FFFFFF', line: 'line', lineW: 1, zebra: false, soft: 'F4F3EC',
  frame: 'accent', frameW: 1, inset: 0.06,
};
const PEARL_WEB: WebStyle = {
  name: 'Pearl', bg: 'FBFAF5', ink: '24302B', mut: '5F6F67', card: 'rgba(47,74,63,.05)', line: 'rgba(47,74,63,.16)', a: '4F7A68', ad: '3C6152',
  a2: '4F7A68', gold: '8A6E3A', nameFrom: '#24302b', nameTo: '#4f7a68', light: true, font: IF_SERIF, script: IF_SCRIPT, align: 'center', caps: false,
  tw: 400, pre: 'italic', titleFont: 'fraunces', ona: 'FFFFFF',
};

/* ------------------------------------------------------------------ atelier: editorial black and white with one coral accent */

const ATELIER_THEME: DeckTheme = {
  name: 'Atelier', sw: 'C8431F', accent: 'C8431F', accentD: 'A6351A', accent2: 'F6B8A4', ink: '111111', dark: '111111',
  muted: '5A5A5A', line: 'DDDDDD', soft: 'F4F4F2', red: 'B3261E', white: 'FFFFFF', headHi: 'F4F4F2', headLo: 'B5B5B5',
  chipText: 'FFFFFF', heroBox: '1C1C1C', body: '262626',
  pill: 'FBE9E3', pillLine: 'F0B8A5', pillText: 'A6351A', phase: ['111111', 'C8431F', '5A5A5A'], onPhase: 'FFFFFF',
};
const ATELIER_DESIGN: DeckDesign = {
  name: 'Atelier', bg: 'FFFFFF', header: 'rule', titleFS: 32, thFill: 'dark', thText: 'FFFFFF', line: 'DDDDDD', lineW: 1, zebra: false, soft: 'F4F4F2',
  frame: '111111', frameW: 1.5, inset: 0.05,
};
const ATELIER_WEB: WebStyle = {
  name: 'Atelier', bg: 'FFFFFF', ink: '111111', mut: '5A5A5A', card: 'rgba(0,0,0,.03)', line: 'rgba(0,0,0,.14)', a: 'C8431F', ad: 'A6351A',
  a2: 'C8431F', gold: '111111', nameFrom: '#111111', nameTo: '#c8431f', light: true, font: IF_SANS, script: IF_SCRIPT, align: 'left', caps: true,
  tw: 800, pre: 'label', titleFont: 'bigsh', ona: 'FFFFFF',
};

/* ------------------------------------------------------------------ clinic navy: clean light slides, deep navy and cyan */

const NAVY_THEME: DeckTheme = {
  name: 'Clinic Navy', sw: '0B6E99', accent: '0B6E99', accentD: '0A3D62', accent2: 'A5E3F5', ink: '0B1F33', dark: '0A2540',
  muted: '51647A', line: 'DCE6EF', soft: 'F2F7FB', red: 'C62828', white: 'FFFFFF', headHi: 'EAF4FA', headLo: '8FB0C8',
  chipText: 'FFFFFF', heroBox: '10304F', body: '1E3347',
  pill: 'E3F1F8', pillLine: '9CCBE0', pillText: '0A3D62', phase: ['0A3D62', '0B6E99', '0E7490'], onPhase: 'FFFFFF', th: '0A3D62', onTh: 'FFFFFF',
};
const NAVY_DESIGN: DeckDesign = {
  name: 'Clinic Navy', bg: 'FFFFFF', header: 'bar', barH: 0.95, titleFS: 24, thFill: 'accentD', thText: 'FFFFFF', line: 'line', lineW: 1, zebra: true, soft: 'F2F7FB',
  frame: 'line', frameW: 1, inset: 0.06,
};
const NAVY_WEB: WebStyle = {
  name: 'Clinic Navy', bg: 'F2F7FB', ink: '0B1F33', mut: '51647A', card: 'rgba(10,37,64,.04)', line: 'rgba(10,37,64,.14)', a: '0B6E99', ad: '0A3D62',
  a2: '0B6E99', gold: '0E7490', nameFrom: '#0a2540', nameTo: '#0b6e99', light: true, font: IF_SANS, script: IF_SCRIPT, align: 'left', caps: false,
  tw: 700, pre: 'label', titleFont: 'jura', ona: 'FFFFFF',
};

/* ------------------------------------------------------------------ clinic brand (colours from the logo) */

const WHITE = 'FFFFFF';
const sat = (hex: string) => hexToHsl(hex)[1];
const lig = (hex: string) => hexToHsl(hex)[2];

/**
 * The deck colours for a clinic: every text-on-fill pair is nudged until it reads (4.5:1; the table in the tests lists them all).
 * The primary colour keeps its hue; only its lightness moves where it has to.
 */
export function brandTheme(p: BrandPalette): DeckTheme {
  const [hp, sp] = hexToHsl(p.primary);
  const [ha, sa] = hexToHsl(p.accent);
  const soft = hslToHex([hp, Math.min(sp, 0.5) * 0.6, 0.965]);
  const dark = ensureContrast(hslToHex([hp, Math.min(sp, 0.55), 0.15]), WHITE, 7);
  const accent = ensureContrast(p.primary, WHITE, TEXT_CONTRAST);
  const accentD = ensureContrast(hslToHex([hp, sat(accent), Math.max(0.14, lig(accent) - 0.1)]), soft, TEXT_CONTRAST + 1);
  const accent2 = ensureContrast(hslToHex([ha, sa, Math.max(0.72, lig(p.accent))]), dark, TEXT_CONTRAST);
  const third = ensureContrast(p.accent, WHITE, TEXT_CONTRAST);
  const pill = hslToHex([hp, Math.min(sp, 0.6), 0.94]);
  return {
    name: 'Clinic brand',
    sw: accent,
    accent,
    accentD,
    accent2,
    ink: ensureContrast(hslToHex([hp, 0.3, 0.1]), WHITE, 12),
    dark,
    muted: ensureContrast(hslToHex([hp, 0.1, 0.4]), soft, TEXT_CONTRAST),
    line: hslToHex([hp, Math.min(sp, 0.4) * 0.5, 0.9]),
    soft,
    red: 'C81E1E',
    white: WHITE,
    headHi: ensureContrast(hslToHex([hp, 0.55, 0.93]), dark, 7),
    headLo: ensureContrast(hslToHex([hp, 0.25, 0.72]), dark, TEXT_CONTRAST),
    chipText: WHITE,
    heroBox: hslToHex([hp, Math.min(sp, 0.4), 0.2]),
    body: ensureContrast(hslToHex([hp, 0.15, 0.25]), soft, 7),
    pill,
    pillLine: hslToHex([hp, Math.min(sp, 0.5), 0.75]),
    pillText: ensureContrast(accentD, pill, TEXT_CONTRAST),
    phase: [accentD, accent, third],
    onPhase: WHITE,
  };
}

export const BRAND_DESIGN: DeckDesign = {
  name: 'Clinic brand', bg: 'FFFFFF', header: 'bar', barH: 0.95, titleFS: 24, thFill: 'accentD', thText: 'FFFFFF', line: 'line', lineW: 1, zebra: true, soft: 'soft',
  frame: 'line', frameW: 1, inset: 0.07,
};

/** The web page colours for a clinic: a dark page tinted with the brand, accents lightened until they read on it. */
export function brandWebStyle(p: BrandPalette): WebStyle {
  const [hp, sp] = hexToHsl(p.primary);
  const [ha, sa, la] = hexToHsl(p.accent);
  const bg = hslToHex([hp, Math.min(sp, 0.4), 0.07]);
  const a = ensureContrast(hslToHex([hp, sp, Math.max(lig(p.primary), 0.55)]), bg, TEXT_CONTRAST);
  const a2 = ensureContrast(hslToHex([ha, sa, Math.max(la, 0.7)]), bg, TEXT_CONTRAST);
  // Text that sits on the accent (step numbers, the "after" tag): dark or white, whichever reads on both accents.
  const worst = (fg: string) => Math.min(contrastRatio(fg, a), contrastRatio(fg, a2));
  const ona = worst('0A0A0A') >= worst(WHITE) ? '0A0A0A' : WHITE;
  return {
    name: 'Clinic brand',
    bg,
    ink: ensureContrast('F4F7FB', bg, 12),
    mut: ensureContrast(hslToHex([hp, 0.15, 0.68]), bg, TEXT_CONTRAST),
    card: 'rgba(255,255,255,.05)',
    line: 'rgba(255,255,255,.14)',
    a,
    ad: ensureContrast(p.primary, WHITE, TEXT_CONTRAST),
    a2,
    gold: a2,
    nameFrom: '#ffffff',
    nameTo: '#' + a2,
    light: false,
    font: IF_SANS,
    script: IF_SCRIPT,
    align: 'left',
    caps: false,
    tw: 800,
    pre: 'label',
    titleFont: 'bricol',
    ona,
  };
}

/* ------------------------------------------------------------------ resolving */

const baseLook: Look = { kind: 'default', dark: false, journal: false, patient: false, stories: false, brandApplied: false };

/**
 * The deck colours, layout, web style and flags for a case's output settings. No style chosen (every older case) = the theme,
 * layout and web style exactly as picked; an unknown style id counts as no style.
 */
export function resolveLook(output: OutputSettings, brand?: { palette?: BrandPalette | null }): ResolvedLook {
  const own = {
    C: { ...(THEMES[output.theme] ?? THEMES.teal) },
    D: { ...(DESIGNS[output.design] ?? DESIGNS.cards) },
    web: ISTYLES[output.istyle] ?? ISTYLES.aurora,
    look: { ...baseLook },
  };
  const id = isStyleId(output.style) ? output.style : undefined;
  switch (id) {
    case undefined:
      return own;
    case 'brand': {
      const p = brand?.palette;
      if (!p) return { ...own, look: { ...baseLook, styleId: id, kind: 'brand' } };
      return { C: brandTheme(p), D: { ...BRAND_DESIGN }, web: brandWebStyle(p), look: { ...baseLook, styleId: id, kind: 'brand', brandApplied: true, webFont: 'bricol' } };
    }
    case 'dark':
      return { C: { ...DARK_THEME }, D: { ...DARK_DESIGN }, web: DARK_WEB, look: { ...baseLook, styleId: id, kind: 'dark', dark: true, webFont: 'outfit' } };
    case 'journal':
      return { C: { ...JOURNAL_THEME }, D: { ...JOURNAL_DESIGN }, web: JOURNAL_WEB, look: { ...baseLook, styleId: id, kind: 'journal', journal: true, fontFace: SERIF_FACE, webFont: 'crimson' } };
    case 'pearl':
      return { C: { ...PEARL_THEME }, D: { ...PEARL_DESIGN }, web: PEARL_WEB, look: { ...baseLook, styleId: id, webFont: 'fraunces' } };
    case 'atelier':
      return { C: { ...ATELIER_THEME }, D: { ...ATELIER_DESIGN }, web: ATELIER_WEB, look: { ...baseLook, styleId: id, webFont: 'bigsh' } };
    case 'navy':
      return { C: { ...NAVY_THEME }, D: { ...NAVY_DESIGN }, web: NAVY_WEB, look: { ...baseLook, styleId: id, webFont: 'jura' } };
    case 'patient':
    case 'social':
      return {
        C: { ...PATIENT_THEME },
        D: { ...PATIENT_DESIGN },
        web: PATIENT_WEB,
        look: { ...baseLook, styleId: id, kind: 'patient', patient: true, stories: id === 'social', webFont: 'outfit' },
      };
  }
}

/** Style ids in the order the picker shows them. */

/** Used by the picker to tell which swatch to paint on a card (the real colours, so a locked style still shows what it is). */
export function styleSwatch(id: StyleId, brand?: BrandPalette | null): { bg: string; accent: string } {
  switch (id) {
    case 'brand':
      return brand ? { bg: brandTheme(brand).dark, accent: brandTheme(brand).accent } : { bg: THEMES.teal.dark, accent: THEMES.teal.accent };
    case 'dark':
      return { bg: DARK_THEME.dark, accent: DARK_THEME.accent };
    case 'journal':
      return { bg: 'FFFFFF', accent: JOURNAL_THEME.accent };
    case 'pearl':
      return { bg: PEARL_DESIGN.bg, accent: PEARL_THEME.accent };
    case 'atelier':
      return { bg: ATELIER_DESIGN.bg, accent: ATELIER_THEME.accent };
    case 'navy':
      return { bg: NAVY_DESIGN.bg, accent: NAVY_THEME.accent };
    default:
      return { bg: PATIENT_DESIGN.bg, accent: PATIENT_THEME.accent };
  }
}
