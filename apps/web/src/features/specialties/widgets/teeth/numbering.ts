/**
 * Tooth numbering systems. Every tooth is STORED by its FDI two-digit number ("16" = upper right first molar); the
 * dentist's chosen system only changes what is shown. Pure functions, no UI.
 *
 * FDI: first digit = quadrant (1 upper right, 2 upper left, 3 lower left, 4 lower right; primary 5, 6, 7, 8),
 *      second digit = position from the midline (1..8; primary 1..5).
 * Universal: permanent 1..32 clockwise from the upper right third molar; primary letters A..T.
 * Palmer: the quadrant (a bracket) plus the position 1..8 (permanent) or A..E (primary).
 */

export type NumberingSystem = 'FDI' | 'Universal' | 'Palmer';
export type Dentition = 'permanent' | 'primary' | 'mixed';
export type Quadrant = 'UR' | 'UL' | 'LL' | 'LR';

export const NUMBERING_SYSTEMS: readonly NumberingSystem[] = ['FDI', 'Universal', 'Palmer'];
/** The system a dentist who never chose one sees, in every case old or new (the stored teeth are FDI whatever is shown). */
export const DEFAULT_SYSTEM: NumberingSystem = 'Palmer';

let chosenSystem: NumberingSystem | null = null;
/** The dentist's own choice of system (an account preference, see prefs/numberingChoice.ts): told here once it is read and whenever it changes. */
export function setChosenSystem(s: NumberingSystem | null | undefined): void {
  chosenSystem = s && NUMBERING_SYSTEMS.includes(s) ? s : null;
}
/**
 * The system to show when nothing more specific says otherwise: the dentist's own choice, else Palmer. Every fallback in the app asks this one
 * function, so pop-ups, plan lines, steps, Track, the patient page and the exports all agree.
 */
export const defaultSystem = (): NumberingSystem => chosenSystem ?? DEFAULT_SYSTEM;
export const DENTITIONS: readonly Dentition[] = ['permanent', 'primary', 'mixed'];

const range = (from: number, to: number): number[] => {
  const out: number[] = [];
  const step = from <= to ? 1 : -1;
  for (let n = from; step > 0 ? n <= to : n >= to; n += step) out.push(n);
  return out;
};
const fdiRow = (quadrant: number, positions: number[]) => positions.map((p) => `${quadrant}${p}`);

/** As the VIEWER sees an upper arch: the patient's right is on the viewer's left, so quadrant 1 is drawn 18 → 11. */
export const ARCH_ORDER = {
  permanent: {
    upper: [...fdiRow(1, range(8, 1)), ...fdiRow(2, range(1, 8))],
    lower: [...fdiRow(4, range(8, 1)), ...fdiRow(3, range(1, 8))],
  },
  primary: {
    upper: [...fdiRow(5, range(5, 1)), ...fdiRow(6, range(1, 5))],
    lower: [...fdiRow(8, range(5, 1)), ...fdiRow(7, range(1, 5))],
  },
} as const;

export const PERMANENT_FDI: readonly string[] = [...ARCH_ORDER.permanent.upper, ...ARCH_ORDER.permanent.lower];
export const PRIMARY_FDI: readonly string[] = [...ARCH_ORDER.primary.upper, ...ARCH_ORDER.primary.lower];
const ALL_FDI = new Set<string>([...PERMANENT_FDI, ...PRIMARY_FDI]);

export const isValidFdi = (s: unknown): s is string => typeof s === 'string' && ALL_FDI.has(s);
export const isPrimary = (fdi: string): boolean => /^[5-8]/.test(fdi);

/** Sort key that follows the chart: upper right → upper left, then lower right → lower left, permanent before primary. */
const CHART_RANK = new Map<string, number>(
  [...ARCH_ORDER.permanent.upper, ...ARCH_ORDER.permanent.lower, ...ARCH_ORDER.primary.upper, ...ARCH_ORDER.primary.lower].map((f, i) => [f, i]),
);
export const compareFdi = (a: string, b: string): number => (CHART_RANK.get(a) ?? 999) - (CHART_RANK.get(b) ?? 999);

export function quadrantOf(fdi: string): Quadrant {
  const q = Number(fdi[0]);
  return q === 1 || q === 5 ? 'UR' : q === 2 || q === 6 ? 'UL' : q === 3 || q === 7 ? 'LL' : 'LR';
}
/** Position from the midline: 1 = central incisor. */
export const positionOf = (fdi: string): number => Number(fdi[1]);

export type ToothType = 'incisor' | 'canine' | 'premolar' | 'molar';
export function toothType(fdi: string): ToothType {
  const p = positionOf(fdi);
  if (p <= 2) return 'incisor';
  if (p === 3) return 'canine';
  if (isPrimary(fdi)) return 'molar';
  return p <= 5 ? 'premolar' : 'molar';
}
export const isUpper = (fdi: string): boolean => quadrantOf(fdi) === 'UR' || quadrantOf(fdi) === 'UL';

const LETTERS = 'ABCDEFGHIJKLMNOPQRST';

export function fdiToUniversal(fdi: string): string {
  if (!isValidFdi(fdi)) return '';
  const q = Number(fdi[0]);
  const n = Number(fdi[1]);
  if (q <= 4) return String(q === 1 ? 9 - n : q === 2 ? 8 + n : q === 3 ? 16 + (9 - n) : 24 + n);
  const idx = q === 5 ? 5 - n : q === 6 ? 4 + n : q === 7 ? 10 + (5 - n) : 14 + n;
  return LETTERS[idx];
}

