/**
 * Periodontal chart data: what is stored, tolerant reading of it, the standard charting order and the small edits the form makes.
 * Pure functions, no UI. Teeth are stored by FDI number (permanent teeth only); sites are numbered 0–5:
 *   0 MB · 1 B · 2 DB   (buccal side: mesio-buccal, mid-buccal, disto-buccal)
 *   3 ML/MP · 4 L/P · 5 DL/DP   (lingual side for the lower arch, palatal for the upper)
 * "Mesial" always means toward the midline, so the same site number means the same place on every tooth.
 */
import { EXTENT_OPTIONS, GRADE_OPTIONS, PERIO_NORMS } from '../norms.perio';
import { hasRoot, parseToothChart } from '../teeth/model';
import { ARCH_ORDER, NUMBERING_SYSTEMS, compareFdi, isPrimary, isValidFdi, isUpper, positionOf, quadrantOf, toothType, type NumberingSystem } from '../teeth/numbering';

export const SITE_COUNT = 6;
export type SiteIndex = 0 | 1 | 2 | 3 | 4 | 5;
export const SITES: readonly SiteIndex[] = [0, 1, 2, 3, 4, 5];

/** The four surfaces of the charting tabs. */
export type Surface = 'UB' | 'UP' | 'LL' | 'LB';
export const SURFACES: readonly Surface[] = ['UB', 'UP', 'LL', 'LB'];
export const surfaceArch = (s: Surface): 'upper' | 'lower' => (s === 'UB' || s === 'UP' ? 'upper' : 'lower');
/** Buccal sites are 0–2, the other side (lingual, or palatal in the upper arch) 3–5. */
export const surfaceSide = (s: Surface): 'buccal' | 'lingual' => (s === 'UB' || s === 'LB' ? 'buccal' : 'lingual');

/**
 * The direction each surface is charted in, as the viewer sees the chart (patient's right on the viewer's left):
 * upper buccal left→right on screen (patient right → left), upper palatal back again, lower lingual from the patient's right,
 * lower buccal back again. One continuous serpentine, so the probe never jumps across the mouth.
 */
export const SURFACE_DIRECTION: Record<Surface, 'ltr' | 'rtl'> = { UB: 'ltr', UP: 'rtl', LL: 'ltr', LB: 'rtl' };

export type SmokingLevel = 'none' | 'light' | 'heavy';
export type DiabetesLevel = 'none' | 'controlled' | 'uncontrolled';

export interface PerioTooth {
  /** Probing depth per site (mm), `null` = not probed. Always 6 entries. */
  pd: (number | null)[];
  /** Site numbers that bled on probing, ascending. */
  bop: number[];
  /**
   * Gingival margin position in mm below the cemento-enamel junction (recession): buccal side and lingual / palatal side.
   * 0 = margin at the CEJ; a NEGATIVE number = margin above the CEJ (healthy gingiva usually covers it). Absent = not measured (0 is a real answer).
   */
  recB?: number;
  recL?: number;
  mob?: number;
  fur?: number;
  plaque?: boolean;
}

/** A value the dentist confirmed after the app suggested one (the same shape the schema tools store for a proposal). */
export interface StoredChoice {
  value: string;
  decision: 'accepted' | 'overridden' | 'chosen';
  suggested?: string;
}

export interface PerioChartData {
  formatVersion: 1;
  teeth: Record<string, PerioTooth>;
  /** Radiographic bone loss at the most affected tooth, % of the root length (whole numbers 0–100). */
  boneLossPct?: number;
  /** Teeth lost because of periodontitis. */
  teethLost?: number;
  /** The grade the dentist confirmed (A / B / C). */
  grade?: StoredChoice;
  /** The extent the dentist confirmed (localized / generalized / molarIncisor). */
  extentPattern?: StoredChoice;
  /** Third molars are left off the chart unless asked for (or they already have readings). */
  thirdMolars?: boolean;
  /** The numbering the chart is shown in (taken from the dentist's preference when the chart is first filled). */
  system?: NumberingSystem;
  /** The dentist confirms plaque was assessed for the whole mouth, so the full-mouth plaque score may be printed (default off; ticks alone are a count). */
  plaqueWholeMouth?: boolean;
  smoking?: SmokingLevel;
  diabetes?: DiabetesLevel;
  _dismissed?: string[];
  [unknown: string]: unknown;
}

