/**
 * Tooth chart data: the option tree of findings (the 13 built-in roots and their branches), the stored shape (always by FDI number)
 * and tolerant reading of it. A tooth stores the LEAF id of what it holds ("caries.deep"), never together with its own ancestor or descendant; the chart carries a
 * `labels` snapshot for options outside the built-in tree, so a file read elsewhere still names them.
 */
import { TOOTH_OPTION_ID_RE, rootOf, walkOrder, type ToothOptionLabels, type ToothOptionTree } from '@casecapture/shared';
import { pick, type L10n, type Lang } from '../schema';
import { BUILTIN_TREE } from './builtinTree';
import { DEFAULT_FIRST_FINDINGS, FIRST_FINDINGS_BY_SPECIALTY, TOOTH_STATUSES, TOOTH_STATUS_IDS, type ToothStatusDef, type ToothStatusId } from './builtinRoots';
import { addLabels, groupByOption, namesOf, pruneLabels, readIds, readLabels, snapshotFor, withId } from './optionIds';
import { DENTITIONS, NUMBERING_SYSTEMS, compareFdi, dentitionNeeded, isValidFdi, toothText, type Dentition, type NumberingSystem } from './numbering';

// The 13 roots keep living under their old names (they are stored in saved cases and read all over the app).
export { TOOTH_STATUSES, TOOTH_STATUS_IDS };
export type { ToothStatusDef, ToothStatusId };

const STATUS_BY_ID = new Map(TOOTH_STATUSES.map((s) => [s.id, s]));
/** The definition of a BUILT-IN finding (name, colour). An option outside the built-in tree has none: ask the tree (`labelOf`, `markOf`). */
export const statusDef = (id: ToothStatusId): ToothStatusDef => STATUS_BY_ID.get(id)!;

/** Does a tooth's list of options hold this root, or any branch under it? (A rule such as the DMFT count asks about the root: "caries" and "caries.deep" are both caries.) */
export const hasRoot = (ids: readonly string[], root: string): boolean => ids.some((i) => rootOf(i) === root);

/** An option id of the findings tree: a built-in id, a branch ("caries.deep") or an option of the dentist's own. */
export type ToothOptionId = string;

export const NOTE_MAX = 60;

export interface ToothEntry {
  /** The option ids the tooth holds (leaf ids; siblings may coexist, an ancestor and its descendant never), in tree order. */
  status: ToothOptionId[];
  note?: string;
}

/** What is stored for the tooth chart. Keys are FDI numbers whatever system is shown. */
export interface ToothChartData {
  formatVersion: 1;
  system: NumberingSystem;
  dentition: Dentition;
  teeth: Record<string, ToothEntry>;
  /** Names of the options held here that are not in the built-in tree (a dentist's own, or one the owner added). */
  labels?: ToothOptionLabels;
}

const isRecord = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);

/** System stored in `raw`, if it has one (a new chart has none and takes the dentist's saved preference). */
export function storedSystem(raw: unknown): NumberingSystem | undefined {
  return isRecord(raw) && NUMBERING_SYSTEMS.includes(raw.system as NumberingSystem) ? (raw.system as NumberingSystem) : undefined;
}

/**
 * Whatever is stored (nothing, an old shape, garbage) → a clean chart. Keeps unknown top-level keys. Never throws.
 * An option id the tree does not know stays when it is well formed (it may belong to another device's own options); an old chart that
 * holds only the 13 root ids reads exactly as it always did.
 */
export function parseToothChart(raw: unknown, tree: ToothOptionTree = BUILTIN_TREE): ToothChartData {
  const rec = isRecord(raw) ? raw : {};
  const teeth: Record<string, ToothEntry> = {};
  const src = isRecord(rec.teeth) ? rec.teeth : {};
  for (const fdi of Object.keys(src).filter(isValidFdi).sort(compareFdi)) {
    const e = src[fdi];
    if (!isRecord(e)) continue;
    const status = readIds(e.status, tree.findings);
    const note = typeof e.note === 'string' ? e.note.trim().slice(0, NOTE_MAX) : '';
    if (!status.length) continue;
    teeth[fdi] = { status, ...(note && status.includes('other') ? { note } : {}) };
  }
  const needed = dentitionNeeded(Object.keys(teeth));
  let dentition: Dentition = DENTITIONS.includes(rec.dentition as Dentition) ? (rec.dentition as Dentition) : needed;
  // The chart must never hide a tooth that has a status.
  if (Object.keys(teeth).length && dentition !== needed && dentition !== 'mixed') dentition = 'mixed';
  const { system: _s, dentition: _d, teeth: _t, formatVersion: _f, labels: rawLabels, ...unknown } = rec;
  const labels = readLabels('findings', rawLabels, Object.values(teeth).flatMap((t) => t.status));
  return { ...unknown, formatVersion: 1, system: storedSystem(rec) ?? 'FDI', dentition, teeth, ...(labels ? { labels } : {}) };
}

export const hasToothData = (raw: unknown): boolean => Object.keys(parseToothChart(raw).teeth).length > 0;

/** Teeth that carry a status, in chart order. */
export const recordedTeeth = (data: ToothChartData): string[] => Object.keys(data.teeth).sort(compareFdi);

