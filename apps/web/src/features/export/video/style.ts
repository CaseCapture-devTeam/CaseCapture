import { bestOn, contrastRatio, ensureContrast, mix } from '@/features/export/looks/color';
import type { EasingKind } from './ease';

/**
 * THE FOUR LOOKS OF THE FILM. A `VideoStyle` is the whole personality of a film in plain data: light or dark, the ink, the clinic-colour defaults, the fonts, how a title is
 * dressed, how one scene gives way to the next, how things ease, and how fast it all goes. `resolveStyle` puts the clinic's own brand colours into a style and checks every
 * colour pair that carries text (nudging a colour until it reads), so any logo gives a readable film in any of the four looks, in English and in Arabic (right to left).
 * Pure, no browser.
 */

export type VideoStyleId = 'clean' | 'bold' | 'elegant' | 'warm' | 'words' | 'journey' | 'phone' | 'documentary';
/** The four looks of the first round, then four that tell the story another way: big moving words, a journey map, a phone, a documentary. */
export const VIDEO_STYLE_IDS: readonly VideoStyleId[] = ['clean', 'bold', 'elegant', 'warm', 'words', 'journey', 'phone', 'documentary'];
export const DEFAULT_STYLE: VideoStyleId = 'clean';

export const FONT_SERIF = '"CC Fraunces", Georgia, "Times New Roman", serif';
export const FONT_SANS = '"Inter Variable", Inter, "Segoe UI", system-ui, -apple-system, sans-serif';
export const FONT_AR = '"IBM Plex Sans Arabic", "Noto Naskh Arabic", "Segoe UI", Tahoma, sans-serif';

/** How a scene's title is dressed. */
export type TitleTreatment = 'underline' | 'band' | 'rule' | 'pill' | 'none';
/** How a title and its words come in. */
export type TitleReveal = 'words' | 'pop' | 'fade';
/** How one scene gives way to the next. */
export type TransitionKind = 'fade' | 'slide' | 'zoom' | 'rise' | 'dip';
export type BackgroundKind = 'glow' | 'flat' | 'bands';

export interface VideoStyle {
  id: VideoStyleId;
  /** The name the dentist sees. */
  name: { en: string; ar: string };
  /** One plain line under the name. */
  blurb: { en: string; ar: string };
  /** The content scenes sit on a dark background (the ink is light). */
  dark: boolean;
  /** Hex `#rrggbb`. The base of a content scene. */
  bg: string;
  /** The raised surface a card is drawn on. */
  surface: string;
  ink: string;
  ink2: string;
  /** The clinic-colour defaults, used when the clinic has no brand colours. */
  accent: string;
  deep: string;
  fonts: { title: 'serif' | 'sans'; titleWeight: number; body: 'sans' | 'serif'; bodyWeight: number };
  title: TitleTreatment;
  reveal: TitleReveal;
  /** The title's size against the standard one. */
  titleScale: number;
  titleAlign: 'start' | 'center';
  background: BackgroundKind;
  /** Corner radius of a card at 1080 pixels wide. */
  radius: number;
  /** 0 = flat, 1 = the standard soft shadow. */
  shadow: number;
  transition: { kind: TransitionKind; seconds: number };
  easing: EasingKind;
  /** Scene lengths are multiplied by this (below 1 = quicker). */
  pace: number;
}