const isRecord = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const intIn = (v: unknown, lo: number, hi: number): number | undefined => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isInteger(n) && n >= lo && n <= hi ? n : undefined;
};

export const isChartable = (fdi: string): boolean => isValidFdi(fdi) && !isPrimary(fdi);
export const isThirdMolar = (fdi: string): boolean => isChartable(fdi) && positionOf(fdi) === 8;
/** Molars and upper premolars can record a furcation. */
export const canHaveFurcation = (fdi: string): boolean => isChartable(fdi) && (toothType(fdi) === 'molar' || (toothType(fdi) === 'premolar' && isUpper(fdi)));

const blankTooth = (): PerioTooth => ({ pd: Array<number | null>(SITE_COUNT).fill(null), bop: [] });
const SMOKING: readonly SmokingLevel[] = ['none', 'light', 'heavy'];
const DIABETES: readonly DiabetesLevel[] = ['none', 'controlled', 'uncontrolled'];

/** Does this tooth entry hold anything? */
export const toothHasData = (t: PerioTooth | undefined): boolean => !!t && (t.pd.some((v) => v !== null) || t.bop.length > 0 || t.recB !== undefined || t.recL !== undefined || (t.mob ?? 0) > 0 || (t.fur ?? 0) > 0 || !!t.plaque);

function parseTooth(fdi: string, raw: unknown): PerioTooth | null {
  if (!isRecord(raw)) return null;
  const pdIn = Array.isArray(raw.pd) ? raw.pd : [];
  const t = blankTooth();
  for (let i = 0; i < SITE_COUNT; i++) t.pd[i] = intIn(pdIn[i], 0, PERIO_NORMS.maxPd) ?? null;
  const bop = Array.isArray(raw.bop) ? raw.bop : [];
  t.bop = [...new Set(bop.map((v) => intIn(v, 0, SITE_COUNT - 1)).filter((v): v is number => v !== undefined))].sort((a, b) => a - b);
  const recB = intIn(raw.recB, -PERIO_NORMS.maxCoronal, PERIO_NORMS.maxRecession);
  const recL = intIn(raw.recL, -PERIO_NORMS.maxCoronal, PERIO_NORMS.maxRecession);
  if (recB !== undefined) t.recB = recB;
  if (recL !== undefined) t.recL = recL;
  const mob = intIn(raw.mob, 0, PERIO_NORMS.maxMobility);
  if (mob) t.mob = mob;
  const fur = intIn(raw.fur, 0, PERIO_NORMS.maxFurcation);
  if (fur && canHaveFurcation(fdi)) t.fur = fur;
  if (raw.plaque === true) t.plaque = true;
  return toothHasData(t) ? t : null;
}

/** Whatever is stored (nothing, an old shape, garbage) → a clean chart. Keeps unknown top-level keys. Never throws. */
export function parsePerioChart(raw: unknown): PerioChartData {
  const rec = isRecord(raw) ? raw : {};
  const teeth: Record<string, PerioTooth> = {};
  const src = isRecord(rec.teeth) ? rec.teeth : {};
  for (const fdi of Object.keys(src).filter(isChartable).sort(compareFdi)) {
    const t = parseTooth(fdi, src[fdi]);
    if (t) teeth[fdi] = t;
  }
  const { teeth: _t, formatVersion: _f, thirdMolars, plaqueWholeMouth, system, smoking, diabetes, boneLossPct, teethLost, grade, extentPattern, _dismissed, ...unknown } = rec;
  const out: PerioChartData = { ...unknown, formatVersion: 1, teeth };
  if (thirdMolars === true) out.thirdMolars = true;
  if (NUMBERING_SYSTEMS.includes(system as NumberingSystem)) out.system = system as NumberingSystem;
  if (plaqueWholeMouth === true) out.plaqueWholeMouth = true;
  if (SMOKING.includes(smoking as SmokingLevel) && smoking !== undefined) out.smoking = smoking as SmokingLevel;
  if (DIABETES.includes(diabetes as DiabetesLevel) && diabetes !== undefined) out.diabetes = diabetes as DiabetesLevel;
  const bone = intIn(boneLossPct, 0, PERIO_NORMS.maxBoneLossPct);
  if (bone !== undefined) out.boneLossPct = bone;
  const lost = intIn(teethLost, 0, PERIO_NORMS.maxTeethLost);
  if (lost !== undefined) out.teethLost = lost;
  const g = parseChoice(grade, GRADE_OPTIONS);
  if (g) out.grade = g;
  const e = parseChoice(extentPattern, EXTENT_OPTIONS);
  if (e) out.extentPattern = e;
  if (Array.isArray(_dismissed)) out._dismissed = _dismissed.filter((x): x is string => typeof x === 'string').slice(0, 200);
  return out;
}

