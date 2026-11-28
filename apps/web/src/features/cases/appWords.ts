import { pathLabels, plainOptionLabels, walkOrder, type ToothOption, type ToothOptionLabels, type ToothOptionTree } from '@casecapture/shared';
import { justifyKey } from '@/domain/types';
import { renameProblemPlans } from './problemPlans';
import type { CaseJourney, Finding, PlanRow, PointKinds, PointPhotos, ProblemPlans, Tag } from '@/domain/types';
import type { Lang } from '@/features/specialties/widgets/schema';
import { parseToothChart } from '@/features/specialties/widgets/teeth/model';
import { NUMBERING_SYSTEMS, parseToothText, toothText } from '@/features/specialties/widgets/teeth/numbering';
import { mouthArabic } from '@/features/specialties/widgets/teeth/mouthItems';
import { parseToothPlan } from '@/features/specialties/widgets/teeth/planModel';
import { GROUP_IDS, LEGACY_WORDS, groupOfId, groupWords, type GroupId } from '@/features/specialties/widgets/teeth/toothGroups';
import { chipKey } from '@/lib/chipAlias';
import { COUNT_FORM_OVER, countText } from './cycle/countText';
import { carryRename, replaceForKeys } from './journey';

/**
 * The words the APP wrote into a case, in both languages. When a treatment is chosen on a tooth the app writes a step ("Crown: 16"), a plan line and, from the
 * findings chart, a finding or a problem chip ("Caries · deep: upper right"), in the language of that moment, and they are stored as plain text like anything the
 * dentist types. This module finds those texts again and knows what they say in the other language, so a screen, a file or the patient page can print them in the
 * language in use. NOTHING stored is ever rewritten: the case keeps the words it was saved with.
 *
 * What counts as "still exactly what the app wrote": `<the option's name path in either language>: <its teeth>`, where the teeth are numbers (in any numbering system,
 * written the way `toothText` writes them), or the words of a group (full mouth, an arch, a quarter; either language), or, for a finding, the count form ("Missing
 * teeth: 8"); a STEP may also carry the counter the app adds when a stage already had that name (" (2)", " (3)"...). The other language keeps the SAME shape: numbers
 * stay numbers, group words become the group words of that language, the counter stays. A text that is none of these (typed, or reworded by the dentist) is not in
 * the dictionary and is never touched. An option with one name only (a dentist's own) keeps its name; its group words and count still follow the language.
 *
 * Pure: no React, no storage, no clock. Everything returns new objects and never changes its input.
 */

/** The same text in each language. */
interface AppWord {
  en: string;
  ar: string;
}

/** The dictionary of one case: stored text → what it says in each language. */
export interface AppWords {
  /** How many texts are in it. */
  readonly size: number;
  /** Both forms of a text the app wrote, else undefined. */
  get(text: string): AppWord | undefined;
  /** The text in `lang` when the app wrote it, else the text unchanged. */
  say(text: string, lang: Lang): string;
  /**
   * The same for a finding the app works out NOW from the charts (the rows of "Problems and their treatment" are worded in the case's language and are not stored as such), which
   * may not be among the case's texts. Read the same way, and remembered.
   */
  sayDerived(text: string, lang: Lang): string;
}

/** Where a text sits, which decides which option names it is read with (plan names for steps and lines, findings names for findings and problem chips) and what it may carry. */
type Kind = 'step' | 'line' | 'finding';

/** The part of a case (or of a shared case's content) the dictionary reads. A `CaseRecord` and the team page's body both fit it. */
export interface AppWordsSource {
  findings?: ReadonlyArray<{ text: string }>;
  problem?: Readonly<Record<string, ReadonlyArray<{ text: string }>>>;
  steps?: Readonly<Record<string, ReadonlyArray<{ text: string }>>>;
  journey?: { added?: ReadonlyArray<{ steps: ReadonlyArray<{ text: string }> }> };
  plan?: ReadonlyArray<{ values: readonly string[] }>;
  widgets?: Readonly<Record<string, unknown>>;
}

