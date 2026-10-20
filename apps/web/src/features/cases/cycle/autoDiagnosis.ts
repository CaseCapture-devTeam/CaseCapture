/**
 * What the clinical records imply for the DIAGNOSIS, worked out as a list of items (pure: nothing is written here, see `sync.ts`):
 *
 *  - the TOOTH CHART: one item per option and per set of teeth CHOSEN TOGETHER ("Caries · deep: 16, 26" when 16 and 26 were chosen in one go, "Caries · deep: 16" and
 *    "Caries · deep: 26" when they were chosen one by one; see `optionRows`), worded in the case's language and numbered the way the chart is. Teeth that are exactly a group read as its words ("Bruxism: full mouth", "Caries: upper right"); an option on more than 6 other
 *    teeth reads as a count ("Missing teeth: 8", "Wear · erosion: 9 teeth").
 *    "Other (note)" is never written for the dentist.
 *  - the CLINICAL TOOLS: every suggestion a tool makes for the key findings or a problem column (they used to be tap-to-add chips; with the connected flow on they
 *    are written for the dentist). Suggestions for the treatment plan are not part of this.
 *
 * Every item says where it goes (a problem column, a key finding or both), how important it is (`keyRules.ts`) and which tool's data remembers it (`id` within `tool`).
 * The tooth items are also the "problems" the plan has to cover (`coverage.ts`).
 */
import { isPlanStepWidget, rootOf, type ToothOptionTree } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { toolIdsForStep, effectiveTool } from '@/features/specialties/widgets/effective';
import { toolOf } from '@/features/specialties/widgets/registry';
import { readContextForSpecialty } from '@/features/specialties/widgets/effective';
import { parseWidgetData, pick, suggestions, type Lang } from '@/features/specialties/widgets/schema';
import { placementOf } from '@/features/specialties/widgets/suggest';
import { optionRows, parseToothChart, storedSystem, summarize, teethText } from '@/features/specialties/widgets/teeth/model';
import type { NumberingSystem } from '@/features/specialties/widgets/teeth/numbering';
import { groupTextOf } from '@/features/specialties/widgets/teeth/toothGroups';
import { COUNT_FORM_OVER, countText } from './countText';
import { toolKeyRank, toothKeyRank, type KeyRank } from './keyRules';
import { getKeyTaught, type KeyTaught } from './keyTaught';
import { problemPlacement } from './problemColumn';
import { rowIdOf } from '../toothRows';

/** The tool whose data holds the tooth chart. */
export const TEETH_TOOL = 'teeth';
export { COUNT_FORM_OVER };

export interface DiagnosisItem {
  /** Stable within `tool`: the row id of a tooth item (the option id, plus `@<teeth>` when the option has several rows, see toothRows.ts), the suggestion id of a tool item. The `_auto` memory is keyed by it. */
  id: string;
  /** The tool whose data carries the memory (`widgets[tool]._auto`). */
  tool: string;
  kind: 'tooth' | 'tool';
  /** The chip text (the problem chip and the key finding say the same thing). */
  text: string;
  /** Tooth items: the words the app wrote for this record before the plain names ("Pocket · calculus: 16" for "Calculus: 16"). A chip that says it that way is the same chip, never a second one. */
  legacy?: string[];
  /** Tooth items of an option that has several rows: the words the app wrote while the option was ONE row ("Caries · deep: 16, 26"); a chip that says it that way is the same chip. */
  merged?: string[];
  /** Tooth items of an option that has several rows: the id the option had as ONE row (its memory and links are carried to the rows). */
  from?: string;
  /** Tooth items: the option id (full, "caries.deep"), its root, and the teeth (FDI, chart order). */
  option?: string;
  root?: string;
  teeth?: string[];
  /** Where the problem chip goes. Missing = the item has no problem chip (a tool's key finding, or no column in this specialty). */
  problem?: { slot: string; column: string };
  /** Tool items: the tool proposed it ONLY for the key findings (no problem chip). */
  keyOnly: boolean;
  /** Tool items: every reading behind it was a normal one, so it names a finding, not a problem (see `defaultKind`). */
  neutral?: boolean;
  /** How important it is by the rules, and whether it is red. A tool's problem-list item has rank 0: it is only ever key when the dentist stars it. */
  rank: KeyRank;
  /** The key under which a star teaches `keyTaught`. */
  teachKey: string;
  /** Position among all items (the tie-break of the key rules). */
  order: number;
}

export interface DeriveOptions {
  /** What the dentist taught (default: the saved map). */
  taught?: KeyTaught;
  /** The numbering system for a chart that has none stored (default FDI). */
  system?: NumberingSystem;
}

const caseLang = (c: Pick<CaseRecord, 'output'>): Lang => (c.output?.lang === 'ar' ? 'ar' : 'en');