export interface StatusSummary {
  /** The option id (a root such as "caries" or a branch such as "caries.deep"). */
  status: ToothOptionId;
  /** Its root ("caries"). */
  root: string;
  /** Full name for a root, the path ("Caries · deep") for a branch: what the legend prints. */
  label: L10n;
  /** The path with the short names ("Caries · deep"): the summary table and the chips. */
  short: L10n;
  /** Same as `short`. */
  path: L10n;
  /** How a dentist says it on its own ("Calculus", "Stains"; the path where nothing reads better): what the diagnosis, the problem chips and the Records summary print. */
  plain: L10n;
  /** FDI numbers in chart order. */
  teeth: string[];
}

/** Teeth per option, in tree order (a branch right after its root); options nobody has are left out. */
export function summarize(data: ToothChartData, tree: ToothOptionTree = BUILTIN_TREE): StatusSummary[] {
  return groupByOption(tree.findings, recordedTeeth(data), (t) => data.teeth[t].status).map(({ id, teeth }) => ({
    status: id,
    root: rootOf(id),
    ...namesOf(tree.findings, data.labels, id),
    teeth,
  }));
}

/** The full name of an option in both languages: the tree, else the chart's snapshot, else the root's name plus the raw word. Never empty. */
export function labelOf(tree: ToothOptionTree, labels: ToothOptionLabels | undefined, id: ToothOptionId): L10n {
  return namesOf(tree.findings, labels, id).label;
}

/** The path of an option ("Caries · deep"), in both languages. */
export function pathOf(tree: ToothOptionTree, labels: ToothOptionLabels | undefined, id: ToothOptionId): L10n {
  return namesOf(tree.findings, labels, id).path;
}

/** The teeth of one option, one text each, numbered the way the chart shows them; a note on an "other" tooth follows in brackets. */
export function teethChips(data: ToothChartData, s: Pick<StatusSummary, 'status' | 'teeth'>): string[] {
  return s.teeth.map((t) => {
    const note = s.status === 'other' ? data.teeth[t]?.note : undefined;
    return toothText(t, data.system) + (note ? ` (${note})` : '');
  });
}

/** The teeth of one option as text, numbered the way the chart shows them; a note on an "other" tooth follows in brackets. */
export function teethText(data: ToothChartData, s: StatusSummary): string {
  return teethChips(data, s).join(', ');
}

/** "Missing: 18, 28 · Caries · deep: 16, 36", numbered the way the chart shows them. */
export function summaryLine(data: ToothChartData, lang: Lang, tree: ToothOptionTree = BUILTIN_TREE): string {
  return summarize(data, tree)
    .map((s) => `${pick(s.short, lang)}: ${teethText(data, s)}`)
    .join(' · ');
}

/** The root ids a specialty's findings picker lists: its own first (in its own order), the rest in the tree's order, "other" last. */
export function findingsFor(specialtyId: string, tree: ToothOptionTree = BUILTIN_TREE): { main: string[]; more: string[] } {
  const roots = tree.findings.map((n) => n.id);
  const own = tree.firstBySpecialty[specialtyId]?.findings ?? (FIRST_FINDINGS_BY_SPECIALTY[specialtyId] as readonly string[] | undefined) ?? DEFAULT_FIRST_FINDINGS;
  const main = [...new Set(own.filter((i) => i !== 'other' && roots.includes(i)))];
  const more = roots.filter((i) => !main.includes(i) && i !== 'other');
  return { main, more: [...more, ...(roots.includes('other') ? ['other'] : [])] };
}

/**
 * Set (or clear) one option on several teeth at once. Returns a new chart; the input is not changed. Setting an option takes off its own ancestors
 * and descendants only (choosing "caries.deep" takes "caries" off; siblings such as another surface stay); clearing removes only it.
 */
export function applyStatus(data: ToothChartData, teeth: readonly string[], status: ToothOptionId, on: boolean, tree: ToothOptionTree = BUILTIN_TREE): ToothChartData {
  if (!TOOTH_OPTION_ID_RE.test(status)) return data;
  const next: Record<string, ToothEntry> = { ...data.teeth };
  let changed = false;
  for (const t of teeth) {
    if (!isValidFdi(t)) continue;
    const cur = next[t] ?? { status: [] };
    const has = cur.status.includes(status);
    if (on === has) continue;
    const list = on ? withId(tree.findings, cur.status, status) : cur.status.filter((s) => s !== status);
    changed = true;
    if (!list.length) delete next[t];
    else next[t] = { status: list, ...(list.includes('other') && cur.note ? { note: cur.note } : {}) };
  }
  if (!changed) return data;
  const inUse = Object.values(next).flatMap((e) => e.status);
  const labels = pruneLabels('findings', on ? addLabels(data.labels, snapshotFor('findings', tree.findings, status)) : data.labels, inUse);
  const { labels: _drop, ...rest } = data;
  return { ...rest, teeth: next, ...(labels ? { labels } : {}) };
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
  const { labels: _drop, ...rest } = data;
  const labels = pruneLabels('findings', data.labels, Object.values(next).flatMap((e) => e.status));
  return { ...rest, teeth: next, ...(labels ? { labels } : {}) };
};

/** Every option id of the tree in rank order (the review document and the tests use it). */
export const allFindingIds = (tree: ToothOptionTree = BUILTIN_TREE): string[] => walkOrder(tree.findings);
