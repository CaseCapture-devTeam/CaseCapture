/** Tooth chart data: the fixed status list, the stored shape (always by FDI number) and tolerant reading of it. */
import { both, pick, type L10n, type Lang } from '../schema';
import {
  DENTITIONS,
  NUMBERING_SYSTEMS,
  compareFdi,
  dentitionNeeded,
  isValidFdi,
  toothText,
  type Dentition,
  type NumberingSystem,
} from './numbering';

export const TOOTH_STATUS_IDS = [
  'missing',
  'caries',
  'restoration',
  'rct',
  'crown',
  'abutment',
  'pontic',
  'implant',
  'impacted',
  'extraction',
  'mobile',
  'fractured',
  'other',
] as const;
export type ToothStatusId = (typeof TOOTH_STATUS_IDS)[number];

export interface ToothStatusDef {
  id: ToothStatusId;
  /** Full name (legend, popover, accessible label). */
  label: L10n;
  /** Short name for the summary table on the slide. */
  short: L10n;
  /** Print-safe colour (the exported picture never uses theme tokens). */
  print: string;
  /** Theme token the on-screen chart uses (light and dark follow the token). */
  token: string;
}

/**
 * The fixed list. Colour is never the only cue: every status also has its own mark shape (see `art.ts`) and a name.
 * `print` values are the light-mode values of the matching tokens, kept literal so the picture looks the same everywhere.
 */
export const TOOTH_STATUSES: readonly ToothStatusDef[] = [
  { id: 'missing', label: both('Missing', 'مفقود'), short: both('Missing', 'مفقود'), print: '64748B', token: '--text-3' },
  { id: 'caries', label: both('Caries', 'تسوس'), short: both('Caries', 'تسوس'), print: 'B91C1C', token: '--danger' },
  { id: 'restoration', label: both('Restoration / filling', 'حشوة / ترميم'), short: both('Restoration', 'حشوة'), print: '0780A6', token: '--accent' },
  { id: 'rct', label: both('Root canal treated', 'معالج لبياً (علاج جذور)'), short: both('Root canal', 'علاج جذور'), print: '6D5BD0', token: '--chart-2' },
  { id: 'crown', label: both('Crown', 'تاج'), short: both('Crown', 'تاج'), print: 'B7791F', token: '--warn' },
  { id: 'abutment', label: both('Bridge abutment', 'دعامة جسر'), short: both('Bridge abutment', 'دعامة جسر'), print: 'B7791F', token: '--warn' },
  { id: 'pontic', label: both('Bridge pontic', 'وسيط جسر'), short: both('Bridge pontic', 'وسيط جسر'), print: 'B7791F', token: '--warn' },
  { id: 'implant', label: both('Implant', 'زرعة'), short: both('Implant', 'زرعة'), print: '475569', token: '--text-2' },
  { id: 'impacted', label: both('Impacted', 'مطمور'), short: both('Impacted', 'مطمور'), print: '047857', token: '--ok' },
  { id: 'extraction', label: both('Extraction planned', 'خلع مخطط'), short: both('Extraction', 'خلع'), print: 'D4372C', token: '--danger' },
  { id: 'mobile', label: both('Mobile', 'متحرك'), short: both('Mobile', 'متحرك'), print: '0896C0', token: '--brand-cyan' },
  { id: 'fractured', label: both('Fractured', 'مكسور'), short: both('Fractured', 'مكسور'), print: '16191F', token: '--text' },
  { id: 'other', label: both('Other (note)', 'أخرى (ملاحظة)'), short: both('Other', 'أخرى'), print: '5C6879', token: '--text-3' },
];
const STATUS_BY_ID = new Map(TOOTH_STATUSES.map((s) => [s.id, s]));
export const statusDef = (id: ToothStatusId): ToothStatusDef => STATUS_BY_ID.get(id)!;
const isStatusId = (x: unknown): x is ToothStatusId => typeof x === 'string' && STATUS_BY_ID.has(x as ToothStatusId);
const STATUS_RANK = new Map(TOOTH_STATUS_IDS.map((s, i) => [s, i]));

export const NOTE_MAX = 60;

export interface ToothEntry {
  status: ToothStatusId[];
  note?: string;
}

/** What is stored for the tooth chart. Keys are FDI numbers whatever system is shown. */
export interface ToothChartData {
  formatVersion: 1;
  system: NumberingSystem;
  dentition: Dentition;
  teeth: Record<string, ToothEntry>;
}

const isRecord = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);

/** System stored in `raw`, if it has one (a new chart has none and takes the dentist's saved preference). */
export function storedSystem(raw: unknown): NumberingSystem | undefined {
  return isRecord(raw) && NUMBERING_SYSTEMS.includes(raw.system as NumberingSystem) ? (raw.system as NumberingSystem) : undefined;
}