const isRecord = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);

/* ------------------------------ the option names ------------------------------ */

interface OptionName {
  id: string;
  en: string;
  ar: string;
}
/** Option name (in either language) → the options that carry it. */
type NameIndex = Map<string, OptionName[]>;

/**
 * Arabic without its diacritics (fatha, tanween, shadda...). The app's Arabic words lost their diacritics on 2026-11-28 (the owner's rule: no tashkeel),
 * but older cases (and an owner's catalog typed with them) still hold the old spelling: every comparison below is made on the bare form, so both read the same.
 */
const bare = (s: string): string => s.replace(/[\u064B-\u0652]/g, '');

const treeNamesCache = new WeakMap<readonly ToothOption[], OptionName[]>();
/** The name paths of every option of a tree, worked out once per tree (a path walks the tree, so doing it for every option on every change of a case would be wasted work). */
function treeNames(nodes: readonly ToothOption[]): OptionName[] {
  let list = treeNamesCache.get(nodes);
  if (!list) {
    list = walkOrder(nodes).map((id) => {
      const p = pathLabels(nodes, undefined, id);
      return { id, en: p.en, ar: p.ar };
    });
    treeNamesCache.set(nodes, list);
  }
  return list;
}

const plainNamesCache = new WeakMap<readonly ToothOption[], OptionName[]>();
/** The plain names ("Calculus", "Stains") of the options that have one, worked out once per tree: the findings are written with them (the older path wording stays readable too). */
function plainTreeNames(nodes: readonly ToothOption[]): OptionName[] {
  let list = plainNamesCache.get(nodes);
  if (!list) {
    list = [];
    for (const id of walkOrder(nodes)) {
      const p = pathLabels(nodes, undefined, id);
      const q = plainOptionLabels(nodes, undefined, id);
      if (q.en !== p.en || q.ar !== p.ar) list.push({ id, en: q.en, ar: q.ar });
    }
    plainNamesCache.set(nodes, list);
  }
  return list;
}

/**
 * Every option the tree or the chart's snapshot knows, by the name path the app writes ("Crown · zirconia"), in both languages. With `plain` (the findings) the plain names the app writes
 * today ("Calculus: 16") are known too, next to the path wording older cases carry ("Pocket · calculus: 16").
 */
function nameIndex(nodes: readonly ToothOption[], labels: ToothOptionLabels | undefined, extraIds: Iterable<string>, plain = false): NameIndex {
  // today's plain names come first: a text the two wordings share ("Wear · erosion" in English) reads as today's, so it is translated to today's other-language words
  const names = [...(plain ? plainTreeNames(nodes) : []), ...treeNames(nodes)];
  const inTree = new Set(names.map((n) => n.id));
  const outside = new Set([...Object.keys(labels ?? {}), ...extraIds].filter((id) => !inTree.has(id)));
  const all = [...names, ...[...outside].map((id): OptionName => ({ id, ...pathLabels(nodes, labels, id) }))];
  const index: NameIndex = new Map();
  const add = (key: string, name: OptionName) => {
    const list = index.get(key);
    if (!list) index.set(key, [name]);
    else if (!list.some((x) => x.id === name.id)) list.push(name); // the same option under the same words: the first (today's) wording is the one that counts
  };
  for (const name of all) {
    add(name.en, name);
    if (bare(name.ar) !== name.en) add(bare(name.ar), name);
  }
  return index;
}

/* ------------------------------ the teeth part ------------------------------ */

/** The words of each group in each language (the form the app writes mid-line), to find the group again from its words. Legacy aliases keep old cases readable. */
const GROUP_OF_WORDS: ReadonlyMap<string, GroupId> = new Map(
  [...GROUP_IDS.flatMap((id) => (['en', 'ar'] as const).map((lang) => [groupWords(groupOfId(id), lang, true), id] as const)), ...Object.entries(LEGACY_WORDS)],
);