function parseChoice(raw: unknown, options: readonly { value: string }[]): StoredChoice | undefined {
  const rec = isRecord(raw) ? raw : typeof raw === 'string' ? { value: raw } : undefined;
  if (!rec || typeof rec.value !== 'string' || !options.some((o) => o.value === rec.value)) return undefined;
  const decision = rec.decision === 'accepted' || rec.decision === 'overridden' ? rec.decision : 'chosen';
  const out: StoredChoice = { value: rec.value, decision };
  if (decision !== 'chosen' && typeof rec.suggested === 'string' && options.some((o) => o.value === rec.suggested)) out.suggested = rec.suggested;
  return out;
}

export const hasPerioData = (raw: unknown): boolean => {
  const d = parsePerioChart(raw);
  return Object.keys(d.teeth).length > 0 || d.smoking !== undefined || d.diabetes !== undefined || d.boneLossPct !== undefined || d.teethLost !== undefined || !!d.grade || !!d.extentPattern;
};

/* ---------------------------------------------------------------- which teeth are on the chart */

/** Teeth the tooth chart says are not there for probing: missing, a bridge pontic, or an implant. */
export function absentTeeth(toothChartRaw: unknown): Set<string> {
  const out = new Set<string>();
  for (const [fdi, e] of Object.entries(parseToothChart(toothChartRaw).teeth)) if (hasRoot(e.status, 'missing') || hasRoot(e.status, 'pontic') || hasRoot(e.status, 'implant')) out.add(fdi);
  return out;
}

/**
 * The permanent teeth the chart shows, in chart order: all but the third molars (those join when switched on or when they already
 * have readings), without the teeth that are absent.
 */
export function chartTeeth(data: PerioChartData, absent: ReadonlySet<string>): string[] {
  const all = [...ARCH_ORDER.permanent.upper, ...ARCH_ORDER.permanent.lower];
  return all.filter((t) => !absent.has(t) && (!isThirdMolar(t) || data.thirdMolars || toothHasData(data.teeth[t])));
}

/* ---------------------------------------------------------------- order of entry */

/** Which tooth half of the chart a tooth sits in as the viewer sees it: patient's right quadrants (1, 4) are on the viewer's left. */
const onViewerLeft = (fdi: string): boolean => quadrantOf(fdi) === 'UR' || quadrantOf(fdi) === 'LR';

/** The three site numbers of a tooth on one side, left → right as the viewer sees them (distal first on the viewer's left half). */
export function displaySites(fdi: string, side: 'buccal' | 'lingual'): [SiteIndex, SiteIndex, SiteIndex] {
  const b = side === 'buccal' ? 0 : 3;
  return onViewerLeft(fdi) ? [(b + 2) as SiteIndex, (b + 1) as SiteIndex, b as SiteIndex] : [b as SiteIndex, (b + 1) as SiteIndex, (b + 2) as SiteIndex];
}

export interface SiteRef {
  tooth: string;
  site: SiteIndex;
}

/** The surface's teeth as drawn (viewer's left → right), present teeth only. */
export function surfaceTeeth(surface: Surface, teeth: readonly string[]): string[] {
  const have = new Set(teeth);
  return ARCH_ORDER.permanent[surfaceArch(surface)].filter((t) => have.has(t));
}

/** The charting order of one surface: every site of every present tooth, in the order the probe travels. */
export function chartingPath(surface: Surface, teeth: readonly string[]): SiteRef[] {
  const side = surfaceSide(surface);
  const ordered = surfaceTeeth(surface, teeth);
  const rtl = SURFACE_DIRECTION[surface] === 'rtl';
  const list = rtl ? [...ordered].reverse() : ordered;
  return list.flatMap((tooth) => {
    const sites = displaySites(tooth, side);
    return (rtl ? [...sites].reverse() : sites).map((site) => ({ tooth, site }));
  });
}