/** Whatever is stored (nothing, an old shape, garbage) → a clean chart. Keeps unknown top-level keys. Never throws. */
export function parseToothChart(raw: unknown): ToothChartData {
  const rec = isRecord(raw) ? raw : {};
  const teeth: Record<string, ToothEntry> = {};
  const src = isRecord(rec.teeth) ? rec.teeth : {};
  for (const fdi of Object.keys(src).filter(isValidFdi).sort(compareFdi)) {
    const e = src[fdi];
    if (!isRecord(e)) continue;
    const list = Array.isArray(e.status) ? e.status : typeof e.status === 'string' ? [e.status] : [];
    const status = [...new Set(list.filter(isStatusId))].sort((a, b) => STATUS_RANK.get(a)! - STATUS_RANK.get(b)!);
    const note = typeof e.note === 'string' ? e.note.trim().slice(0, NOTE_MAX) : '';
    if (!status.length) continue;
    teeth[fdi] = { status, ...(note && status.includes('other') ? { note } : {}) };
  }
  const needed = dentitionNeeded(Object.keys(teeth));
  let dentition: Dentition = DENTITIONS.includes(rec.dentition as Dentition) ? (rec.dentition as Dentition) : needed;
  // The chart must never hide a tooth that has a status.
  if (Object.keys(teeth).length && dentition !== needed && dentition !== 'mixed') dentition = 'mixed';
  const { system: _s, dentition: _d, teeth: _t, formatVersion: _f, ...unknown } = rec;
  return { ...unknown, formatVersion: 1, system: storedSystem(rec) ?? 'FDI', dentition, teeth };
}

export const hasToothData = (raw: unknown): boolean => Object.keys(parseToothChart(raw).teeth).length > 0;

/** Teeth that carry a status, in chart order. */
export const recordedTeeth = (data: ToothChartData): string[] => Object.keys(data.teeth).sort(compareFdi);

export interface StatusSummary {
  status: ToothStatusId;
  label: L10n;
  short: L10n;
  /** FDI numbers in chart order. */
  teeth: string[];
}

/** Teeth per status, in the fixed status order; statuses nobody has are left out. */
export function summarize(data: ToothChartData): StatusSummary[] {
  return TOOTH_STATUSES.map((def) => ({
    status: def.id,
    label: def.label,
    short: def.short,
    teeth: recordedTeeth(data).filter((t) => data.teeth[t].status.includes(def.id)),
  })).filter((s) => s.teeth.length > 0);
}

/** The teeth of one status as text, numbered the way the chart shows them; a note on an "other" tooth follows in brackets. */
export function teethText(data: ToothChartData, s: StatusSummary): string {
  return s.teeth
    .map((t) => {
      const note = s.status === 'other' ? data.teeth[t]?.note : undefined;
      return toothText(t, data.system) + (note ? ` (${note})` : '');
    })
    .join(', ');
}

/** "Missing: 18, 28 · Caries: 16, 36", numbered the way the chart shows them. */
export function summaryLine(data: ToothChartData, lang: Lang): string {
  return summarize(data)
    .map((s) => `${pick(s.short, lang)}: ${teethText(data, s)}`)
    .join(' · ');
}

/** Set (or clear) one status on several teeth at once. Returns a new chart; the input is not changed. */
export function applyStatus(data: ToothChartData, teeth: readonly string[], status: ToothStatusId, on: boolean): ToothChartData {
  const next: Record<string, ToothEntry> = { ...data.teeth };
  for (const t of teeth) {
    if (!isValidFdi(t)) continue;
    const cur = next[t] ?? { status: [] };
    const has = cur.status.includes(status);
    if (on === has) continue;
    const list = (on ? [...cur.status, status] : cur.status.filter((s) => s !== status)).sort((a, b) => STATUS_RANK.get(a)! - STATUS_RANK.get(b)!);
    if (!list.length) delete next[t];
    else next[t] = { status: list, ...(list.includes('other') && cur.note ? { note: cur.note } : {}) };
  }
  return { ...data, teeth: next };
}

export function setNote(data: ToothChartData, tooth: string, note: string): ToothChartData {
  const cur = data.teeth[tooth];
  if (!cur || !cur.status.includes('other')) return data;
  const text = note.slice(0, NOTE_MAX);
  return { ...data, teeth: { ...data.teeth, [tooth]: { status: cur.status, ...(text.trim() ? { note: text } : {}) } } };
}

export const clearTooth = (data: ToothChartData, tooth: string): ToothChartData => {
  const next = { ...data.teeth };
  delete next[tooth];
  return { ...data, teeth: next };
};