type Teeth = { kind: 'group'; id: GroupId } | { kind: 'numbers'; text: string } | { kind: 'count'; n: number };

/** Is `text` one tooth, written exactly the way the app writes it in some numbering system ("16", "3", "UR6")? */
const isToothToken = (text: string): boolean =>
  NUMBERING_SYSTEMS.some((system) => {
    const fdi = parseToothText(text, system);
    return fdi !== null && toothText(fdi, system) === text;
  });

/** The list of teeth as numbers: every tooth in the SAME numbering system, joined by ", ". "Other" keeps a note in brackets after a tooth, so only its first tooth is checked. */
function isNumbers(text: string, other: boolean): boolean {
  if (other) return isToothToken(/^[^\s,]+/.exec(text)?.[0] ?? '');
  const tokens = text.split(', ');
  return NUMBERING_SYSTEMS.some((system) =>
    tokens.every((t) => {
      const fdi = parseToothText(t, system);
      return fdi !== null && toothText(fdi, system) === t;
    }),
  );
}

/** The count form of a finding ("8 teeth", "8 أسنان"): only above the number of teeth the app lists, and the Arabic noun agrees with the number. */
function countOf(text: string): number | null {
  const m = /^(\d+) (?:teeth|(أسنان|سنا))$/.exec(text);
  if (!m) return null;
  const n = Number(m[1]);
  if (n <= COUNT_FORM_OVER) return null;
  if (m[2] !== undefined && m[2] !== (n <= 10 ? 'أسنان' : 'سنا')) return null;
  return n;
}

function readTeeth(text: string, kind: Kind, other: boolean): Teeth | null {
  const group = GROUP_OF_WORDS.get(text);
  if (group) return { kind: 'group', id: group };
  if (kind === 'finding') {
    const n = countOf(text);
    if (n !== null) return { kind: 'count', n };
  }
  return isNumbers(text, other) ? { kind: 'numbers', text } : null;
}

/** The text of one option on these teeth, in `lang`. */
function write(name: OptionName, teeth: Teeth, counters: string, lang: Lang): string {
  if (teeth.kind === 'count') return countText(name[lang], name.id, teeth.n, lang);
  const part = teeth.kind === 'group' ? groupWords(groupOfId(teeth.id), lang, true) : teeth.text;
  return `${name[lang]}: ${part}${counters}`;
}

/** "Missing teeth: 8" names no option, so it is read apart (the owner's wording for the common finding). */
const MISSING_EN = /^Missing teeth: (\d+)$/;

/** What the app wrote in this text, in both languages, or null. */
function readWord(raw: string, kind: Kind, names: NameIndex): AppWord | null {
  const text = bare(raw);
  const found = new Map<string, AppWord>();
  const take = (name: OptionName, teeth: Teeth, counters: string) => {
    const word = { en: write(name, teeth, counters, 'en'), ar: write(name, teeth, counters, 'ar') };
    // exact: the text must be one of the two forms the app would have written
    if (word.en === text || bare(word.ar) === text) found.set(`${word.en}\u0000${word.ar}`, word);
  };
  if (kind === 'finding') {
    const m = MISSING_EN.exec(text);
    const missing = m && Number(m[1]) > COUNT_FORM_OVER ? [...names.values()].flat().find((o) => o.id === 'missing') : undefined;
    if (missing) take(missing, { kind: 'count', n: Number(m![1]) }, '');
  }
  // the first ": " is not always the one after the name (a name may hold one), so every one is tried
  for (let at = text.indexOf(': '); at >= 0; at = text.indexOf(': ', at + 1)) {
    const options = names.get(text.slice(0, at));
    if (!options) continue;
    const rest = text.slice(at + 2);
    // a step made while its stage already had that name carries a counter (" (2)", and again if the step was moved)
    const counters = kind === 'step' ? (/(?: \(\d+\))+$/.exec(rest)?.[0] ?? '') : '';
    const body = counters ? rest.slice(0, rest.length - counters.length) : rest;
    for (const o of options) {
      const teeth = readTeeth(body, kind, o.id === 'other');
      if (teeth) take(o, teeth, counters);
    }
    // the name matched but the words after it are not the app's: try a later ": "
  }
  // two options that read the same text differently cannot be told apart: leave it as it is rather than guess
  return found.size === 1 ? [...found.values()][0]! : null;
}

