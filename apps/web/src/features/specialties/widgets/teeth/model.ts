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
import { toothGroupOf } from './toothGroups';
import { defaultSystem } from '@/features/specialties/widgets/teeth/numbering';

// The 13 roots keep living under their old names (they are stored in saved cases and read all over the app).
export { TOOTH_STATUSES, TOOTH_STATUS_IDS };
export type {  ToothStatusId };

const STATUS_BY_ID = new Map(TOOTH_STATUSES.map((s) => [s.id, s]));
/** The definition of a BUILT-IN finding (name, colour). An option outside the built-in tree has none: ask the tree (`labelOf`, `markOf`). */
const statusDef = (id: ToothStatusId): ToothStatusDef => STATUS_BY_ID.get(id)!;

/** Does a tooth's list of options hold this root, or any branch under it? (A rule such as the DMFT count asks about the root: "caries" and "caries.deep" are both caries.) */
export const hasRoot = (ids: readonly string[], root: string): boolean => ids.some((i) => rootOf(i) === root);

/** An option id of the findings tree: a built-in id, a branch ("caries.deep") or an option of the dentist's own. */
export type ToothOptionId = string;

export const NOTE_MAX = 60;

interface ToothEntry {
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
  /**
   * The teeth that were CHOSEN TOGETHER for an option (one pop-up choice = one group), per option id: `{ 'pulpitis.irreversible': [['16', '46']] }`. Each group is one row of the
   * diagnosis (see `optionRows`). Only groups of two teeth or more are kept, a tooth is in one group per option and only while it holds the option; an option with no
   * group here is read tooth by tooth (see `optionRows`). An app that does not know the key keeps it, and the reading below cleans it again.
   */
  _groups?: Record<string, string[][]>;
}

const GROUP_OPTIONS_MAX = 80;
const GROUPS_PER_OPTION_MAX = 60;

const isRecord = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);

/**
 * System stored in `raw`, if someone chose one for this chart (a new chart has none and takes the dentist's own choice, else Palmer).
 * A stored "FDI" is not a choice: every chart made before Palmer became the default wrote it by itself. The dentist who really wants FDI has it
 * as their own preference, which is what the callers fall back to.
 */
export function storedSystem(raw: unknown): NumberingSystem | undefined {
  const s = isRecord(raw) && NUMBERING_SYSTEMS.includes(raw.system as NumberingSystem) ? (raw.system as NumberingSystem) : undefined;
  return s === 'FDI' ? undefined : s;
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
  const { system: _s, dentition: _d, teeth: _t, formatVersion: _f, labels: rawLabels, _groups: rawGroups, ...unknown } = rec;
  const labels = readLabels('findings', rawLabels, Object.values(teeth).flatMap((t) => t.status));
  const groups = readGroups(rawGroups, teeth);
  return { ...unknown, formatVersion: 1, system: storedSystem(rec) ?? defaultSystem(), dentition, teeth, ...(labels ? { labels } : {}), ...(groups ? { _groups: groups } : {}) };
}

/**
 * The groups of teeth chosen together, cleaned: only teeth that hold the option NOW, a tooth in one group per option (the first that names it), groups of two teeth or more, each in chart
 * order and the groups in the order of their first tooth (so every device reads the same rows). Undefined when nothing is left.
 */
function readGroups(raw: unknown, teeth: Record<string, ToothEntry>): Record<string, string[][]> | undefined {
  if (!isRecord(raw)) return undefined;
  const out: Record<string, string[][]> = {};
  for (const [option, v] of Object.entries(raw)) {
    if (Object.keys(out).length >= GROUP_OPTIONS_MAX) break;
    if (!TOOTH_OPTION_ID_RE.test(option) || !Array.isArray(v)) continue;
    const taken = new Set<string>();
    const groups: string[][] = [];
    for (const g of v) {
      if (!Array.isArray(g)) continue;
      const list = [...new Set(g.filter((f): f is string => isValidFdi(f) && !!teeth[f]?.status.includes(option) && !taken.has(f)))].sort(compareFdi);
      if (list.length < 2) continue;
      list.forEach((f) => taken.add(f));
      groups.push(list);
      if (groups.length >= GROUPS_PER_OPTION_MAX) break;
    }
    if (groups.length) out[option] = groups.sort((a, b) => compareFdi(a[0]!, b[0]!));
  }
  return Object.keys(out).length ? out : undefined;
}