export const VIDEO_STYLES: Readonly<Record<VideoStyleId, VideoStyle>> = {
  clean: {
    id: 'clean',
    name: { en: 'Clean clinical', ar: 'عيادي نظيف' },
    blurb: { en: 'Light and calm, like a good clinic.', ar: 'فاتح وهادئ مثل العيادة المرتبة.' },
    dark: false,
    bg: '#f3f5f8',
    surface: '#ffffff',
    ink: '#14181f',
    ink2: '#4a5361',
    accent: '#0780a6',
    deep: '#0b3c7d',
    fonts: { title: 'sans', titleWeight: 800, body: 'sans', bodyWeight: 600 },
    title: 'underline',
    reveal: 'words',
    titleScale: 1,
    titleAlign: 'start',
    background: 'glow',
    radius: 40,
    shadow: 1,
    transition: { kind: 'fade', seconds: 0.35 },
    easing: 'smooth',
    pace: 1,
  },
  bold: {
    id: 'bold',
    name: { en: 'Bold social', ar: 'جريء للسوشيال' },
    blurb: { en: 'Big words, strong colour, quick cuts. Made for Instagram and TikTok.', ar: 'كلمات كبيرة وألوان قوية ولقطات سريعة. مناسب لإنستغرام وتيك توك.' },
    dark: false,
    bg: '#ffffff',
    surface: '#ffffff',
    ink: '#0d0d12',
    ink2: '#3c3c48',
    accent: '#d9480f',
    deep: '#5c1d07',
    fonts: { title: 'sans', titleWeight: 800, body: 'sans', bodyWeight: 700 },
    title: 'band',
    reveal: 'pop',
    titleScale: 1.2,
    titleAlign: 'start',
    background: 'bands',
    radius: 22,
    shadow: 0.55,
    transition: { kind: 'slide', seconds: 0.2 },
    easing: 'snappy',
    pace: 0.82,
  },
  elegant: {
    id: 'elegant',
    name: { en: 'Elegant dark', ar: 'أنيق داكن' },
    blurb: { en: 'Dark, slow and refined, with gold touches.', ar: 'داكن وهادئ وراقٍ بلمسات ذهبية.' },
    dark: true,
    bg: '#0e1117',
    surface: '#181d27',
    ink: '#f6f1e7',
    ink2: '#c4bdae',
    accent: '#c9a24b',
    deep: '#4f3c12',
    fonts: { title: 'serif', titleWeight: 600, body: 'sans', bodyWeight: 500 },
    title: 'rule',
    reveal: 'fade',
    titleScale: 0.94,
    titleAlign: 'center',
    background: 'glow',
    radius: 20,
    shadow: 1.25,
    transition: { kind: 'zoom', seconds: 0.7 },
    easing: 'gentle',
    pace: 1.25,
  },
  warm: {
    id: 'warm',
    name: { en: 'Warm for patients', ar: 'دافئ للمرضى' },
    blurb: { en: 'Soft colours, round shapes and simple words.', ar: 'ألوان ناعمة وأشكال مستديرة وكلمات بسيطة.' },
    dark: false,
    bg: '#fbf3e8',
    surface: '#fffdf9',
    ink: '#2d2118',
    ink2: '#65554a',
    accent: '#e07a5f',
    deep: '#6e3424',
    fonts: { title: 'serif', titleWeight: 700, body: 'sans', bodyWeight: 600 },
    title: 'pill',
    reveal: 'pop',
    titleScale: 1.04,
    titleAlign: 'start',
    background: 'glow',
    radius: 58,
    shadow: 0.7,
    transition: { kind: 'rise', seconds: 0.5 },
    easing: 'gentle',
    pace: 1.1,
  },
  words: {
    id: 'words',
    name: { en: 'Big moving words', ar: 'كلمات كبيرة متحركة' },
    blurb: { en: 'Bold words pop on the beat, with big captions you can read with the sound off.', ar: 'كلمات كبيرة تظهر مع الإيقاع وعناوين واضحة تُقرأ بدون صوت.' },
    dark: true,
    bg: '#0b0d12',
    surface: '#171a22',
    ink: '#ffffff',
    ink2: '#d5d9e2',
    accent: '#ffcf33',
    deep: '#3a2a00',
    fonts: { title: 'sans', titleWeight: 800, body: 'sans', bodyWeight: 800 },
    title: 'none',
    reveal: 'pop',
    titleScale: 1.1,
    titleAlign: 'start',
    background: 'flat',
    radius: 30,
    shadow: 0.9,
    transition: { kind: 'slide', seconds: 0.18 },
    easing: 'snappy',
    pace: 0.85,
  },
  journey: {
    id: 'journey',
    name: { en: 'Journey map', ar: 'خريطة الرحلة' },
    blurb: { en: 'The treatment as a path with milestones. Before at the start, after at the end.', ar: 'العلاج كطريق بمحطات. قبل في البداية وبعد في النهاية.' },
    dark: false,
    bg: '#fbfaf5',
    surface: '#ffffff',
    ink: '#16201f',
    ink2: '#45524f',
    accent: '#0d8a78',
    deep: '#0b4a43',
    fonts: { title: 'sans', titleWeight: 800, body: 'sans', bodyWeight: 600 },
    title: 'underline',
    reveal: 'words',
    titleScale: 0.92,
    titleAlign: 'start',
    background: 'flat',
    radius: 34,
    shadow: 0.8,
    transition: { kind: 'slide', seconds: 0.5 },
    easing: 'smooth',
    pace: 1.05,
  },
  phone: {
    id: 'phone',
    name: { en: 'Case inside a phone', ar: 'الحالة داخل هاتف' },
    blurb: { en: 'The case on a phone screen that scrolls and turns, like an app advert.', ar: 'الحالة على شاشة هاتف تتحرك وتدور مثل إعلان تطبيق.' },
    dark: false,
    bg: '#eaeef6',
    surface: '#ffffff',
    ink: '#101521',
    ink2: '#445068',
    accent: '#2559d6',
    deep: '#162a63',
    fonts: { title: 'sans', titleWeight: 800, body: 'sans', bodyWeight: 600 },
    title: 'none',
    reveal: 'words',
    titleScale: 1,
    titleAlign: 'start',
    background: 'glow',
    radius: 30,
    shadow: 1,
    transition: { kind: 'rise', seconds: 0.45 },
    easing: 'smooth',
    pace: 1.05,
  },
  documentary: {
    id: 'documentary',
    name: { en: 'Documentary', ar: 'وثائقي فاخر' },
    blurb: { en: 'Slow camera, black bars, thin titles. Quiet and luxurious.', ar: 'كاميرا بطيئة وأشرطة سوداء وعناوين رفيعة. هادئ وفاخر.' },
    dark: true,
    bg: '#08090b',
    surface: '#14161a',
    ink: '#f1ede4',
    ink2: '#c7c1b3',
    accent: '#c2a878',
    deep: '#3f3320',
    fonts: { title: 'serif', titleWeight: 400, body: 'sans', bodyWeight: 500 },
    title: 'none',
    reveal: 'fade',
    titleScale: 0.9,
    titleAlign: 'start',
    background: 'flat',
    radius: 6,
    shadow: 0.6,
    transition: { kind: 'dip', seconds: 0.9 },
    easing: 'gentle',
    pace: 1.4,
  },
};