/* ------------------------------ the dictionary ------------------------------ */

const textsOf = (lists: Iterable<ReadonlyArray<{ text: string }> | undefined>): string[] => [...lists].flatMap((l) => (l ?? []).map((x) => x.text));

const recordsOf = (raw: unknown, pick: (rec: Record<string, unknown>) => unknown): string[] =>
  isRecord(raw) ? Object.values(raw).map((v) => (isRecord(v) ? pick(v) : undefined)).filter((x): x is string => typeof x === 'string') : [];

/** The texts the plan chart and the findings records remember having written (they are in the case's lists too, but the memory is checked as well). */
function memoryTexts(widgets: Readonly<Record<string, unknown>> | undefined): { steps: string[]; lines: string[]; findings: string[] } {
  const plan = widgets?.teethPlan;
  const steps = isRecord(plan) ? recordsOf(plan._steps, (r) => r.text) : [];
  const lines = isRecord(plan) && isRecord(plan._applied) ? Object.values(plan._applied).filter((x): x is string => typeof x === 'string') : [];
  const findings: string[] = [];
  for (const data of Object.values(widgets ?? {})) {
    if (!isRecord(data) || !isRecord(data._auto)) continue;
    for (const e of Object.values(data._auto)) {
      if (!isRecord(e)) continue;
      if (isRecord(e.problem) && typeof e.problem.text === 'string') findings.push(e.problem.text);
      if (isRecord(e.finding) && typeof e.finding.text === 'string') findings.push(e.finding.text);
    }
  }
  return { steps, lines, findings };
}

/** A whole-mouth treatment of the catalogue (a plan line like "Roth" stays English as stored) in both languages, else null. */
function mouthWord(raw: string): AppWord | null {
  const text = bare(raw);
  const ar = mouthArabic(text);
  return ar ? { en: text, ar } : null;
}

export const NO_APP_WORDS: AppWords = { size: 0, get: () => undefined, say: (text, lang) => mouthWord(text)?.[lang] ?? text, sayDerived: (text) => text };

/**
 * The dictionary of a case: every text in it that is still exactly what the app wrote (steps, plan lines, findings and problem chips of the tooth charts), with its
 * form in each language. `tree` is the option tree the charts read; the chart's own label snapshots (options outside the tree) are read from the case.
 */
export function buildAppWords(c: AppWordsSource, tree: ToothOptionTree): AppWords {
  const memory = memoryTexts(c.widgets);
  const steps = [...textsOf(Object.values(c.steps ?? {})), ...textsOf((c.journey?.added ?? []).map((a) => a.steps)), ...memory.steps];
  const lines = [...(c.plan ?? []).flatMap((r) => r.values), ...memory.lines];
  const findings = [...textsOf([c.findings]), ...textsOf(Object.values(c.problem ?? {})), ...memory.findings];
  const plan = parseToothPlan(c.widgets?.teethPlan, tree);
  const planNames = nameIndex(tree.plan, plan.labels, [...Object.values(plan.teeth).flatMap((t) => t.plan), ...Object.keys(plan._steps ?? {}).map((k) => k.split('@')[0]!), ...Object.keys(plan._applied ?? {}).map((k) => k.split('@')[0]!)]);
  const chart = parseToothChart(c.widgets?.teeth, tree);
  const findingNames = nameIndex(tree.findings, chart.labels, Object.values(chart.teeth).flatMap((t) => t.status), true);
  const map = new Map<string, AppWord>();
  const read = (text: string, kind: Kind, names: NameIndex) => {
    if (map.has(text)) return;
    const word = readWord(text, kind, names) ?? (kind === 'finding' ? null : mouthWord(text));
    if (word) map.set(text, word);
  };
  for (const t of steps) read(t, 'step', planNames);
  for (const t of lines) read(t, 'line', planNames);
  for (const t of findings) read(t, 'finding', findingNames);
  const derived = new Map<string, AppWord | null>();
  const sayDerived = (text: string, lang: Lang): string => {
    const known = map.get(text);
    if (known) return known[lang];
    if (!derived.has(text)) derived.set(text, readWord(text, 'finding', findingNames));
    return derived.get(text)?.[lang] ?? text;
  };
  return {
    size: map.size,
    get: (text) => map.get(text),
    // a text no line or step of the case holds (a suggestion on the screen) is read the same way
    say: (text, lang) => (map.get(text) ?? mouthWord(text))?.[lang] ?? text,
    sayDerived,
  };
}