/** The items the tooth chart implies, in tree order. */
function toothItems(c: CaseRecord, sp: Specialty, tree: ToothOptionTree, lang: Lang, opts: DeriveOptions, taught: KeyTaught, start: number): DiagnosisItem[] {
  const raw = c.widgets?.[TEETH_TOOL];
  const parsed = parseToothChart(raw, tree);
  if (!Object.keys(parsed.teeth).length) return [];
  const chart = storedSystem(raw) ? parsed : { ...parsed, system: opts.system ?? parsed.system };
  const out: DiagnosisItem[] = [];
  for (const all of summarize(chart, tree)) {
    if (all.root === 'other') continue;
    const rows = optionRows(chart, all.status, all.teeth);
    // the words the option had while it was ONE row: a chip that says it that way (an older case, an older device) is the same problem as each of its rows
    const wordsOf = (s: typeof all) => {
      const group = groupTextOf(s.teeth, chart.dentition, lang, true);
      const say = (label: string) => (group ? `${label}: ${group}` : s.teeth.length > COUNT_FORM_OVER ? countText(label, s.status, s.teeth.length, lang) : `${label}: ${teethText(chart, s)}`);
      // the option is said the way a dentist says it ("Calculus", "Stains"); the path it used to be written as ("Pocket · calculus") is kept as its older wording
      return { text: say(pick(s.plain, lang)), older: say(pick(s.short, lang)) };
    };
    const merged = rows.length > 1 ? wordsOf(all) : undefined;
    for (const teeth of rows) {
      // teeth that are a group are named by it ("Bruxism: full mouth"), never listed; else more than 6 teeth are a count, else the numbers
      const s = { ...all, teeth };
      const { text, older } = wordsOf(s);
      const teachKey = `findings:${s.status}`;
      const place = problemPlacement(c, sp, s.status, text);
      const legacy = [...new Set([...(older !== text ? [older] : []), ...(merged ? [merged.text, merged.older] : [])])].filter((x) => x !== text);
      out.push({
        id: rowIdOf(s.status, teeth, rows.length),
        tool: TEETH_TOOL,
        kind: 'tooth',
        text,
        ...(legacy.length ? { legacy } : {}),
        ...(merged ? { merged: [...new Set([merged.text, merged.older])], from: s.status } : {}),
        option: s.status,
        root: s.root,
        teeth: [...teeth],
        ...(place ? { problem: { slot: place.slot, column: place.where } } : {}),
        keyOnly: false,
        rank: toothKeyRank(s.status, taught[teachKey]),
        teachKey,
        order: start + out.length,
      });
    }
  }
  return out;
}

/** The items the clinical tools' suggestions imply (problem and key-finding targets only), in the order of the specialty's tools. */
function toolItems(c: CaseRecord, sp: Specialty, taught: KeyTaught, start: number): DiagnosisItem[] {
  const widgets = c.widgets ?? {};
  const out: DiagnosisItem[] = [];
  let rc: ReturnType<typeof readContextForSpecialty> | undefined;
  for (const toolId of toolIdsForStep(sp, widgets)) {
    if (toolId === TEETH_TOOL || isPlanStepWidget(toolId)) continue;
    const data = widgets[toolId];
    if (data === undefined || data === null) continue;
    const tool = effectiveTool(sp, toolId) ?? toolOf(toolId);
    if (!tool?.def.isFilled(data)) continue;
    rc ??= readContextForSpecialty(c, sp);
    let list: ReturnType<typeof suggestions> = [];
    try {
      if (tool.schema) list = suggestions(tool.schema, parseWidgetData(tool.schema, data), sp.id, rc);
      else if (tool.suggest) list = tool.suggest(data, { c, rc, specialty: sp.id });
    } catch {
      continue; // a reading that cannot be made proposes nothing
    }
    const dismissed = new Set(parseDismissed(data));
    for (const s of list) {
      if ((s.target !== 'problem' && s.target !== 'findings') || dismissed.has(s.id)) continue;
      const teachKey = `${toolId}:${s.id}`;
      if (s.target === 'findings') {
        out.push({ id: s.id, tool: toolId, kind: 'tool', text: s.text, keyOnly: true, ...(s.neutral ? { neutral: true } : {}), rank: toolKeyRank(s.flag, taught[teachKey]), teachKey, order: start + out.length });
        continue;
      }
      const place = placementOf(c, sp, s);
      if (!place) continue;
      out.push({ id: s.id, tool: toolId, kind: 'tool', text: s.text, problem: { slot: place.slot, column: place.where }, keyOnly: false, ...(s.neutral ? { neutral: true } : {}), rank: { rank: 0, flag: false, why: 'none', blocked: false }, teachKey, order: start + out.length });
    }
  }
  return out;
}

const parseDismissed = (data: unknown): string[] => {
  const d = (data as { _dismissed?: unknown } | null)?._dismissed;
  return Array.isArray(d) ? d.filter((x): x is string => typeof x === 'string') : [];
};

/**
 * Everything the records say, as diagnosis items. `tree` is the option tree the charts read; `lang` is the language the chips are written in (the case's
 * language). Needs the case's clinical tools loaded (the editor loads them when a case opens). Never throws.
 */
export function deriveDiagnosis(c: CaseRecord, sp: Specialty, tree: ToothOptionTree, lang: Lang = caseLang(c), opts: DeriveOptions = {}): DiagnosisItem[] {
  const taught = opts.taught ?? getKeyTaught();
  const teeth = toothItems(c, sp, tree, lang, opts, taught, 0);
  return [...teeth, ...toolItems(c, sp, taught, teeth.length)];
}

/** The language a case's chips are written in. */
export const diagnosisLang = caseLang;

/** Does the item come from the tooth chart (so the plan can cover its teeth)? */
export const isToothItem = (x: DiagnosisItem): x is DiagnosisItem & { option: string; root: string; teeth: string[] } => x.kind === 'tooth' && !!x.option && !!x.teeth;

/** The root of a tooth item's option (for a quick "is this caries" check by the screens). */
export const rootOfItem = (x: DiagnosisItem): string | undefined => (x.option ? rootOf(x.option) : undefined);