export function isStyleId(x: unknown): x is VideoStyleId {
  return typeof x === 'string' && (VIDEO_STYLE_IDS as readonly string[]).includes(x);
}

export interface StyleColors {
  bg: string;
  /** A soft light that glows in a corner of the background. */
  glow: string;
  surface: string;
  ink: string;
  ink2: string;
  /** Fills, bars and pills. Text on it is `onAccent`. */
  accent: string;
  onAccent: string;
  /** The accent as TEXT or a thin line on the background and on a card. */
  accentInk: string;
  /** A dark pill; its text is `heroInk`. */
  deep: string;
  /** The pale tint of the accent. */
  soft: string;
  /** A "done" fill; its text is white. */
  ok: string;
  /** The two ends of the gradient behind the opening and the closing card. Text on them is `heroInk`. */
  heroA: string;
  heroB: string;
  heroInk: string;
}

export interface ResolvedStyle extends VideoStyle {
  colors: StyleColors;
  /** The CSS font family of the titles and of the other words, for the film's language. */
  titleFont: string;
  bodyFont: string;
  /** Right to left. */
  rtl: boolean;
}

const hex = (c: string): string => c.replace('#', '').toUpperCase();
const css = (c: string): string => `#${hex(c).toLowerCase()}`;

/** A colour string in `#rrggbb` form, or null. */
export const asHex = (x: unknown): string | null => (typeof x === 'string' && /^#[0-9a-fA-F]{6}$/.test(x) ? x.toLowerCase() : null);

/**
 * The style with the clinic's brand colours put in, every pair that carries text checked:
 *  - the ink on the background and on a card: the styles' own inks (a test keeps them at 7 to 1 or better);
 *  - the second ink: at least 4.5 to 1 on both;
 *  - the accent as a fill with `onAccent` on it: at least 4.5 to 1;
 *  - the accent as text on the background and on a card: at least 4.5 to 1;
 *  - white on `deep`, on `ok` and on both ends of the hero gradient: at least 4.5 to 1.
 */
export function resolveStyle(id: VideoStyleId, brand: { accent: string; deep: string } | null, lang: 'en' | 'ar'): ResolvedStyle {
  const s = VIDEO_STYLES[id];
  const rtl = lang === 'ar';
  const a0 = asHex(brand?.accent) ?? s.accent;
  const d0 = asHex(brand?.deep) ?? s.deep;
  const bg = hex(s.bg);
  const surface = hex(s.surface);
  const ink = hex(s.ink);
  const ink2 = ensureContrast(ensureContrast(hex(s.ink2), bg, 4.5), surface, 4.5);

  let accent: string;
  let onAccent: string;
  if (s.dark) {
    // a dark look: the accent stays as the brand has it (lightened when it is too dim to show on the dark background); the text on it is whichever of black and white reads
    accent = ensureContrast(hex(a0), bg, 3);
    onAccent = bestOn(accent, ['0E1117', 'FFFFFF']);
  } else {
    accent = ensureContrast(hex(a0), 'FFFFFF', 4.5);
    onAccent = 'FFFFFF';
  }
  const accentInk = ensureContrast(ensureContrast(accent, bg, 4.5), surface, 4.5);
  const deep = ensureContrast(hex(d0), 'FFFFFF', 4.5);
  const ok = ensureContrast('1A9A6C', 'FFFFFF', 4.5);
  // white on the hero gradient: both ends are checked, and darkened (never lightened) until they hold white
  const heroA = ensureContrast(s.dark ? bg : deep, 'FFFFFF', 4.5);
  const heroB = ensureContrast(s.dark ? mix(bg, accent, 0.28) : accent, 'FFFFFF', 4.5);
  const glow = mix(accent, s.dark ? bg : 'FFFFFF', s.dark ? 0.7 : 0.86);

  return {
    ...s,
    rtl,
    titleFont: rtl ? FONT_AR : s.fonts.title === 'serif' ? FONT_SERIF : FONT_SANS,
    bodyFont: rtl ? FONT_AR : s.fonts.body === 'serif' ? FONT_SERIF : FONT_SANS,
    colors: {
      bg: css(bg),
      glow: css(glow),
      surface: css(surface),
      ink: css(ink),
      ink2: css(ink2),
      accent: css(accent),
      onAccent: css(onAccent),
      accentInk: css(accentInk),
      deep: css(deep),
      soft: css(mix(accent, s.dark ? surface : 'FFFFFF', s.dark ? 0.78 : 0.88)),
      ok: css(ok),
      heroA: css(heroA),
      heroB: css(heroB),
      heroInk: '#ffffff',
    },
  };
}

/** The two pairs that carry text, for the tests and for anyone who wants to check a look. */
export function textPairs(r: ResolvedStyle): { name: string; fg: string; bg: string; min: number }[] {
  const c = r.colors;
  return [
    { name: 'ink on background', fg: c.ink, bg: c.bg, min: 7 },
    { name: 'ink on card', fg: c.ink, bg: c.surface, min: 7 },
    { name: 'second ink on background', fg: c.ink2, bg: c.bg, min: 4.5 },
    { name: 'second ink on card', fg: c.ink2, bg: c.surface, min: 4.5 },
    { name: 'text on accent', fg: c.onAccent, bg: c.accent, min: 4.5 },
    { name: 'accent text on background', fg: c.accentInk, bg: c.bg, min: 4.5 },
    { name: 'accent text on card', fg: c.accentInk, bg: c.surface, min: 4.5 },
    { name: 'white on deep', fg: '#ffffff', bg: c.deep, min: 4.5 },
    { name: 'white on done', fg: '#ffffff', bg: c.ok, min: 4.5 },
    { name: 'white on hero start', fg: c.heroInk, bg: c.heroA, min: 4.5 },
    { name: 'white on hero end', fg: c.heroInk, bg: c.heroB, min: 4.5 },
  ];
}

/** The contrast ratio of two `#rrggbb` colours. */
export const contrastOf = (a: string, b: string): number => contrastRatio(hex(a), hex(b));