/* ------------------------------ a copy of the case in one language ------------------------------ */

/** The parts of a case `localizeCase` can change. */
export interface LocalizableCase extends AppWordsSource {
  findings: Finding[];
  problem: Record<string, Tag[]>;
  steps: Record<string, Tag[]>;
  journey?: CaseJourney;
  pointPhotos?: PointPhotos;
  pointKinds?: PointKinds;
  problemPlans?: ProblemPlans;
  plan: PlanRow[];
  justify: Record<string, string>;
  widgets: Record<string, unknown>;
}

/**
 * The new texts of a list of chips: each recognised text becomes its `lang` form, except one whose new text another chip of the list already has (two equal chips
 * would be one). Null when nothing changes. `renames` maps each old text to its new one.
 */
function renameList<T extends { text: string }>(list: readonly T[], words: AppWords, lang: Lang): { list: T[]; renames: Map<string, string> } | null {
  const texts = list.map((x) => x.text);
  const renames = new Map<string, string>();
  list.forEach((x, i) => {
    const next = words.say(x.text, lang);
    if (next === x.text) return;
    if (texts.some((t, j) => j !== i && chipKey(t) === chipKey(next))) return;
    texts[i] = next;
    renames.set(x.text, next);
  });
  return renames.size ? { list: list.map((x, i) => (texts[i] === x.text ? x : { ...x, text: texts[i]! })), renames } : null;
}

const renamedText = (renames: ReadonlyMap<string, string> | undefined, text: string): string => renames?.get(text) ?? text;

/**
 * A COPY of the case with every text the app wrote in `lang`: for the files and the patient page, which print the case in ONE language. The saved case is never
 * changed (nothing is written back), and everything keyed by a step's text moves with the step exactly as a rename does it: its tick and date, its photos and teeth
 * (`journey`), the chart's record of the step, the reasons of a plan line, the memory of the lines and findings the app wrote, and the photo links of a typed chip.
 * The same object comes back when nothing changes; a list never ends up with two equal chips (a text whose translation another chip already has stays as it is).
 */