/** Short site names: MB, B, DB · ML/MP, L/P, DL/DP. */
export function siteName(site: SiteIndex, upper: boolean): string {
  return ['MB', 'B', 'DB', upper ? 'MP' : 'ML', upper ? 'P' : 'L', upper ? 'DP' : 'DL'][site];
}

/** The surface a site number belongs to for a tooth (for the recession a site uses). */
export const sideOfSite = (site: number): 'buccal' | 'lingual' => (site < 3 ? 'buccal' : 'lingual');
/** Mid sites are the buccal / oral ones; the others are interdental. */
export const isInterdental = (site: number): boolean => site % 3 !== 1;

/* ---------------------------------------------------------------- edits (return a new chart; the input is never changed) */

function withTooth(data: PerioChartData, fdi: string, edit: (t: PerioTooth) => void): PerioChartData {
  if (!isChartable(fdi)) return data;
  const cur = data.teeth[fdi];
  const t: PerioTooth = cur ? { ...cur, pd: [...cur.pd], bop: [...cur.bop] } : blankTooth();
  edit(t);
  const teeth = { ...data.teeth };
  if (toothHasData(t)) teeth[fdi] = t;
  else delete teeth[fdi];
  return { ...data, teeth };
}

export const setPd = (data: PerioChartData, fdi: string, site: SiteIndex, value: number | null): PerioChartData =>
  withTooth(data, fdi, (t) => {
    t.pd[site] = value === null ? null : Math.min(PERIO_NORMS.maxPd, Math.max(0, Math.round(value)));
  });

export const toggleBop = (data: PerioChartData, fdi: string, site: SiteIndex): PerioChartData =>
  withTooth(data, fdi, (t) => {
    t.bop = t.bop.includes(site) ? t.bop.filter((s) => s !== site) : [...t.bop, site].sort((a, b) => a - b);
  });

export const setRecession = (data: PerioChartData, fdi: string, side: 'buccal' | 'lingual', value: number | undefined): PerioChartData =>
  withTooth(data, fdi, (t) => {
    const key = side === 'buccal' ? 'recB' : 'recL';
    if (value === undefined) delete t[key];
    else t[key] = Math.min(PERIO_NORMS.maxRecession, Math.max(-PERIO_NORMS.maxCoronal, Math.round(value)));
  });

export const setMobility = (data: PerioChartData, fdi: string, grade: number): PerioChartData =>
  withTooth(data, fdi, (t) => {
    if (grade > 0) t.mob = Math.min(PERIO_NORMS.maxMobility, Math.round(grade));
    else delete t.mob;
  });

export const setFurcation = (data: PerioChartData, fdi: string, degree: number): PerioChartData =>
  withTooth(data, fdi, (t) => {
    if (degree > 0 && canHaveFurcation(fdi)) t.fur = Math.min(PERIO_NORMS.maxFurcation, Math.round(degree));
    else delete t.fur;
  });

export const setBoneLoss = (data: PerioChartData, value: number | undefined): PerioChartData => {
  const { boneLossPct: _b, ...rest } = data;
  return value === undefined ? (rest as PerioChartData) : { ...rest, boneLossPct: Math.min(PERIO_NORMS.maxBoneLossPct, Math.max(0, Math.round(value))) };
};

export const setTeethLost = (data: PerioChartData, value: number | undefined): PerioChartData => {
  const { teethLost: _t, ...rest } = data;
  return value === undefined ? (rest as PerioChartData) : { ...rest, teethLost: Math.min(PERIO_NORMS.maxTeethLost, Math.max(0, Math.round(value))) };
};

/** Store (or, with `undefined`, clear) the dentist's confirmed grade or extent. */
export const setChoice = (data: PerioChartData, key: 'grade' | 'extentPattern', value: StoredChoice | undefined): PerioChartData => {
  const { [key]: _old, ...rest } = data;
  return value === undefined ? (rest as PerioChartData) : { ...rest, [key]: value };
};

/** The dentist says plaque was (or was not) assessed for the whole mouth. */
export const setPlaqueWholeMouth = (data: PerioChartData, on: boolean): PerioChartData => {
  const { plaqueWholeMouth: _p, ...rest } = data;
  return on ? { ...rest, plaqueWholeMouth: true } : (rest as PerioChartData);
};

export const setPlaque = (data: PerioChartData, fdi: string, on: boolean): PerioChartData =>
  withTooth(data, fdi, (t) => {
    if (on) t.plaque = true;
    else delete t.plaque;
  });