export function universalToFdi(u: string): string | null {
  const s = String(u).trim().toUpperCase();
  for (const fdi of ALL_FDI) if (fdiToUniversal(fdi) === s) return fdi;
  return null;
}

/** Palmer position character: 1..8 for permanent teeth, A..E for primary ones. */
const fdiToPalmerPosition = (fdi: string): string => (isPrimary(fdi) ? 'ABCDE'[positionOf(fdi) - 1] : String(positionOf(fdi)));

/** Text form of a tooth number: "16" · "3" / "A" · "UR6" / "ULA". */
export function toothText(fdi: string, system: NumberingSystem): string {
  if (!isValidFdi(fdi)) return fdi;
  if (system === 'FDI') return fdi;
  if (system === 'Universal') return fdiToUniversal(fdi);
  return `${quadrantOf(fdi)}${fdiToPalmerPosition(fdi)}`;
}

/** The big character drawn on the chart (Palmer's bracket is drawn separately, around this character). */
export function toothGlyph(fdi: string, system: NumberingSystem): string {
  if (system === 'FDI') return fdi;
  if (system === 'Universal') return fdiToUniversal(fdi);
  return fdiToPalmerPosition(fdi);
}

const QUADRANT_WORDS: Record<Quadrant, { en: string; ar: string }> = {
  UR: { en: 'upper right', ar: 'أعلى اليمين' },
  UL: { en: 'upper left', ar: 'أعلى اليسار' },
  LL: { en: 'lower left', ar: 'أسفل اليسار' },
  LR: { en: 'lower right', ar: 'أسفل اليمين' },
};
const quadrantWords = (q: Quadrant, lang: 'en' | 'ar'): string => QUADRANT_WORDS[q][lang];

/** Reverse of {@link toothText}: "UR6", "3", "A" or "16" → FDI, or null. Case-insensitive; `system` says how to read digits. */
export function parseToothText(text: string, system: NumberingSystem): string | null {
  const s = String(text).trim().toUpperCase();
  if (!s) return null;
  if (system === 'FDI') return isValidFdi(s) ? s : null;
  if (system === 'Universal') return universalToFdi(s);
  const m = /^(UR|UL|LL|LR)([1-8A-E])$/.exec(s);
  if (!m) return null;
  const q = m[1] as Quadrant;
  const pos = m[2];
  const permanent = /\d/.test(pos);
  const base = permanent ? { UR: 1, UL: 2, LL: 3, LR: 4 }[q] : { UR: 5, UL: 6, LL: 7, LR: 8 }[q];
  const fdi = `${base}${permanent ? pos : 'ABCDE'.indexOf(pos) + 1}`;
  return isValidFdi(fdi) ? fdi : null;
}

/** The teeth a dentition shows: permanent (32), primary (20) or both (52). */
export function teethOf(d: Dentition): string[] {
  return d === 'permanent' ? [...PERMANENT_FDI] : d === 'primary' ? [...PRIMARY_FDI] : [...PERMANENT_FDI, ...PRIMARY_FDI];
}

/** Which dentition a set of recorded teeth needs at least (so a chart never hides a tooth that has a status). */
export function dentitionNeeded(teeth: string[]): Dentition {
  const hasP = teeth.some(isPrimary);
  const hasT = teeth.some((t) => !isPrimary(t));
  return hasP && hasT ? 'mixed' : hasP ? 'primary' : 'permanent';
}

const POSITION_NAMES = {
  permanent: {
    en: ['central incisor', 'lateral incisor', 'canine', 'first premolar', 'second premolar', 'first molar', 'second molar', 'third molar'],
    ar: ['القاطع المركزي', 'القاطع الجانبي', 'الناب', 'الضاحك الأول', 'الضاحك الثاني', 'الرحى الأولى', 'الرحى الثانية', 'الرحى الثالثة'],
  },
  primary: {
    en: ['central incisor', 'lateral incisor', 'canine', 'first molar', 'second molar'],
    ar: ['القاطع المركزي', 'القاطع الجانبي', 'الناب', 'الرحى الأولى', 'الرحى الثانية'],
  },
} as const;

/** "Upper right first molar" / "الرحى الأولى — أعلى اليمين": the plain-language name of a tooth (for titles and screen readers). */
export function toothName(fdi: string, lang: 'en' | 'ar'): string {
  if (!isValidFdi(fdi)) return fdi;
  const pos = POSITION_NAMES[isPrimary(fdi) ? 'primary' : 'permanent'][lang][positionOf(fdi) - 1];
  const quad = quadrantWords(quadrantOf(fdi), lang);
  if (lang === 'ar') return `${isPrimary(fdi) ? 'اللبني ' : ''}${pos} — ${quad}`.trim();
  const text = `${quad} ${isPrimary(fdi) ? 'primary ' : ''}${pos}`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * The title of ONE tooth, said once and short: Palmer "Upper right 3" / "أعلى اليمين 3" (a baby tooth: "Upper right C"). The other systems have no
 * words of their own: null, and the caller writes the number its own way. Lists use {@link toothText} ("UR3, UL3").
 */
export function toothTitle(fdi: string, system: NumberingSystem, lang: 'en' | 'ar'): string | null {
  if (system !== 'Palmer' || !isValidFdi(fdi)) return null;
  const quad = quadrantWords(quadrantOf(fdi), lang);
  return `${lang === 'ar' ? quad : quad.charAt(0).toUpperCase() + quad.slice(1)} ${fdiToPalmerPosition(fdi)}`;
}