export function localizeCase<T extends LocalizableCase>(c: T, tree: ToothOptionTree, lang: Lang, words: AppWords = buildAppWords(c, tree)): T {
  if (!words.size) return c;
  const out: T = { ...c };
  let changed = false;

  // steps: the case's own phases (`p:<slot>`) and the stages added from another specialty (`x:<id>`)
  const stepRenames = new Map<string, Map<string, string>>();
  const phases: Record<string, Tag[]> = {};
  for (const [slot, tags] of Object.entries(c.steps ?? {})) {
    const r = renameList(tags, words, lang);
    phases[slot] = r ? r.list : tags;
    if (r) stepRenames.set(`p:${slot}`, r.renames);
  }
  if (stepRenames.size) out.steps = phases;
  let journey = c.journey;
  const added = c.journey?.added;
  if (added?.length) {
    let touched = false;
    const next = added.map((a) => {
      const r = renameList(a.steps, words, lang);
      if (!r) return a;
      touched = true;
      stepRenames.set(a.id, r.renames);
      return { ...a, steps: r.list };
    });
    if (touched && journey) journey = { ...journey, added: next };
  }
  if (journey && stepRenames.size) {
    for (const [stageId, renames] of stepRenames) for (const [from, to] of renames) journey = carryRename(journey, stageId, from, to);
    out.journey = journey;
  } else if (journey !== c.journey) out.journey = journey;
  if (stepRenames.size) changed = true;

  // findings and problem chips
  const chipRenames = new Map<string, string>();
  const findings = renameList(c.findings ?? [], words, lang);
  if (findings) {
    out.findings = findings.list;
    findings.renames.forEach((to, from) => chipRenames.set(from, to));
    changed = true;
  }
  const problem: Record<string, Tag[]> = {};
  const problemRenames = new Map<string, Map<string, string>>();
  for (const [slot, tags] of Object.entries(c.problem ?? {})) {
    const r = renameList(tags, words, lang);
    problem[slot] = r ? r.list : tags;
    if (r) {
      problemRenames.set(slot, r.renames);
      r.renames.forEach((to, from) => chipRenames.set(from, to));
    }
  }
  if (problemRenames.size) {
    out.problem = problem;
    changed = true;
  }

  // plan lines, and the reasons filed under their text
  const lineRenames = new Map<string, string>();
  let justify = c.justify;
  const rows = (c.plan ?? []).map((row) => {
    const r = renameList(row.values.map((text) => ({ text })), words, lang);
    if (!r) return row;
    // a reason already filed under the new text is the dentist's: that line keeps its words rather than lose or mix reasons
    const values = row.values.map((v, i) => {
      const to = r.list[i]!.text;
      if (to === v) return v;
      const key = justifyKey(row.label, to);
      if (key !== justifyKey(row.label, v) && justify[key] !== undefined) return v;
      return to;
    });
    values.forEach((v, i) => {
      const from = row.values[i]!;
      if (v === from) return;
      lineRenames.set(from, v);
      const a = justifyKey(row.label, from);
      const b = justifyKey(row.label, v);
      if (a !== b && justify[a] !== undefined) {
        const { [a]: reason, ...rest } = justify;
        justify = { ...rest, [b]: reason! };
      }
    });
    return values.every((v, i) => v === row.values[i]) ? row : { ...row, values };
  });
  if (lineRenames.size) {
    out.plan = rows;
    out.justify = justify;
    changed = true;
  }

  // the memory the app keeps of what it wrote
  const widgets = c.widgets ? localizeMemory(c.widgets, stepRenames, lineRenames, problemRenames, findings?.renames) : c.widgets;
  if (widgets !== c.widgets) {
    out.widgets = widgets;
    changed = true;
  }

  // the photos of a typed chip are filed under its words
  if (c.pointPhotos && chipRenames.size) {
    const points = { ...c.pointPhotos.points };
    let moved = false;
    for (const [from, to] of chipRenames) {
      const a = `c:${chipKey(from)}`;
      const b = `c:${chipKey(to)}`;
      if (a === b || !points[a] || points[b]) continue;
      points[b] = points[a]!;
      delete points[a];
      moved = true;
    }
    if (moved) out.pointPhotos = { ...c.pointPhotos, points };
  }
  // ...and so is the dentist's choice of finding or problem
  if (c.pointKinds && chipRenames.size) {
    const k = { ...c.pointKinds.k };
    let moved = false;
    for (const [from, to] of chipRenames) {
      const a = `c:${chipKey(from)}`;
      const b = `c:${chipKey(to)}`;
      if (a === b || !k[a] || k[b]) continue;
      k[b] = k[a]!;
      delete k[a];
      moved = true;
    }
    if (moved) out.pointKinds = { ...c.pointKinds, k };
  }
  // ...and the steps that were said to be for a renamed problem stay for it
  if (chipRenames.size && (out.journey ?? c.journey)?.for) {
    const heirs = new Map<string, string[]>();
    for (const [from, to] of chipRenames) if (`c:${chipKey(from)}` !== `c:${chipKey(to)}`) heirs.set(`c:${chipKey(from)}`, [`c:${chipKey(to)}`]);
    const was = out.journey ?? c.journey;
    const next = heirs.size ? replaceForKeys(was, heirs) : was;
    if (next && next !== was) {
      out.journey = next;
      changed = true;
    }
  }
  // ...and so are the treatments chosen for the problems that are not tied to a tooth (the problem's words, the plan line and the step they name)
  if (c.problemPlans) {
    const steps = new Map<string, string>();
    for (const renames of stepRenames.values()) renames.forEach((to, from) => steps.set(from, to));
    const next = renameProblemPlans(c.problemPlans, { chips: chipRenames, lines: lineRenames, steps });
    if (next && next !== c.problemPlans) {
      out.problemPlans = next;
      changed = true;
    }
  }
  return changed ? out : c;
}