/** The chart with its groups cleaned against its teeth (a tooth that lost an option leaves that option's group). The same chart when nothing changes. */
function withCleanGroups(data: ToothChartData): ToothChartData {
  if (!data._groups) return data;
  const clean = readGroups(data._groups, data.teeth);
  if (clean && JSON.stringify(clean) === JSON.stringify(data._groups)) return data;
  const { _groups: _drop, ...rest } = data;
  return clean ? { ...rest, _groups: clean } : rest;
}

/**
 * The ROWS of one option in the diagnosis: the teeth chosen together are one row; the teeth with no group are one row each, except when they are exactly a whole mouth, an arch or a quarter
 * (those stay one row, as they always were). `teeth` are the teeth that hold the option (chart order). Rows in the order of their first tooth. Never empty for a non-empty `teeth`.
 */
export function optionRows(data: Pick<ToothChartData, 'dentition' | '_groups'>, status: ToothOptionId, teeth: readonly string[]): string[][] {
  const mine = new Set(teeth);
  const taken = new Set<string>();
  const rows: string[][] = [];
  for (const g of data._groups?.[status] ?? []) {
    const list = g.filter((f) => mine.has(f) && !taken.has(f)).sort(compareFdi);
    if (list.length < 2) continue;
    list.forEach((f) => taken.add(f));
    rows.push(list);
  }
  const rest = teeth.filter((f) => !taken.has(f));
  if (rest.length > 1 && toothGroupOf(rest, data.dentition)) rows.push([...rest]);
  else for (const f of rest) rows.push([f]);
  return rows.sort((a, b) => compareFdi(a[0]!, b[0]!));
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
  return withCleanGroups({ ...rest, teeth: next, ...(labels ? { labels } : {}) });
}

/**
 * Remember that these teeth were chosen TOGETHER for `status` (one pop-up choice, one row of the diagnosis). A tooth leaves any other group of the option; a group left with one tooth
 * is dropped. Only the teeth that hold the option count. The same chart when nothing changes.
 */
export function setGroup(data: ToothChartData, status: ToothOptionId, teeth: readonly string[]): ToothChartData {
  if (!TOOTH_OPTION_ID_RE.test(status)) return data;
  const group = [...new Set(teeth.filter((f) => isValidFdi(f) && data.teeth[f]?.status.includes(status)))].sort(compareFdi);
  const have = data._groups?.[status] ?? [];
  const others = have.map((g) => g.filter((f) => !group.includes(f))).filter((g) => g.length >= 2);
  const list = [...others, ...(group.length >= 2 ? [group] : [])].sort((a, b) => compareFdi(a[0]!, b[0]!));
  if (JSON.stringify(list) === JSON.stringify(have)) return data;
  const groups = { ...(data._groups ?? {}) };
  if (list.length) groups[status] = list;
  else delete groups[status];
  const { _groups: _drop, ...rest } = data;
  return Object.keys(groups).length ? { ...rest, _groups: groups } : rest;
}

/** `applyStatus` for ONE pop-up choice: the option is set (or cleared) on every tooth, and, when it is set, the teeth are remembered as chosen together. */
export function applyStatusTogether(data: ToothChartData, teeth: readonly string[], status: ToothOptionId, on: boolean, tree: ToothOptionTree = BUILTIN_TREE): ToothChartData {
  const next = applyStatus(data, teeth, status, on, tree);
  return on ? setGroup(next, status, teeth) : next;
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
  return withCleanGroups({ ...rest, teeth: next, ...(labels ? { labels } : {}) });
};

/** Every option id of the tree in rank order (the review document and the tests use it). */
const allFindingIds = (tree: ToothOptionTree = BUILTIN_TREE): string[] => walkOrder(tree.findings);