/** The chart's records of its steps, its lines and the findings records' memory, with the new texts. The same object when nothing changes. */
function localizeMemory(
  widgets: Record<string, unknown>,
  stepRenames: ReadonlyMap<string, ReadonlyMap<string, string>>,
  lineRenames: ReadonlyMap<string, string>,
  problemRenames: ReadonlyMap<string, ReadonlyMap<string, string>>,
  findingRenames: ReadonlyMap<string, string> | undefined,
): Record<string, unknown> {
  let next = widgets;
  const set = (id: string, data: Record<string, unknown>) => {
    next = { ...next, [id]: data };
  };
  for (const [id, data] of Object.entries(widgets)) {
    if (!isRecord(data)) continue;
    let copy: Record<string, unknown> | null = null;
    if (id === 'teethPlan') {
      if (isRecord(data._steps) && stepRenames.size) {
        let changed = false;
        const steps = Object.fromEntries(
          Object.entries(data._steps).map(([key, rec]) => {
            if (!isRecord(rec) || typeof rec.stage !== 'string' || typeof rec.text !== 'string') return [key, rec];
            const to = renamedText(stepRenames.get(rec.stage), rec.text);
            if (to === rec.text) return [key, rec];
            changed = true;
            return [key, { ...rec, text: to }];
          }),
        );
        if (changed) copy = { ...data, _steps: steps };
      }
      if (isRecord(data._applied) && lineRenames.size) {
        let changed = false;
        const applied = Object.fromEntries(
          Object.entries(data._applied).map(([key, text]) => {
            const to = typeof text === 'string' ? renamedText(lineRenames, text) : text;
            if (to !== text) changed = true;
            return [key, to];
          }),
        );
        if (changed) copy = { ...(copy ?? data), _applied: applied };
      }
    }
    if (isRecord(data._auto) && (problemRenames.size || findingRenames?.size)) {
      let changed = false;
      const auto = Object.fromEntries(
        Object.entries(data._auto).map(([key, e]) => {
          if (!isRecord(e)) return [key, e];
          let entry: Record<string, unknown> = e;
          if (isRecord(e.problem) && typeof e.problem.slot === 'string' && typeof e.problem.text === 'string') {
            const to = renamedText(problemRenames.get(e.problem.slot), e.problem.text);
            if (to !== e.problem.text) entry = { ...entry, problem: { ...e.problem, text: to } };
          }
          if (isRecord(e.finding) && typeof e.finding.text === 'string') {
            const to = renamedText(findingRenames, e.finding.text);
            if (to !== e.finding.text) entry = { ...entry, finding: { ...e.finding, text: to } };
          }
          if (entry !== e) changed = true;
          return [key, entry];
        }),
      );
      if (changed) copy = { ...(copy ?? data), _auto: auto };
    }
    if (copy) set(id, copy);
  }
  return next;
}
