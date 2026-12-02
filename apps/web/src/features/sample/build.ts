/**
 * Turn a sample recipe into a real case, with the editor's own functions (see `recipe.ts`). Two steps, so the first one can be tested without a database or a picture:
 *  1. `buildSampleCase` (pure over its inputs, async only to load the clinical tools): the case record, without any photo.
 *  2. `linkSamplePhotos` (pure): once the pictures exist (made by `install.ts`), the case's cover, before / after pair and photo-on-finding links.
 * The sample is always built from the STANDARD specialty and the built-in option tree, never from the dentist's own templates, so every newcomer meets the same sample.
 */
import { rootOf } from '@casecapture/shared';
import { justifyKey, type CaseRecord, type PhotoRecord, type Tag } from '@/domain/types';
import { BUILT_IN_SPECIALTIES, type Specialty } from '@/features/specialties/catalog';
import { blankCase } from '@/features/cases/repo';
import { syncDiagnosis, type SyncContext } from '@/features/cases/cycle/sync';
import { commitPlanOnDraft } from '@/features/specialties/widgets/teeth/planSuggest';
import { applyStatusTogether, parseToothChart, storedSystem, type ToothChartData } from '@/features/specialties/widgets/teeth/model';
import { applyPlanItem, parseToothPlan, summarizePlan, type ToothPlanData } from '@/features/specialties/widgets/teeth/planModel';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import type { Lang } from '@/features/specialties/widgets/schema';
import { markKey, phaseId, putMark, setNextVisit, writeJourney, deriveJourney } from '@/features/cases/journey';
import { planTreatments, withReasons } from '@/features/cases/planTreatments';
import { stepsOfOption } from '@/features/cases/planDecide';
import { writePointPhotos, addPointPhoto } from '@/features/cases/pointPhotos';
import { chipKey } from '@/lib/chipAlias';
import { eqi, uid } from '@/lib/text';
import { compareFdi } from '@/features/specialties/widgets/teeth/numbering';
import { RECIPE_VERSION, type Bi, type RecipePhoto, type SampleRecipe, type Txt } from './recipe';
import { defaultSystem } from '@/features/specialties/widgets/teeth/numbering';

const DAY = 86_400_000;

export interface BuildOptions {
  lang: Lang;
  /** The moment the sample is built (steps are dated back from it). */
  now: number;
  /** The "Presented by" name of the dentist (the account's), may be empty. */
  doctor?: string;
  /** The look of the files the case starts with (the dentist's usual choices); the sample sets its own `lang` and `formats`. */
  output?: Partial<CaseRecord['output']>;
  /** Called with the translation of "Step 3" style stage names the app writes for a stage with no name (the editor's own words). */
  untitled?: (n: number) => string;
}

const isBi = (v: unknown): v is Bi => !!v && typeof v === 'object' && Object.keys(v).length === 2 && typeof (v as Bi).en === 'string' && typeof (v as Bi).ar === 'string';

/** A recipe text in the sample's language. */
export const say = (t: Txt, lang: Lang): string => (typeof t === 'string' ? t : t[lang] || t.en);

/** A tool's stored value with every `{ en, ar }` pair replaced by the text of the sample's language. */
export function resolveBi(value: unknown, lang: Lang): unknown {
  if (isBi(value)) return value[lang] || value.en;
  if (Array.isArray(value)) return value.map((x) => resolveBi(x, lang));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolveBi(v, lang)]));
  return value;
}

/** The slot a problem column or a phase is stored under (its own `slot`, else its position), as a string. */
const slotOf = (col: { slot?: number }, i: number): string => String(col.slot ?? i);

function addChip(list: Tag[] | undefined, text: string): Tag[] {
  const cur = list ?? [];
  return cur.some((t) => eqi(t.text, text)) ? cur : [...cur, { text, hl: false }];
}

/** The standard specialty the recipe is about (throws a clear error for an unknown id: a recipe is code, never user input). */
export function standardSpecialty(id: string): Specialty {
  const sp = BUILT_IN_SPECIALTIES[id];
  if (!sp) throw new Error(`sample recipe: unknown specialty "${id}"`);
  return sp;
}

/** What the sync and the planning chart need to be told when no editor is open: the standard specialty, the built-in options and nothing "taught". */
function envOf(sp: Specialty, lang: Lang, untitled: ((n: number) => string) | undefined) {
  const sync: SyncContext = { sp, tree: BUILTIN_TREE, lang, taught: {} };
  return {
    sync,
    plan: { lang, system: defaultSystem(), specialtyId: sp.id, tree: BUILTIN_TREE, auto: { lang, ...(untitled ? { untitled } : {}) } },
    commit: { specialtyOf: (id: string) => BUILT_IN_SPECIALTIES[id] ?? sp, taughtWay: {} as Record<string, 'all' | 'each'> },
  };
}

/**
 * The case a recipe describes, without photos. Everything the editor would write for the dentist is written by the editor's code: the problem chips and key findings the
 * records imply (`syncDiagnosis`), and, for each treatment decided at the teeth, its plan line, its step in the right stage and its reasons (`commitPlanOnDraft`).
 */
export async function buildSampleCase(recipe: SampleRecipe, o: BuildOptions): Promise<CaseRecord> {
  const { lang, now } = o;
  const sp = standardSpecialty(recipe.specialty);
  const env = envOf(sp, lang, o.untitled);
  const c = blankCase(sp, { doctor: o.doctor ?? '', ...(o.output ? { output: o.output as CaseRecord['output'] } : {}) });
  c.status = 'active';
  c.createdAt = now;
  c.updatedAt = now;
  c.sample = { v: RECIPE_VERSION, at: now, story: recipe.specialty };
  c.output = { ...c.output, lang, formats: ['pptx', 'pdf', 'html'] };
  c.casetype = recipe.caseType;
  c.patient = { name: say(recipe.patient.name, lang), age: recipe.patient.age, dob: '', gender: recipe.patient.gender, cc: say(recipe.patient.cc, lang), fileNo: '' };
  // nothing about the sample is counted, backed up or sent: no stamp that says it was
  c.countedAt = null;
  c.exportedAt = null;

  // The clinical tools, as their forms would save them.
  for (const [id, value] of Object.entries(recipe.tools ?? {})) c.widgets = { ...c.widgets, [id]: resolveBi(value, lang) };

  // The tooth chart of findings: one `applyStatusTogether` per entry (the teeth of an entry are chosen together: one row of the diagnosis), as the pop-up does.
  if (recipe.teeth) {
    let chart: ToothChartData = parseToothChart({ formatVersion: 1, system: defaultSystem(), dentition: recipe.teeth.dentition ?? 'permanent', teeth: {} });
    for (const [option, teeth] of Object.entries(recipe.teeth.findings)) chart = applyStatusTogether(chart, teeth, option, true, BUILTIN_TREE);
    c.widgets = { ...c.widgets, teeth: chart };
  }

  // The connected flow's diagnosis: the problem chips and key findings the records imply, in the sample's language.
  const { ensureCaseTools } = await import('@/features/specialties/widgets/registry');
  await ensureCaseTools(c, sp.widgets);
  syncDiagnosis(c, env.sync);

  // Typed problem chips and key findings.
  for (const [label, chips] of Object.entries(recipe.problems ?? {})) {
    const at = sp.problem.findIndex((col) => eqi(col.label, label));
    if (at < 0) throw new Error(`sample recipe ${recipe.specialty}: no problem column "${label}"`);
    const slot = slotOf(sp.problem[at]!, at);
    for (const chip of chips) c.problem[slot] = addChip(c.problem[slot], say(chip, lang));
  }
  for (const f of recipe.keyFindings ?? []) {
    const text = say(f.text, lang);
    if (!c.findings.some((x) => eqi(x.text, text))) c.findings = [...c.findings, { text, flag: !!f.flag }];
  }

  // The treatments decided at the teeth: the real chooser writes the plan line, the step and its stage.
  const decided = new Map<string, string[]>();
  for (const t of recipe.treatments ?? []) {
    const plan0 = parseToothPlan(c.widgets.teethPlan, BUILTIN_TREE);
    const next: ToothPlanData = applyPlanItem(plan0, t.teeth, t.item, true, BUILTIN_TREE);
    commitPlanOnDraft(c, next, env.plan, t.way ? { ...env.commit, taughtWay: { ...env.commit.taughtWay, [rootOf(t.item)]: t.way } } : env.commit);
    decided.set(t.item, [...(decided.get(t.item) ?? []), ...t.teeth]);
    if (t.why?.length) {
      const reasons = t.why.map((x) => say(x, lang));
      // every plan line of the groups this treatment made (one for all the teeth, or one per tooth)
      const lines = (planTreatments(c, sp, BUILTIN_TREE, { lang, system: defaultSystem() }).find((x) => x.item === t.item)?.groups ?? []).filter((g) => g.teeth.every((f) => t.teeth.includes(f)) && g.teeth.some((f) => t.teeth.includes(f)));
      if (!lines.length || lines.some((g) => !g.line)) throw new Error(`sample recipe ${recipe.specialty}: no plan line for ${t.item} on ${t.teeth.join(',')}`);
      for (const g of lines) c.justify = withReasons(c, g.line!, reasons).justify;
    }
  }

  // Typed plan rows (specialties with no planning chart, or rows the chart does not write).
  for (const [label, values] of Object.entries(recipe.planRows ?? {})) {
    let row = c.plan.find((r) => eqi(r.label, label));
    if (!row) {
      row = { id: uid(6), label, values: [] };
      c.plan = [...c.plan, row];
    }
    for (const v of values) {
      const text = say(v.value, lang);
      if (!row.values.some((x) => eqi(x, text))) row.values = [...row.values, text];
      if (v.why?.length) c.justify[justifyKey(row.label, text)] = v.why.map((w) => say(w, lang)).join('; ');
    }
  }

  // Typed treatment steps.
  for (const [label, chips] of Object.entries(recipe.steps ?? {})) {
    const at = sp.steps.findIndex((col) => eqi(col.label, label));
    if (at < 0) throw new Error(`sample recipe ${recipe.specialty}: no treatment phase "${label}"`);
    const slot = slotOf(sp.steps[at]!, at);
    for (const chip of chips) c.steps[slot] = addChip(c.steps[slot], say(chip, lang));
  }

  // Progress: steps done some days ago.
  for (const d of recipe.done ?? []) {
    const at = now - d.daysAgo * DAY;
    const of = say(d.of, lang);
    const marks: Array<{ stageId: string; text: string }> = [];
    if (typeof d.of === 'string' && decided.has(of)) {
      const teeth = d.teeth ?? [...new Set(decided.get(of)!)].sort(compareFdi);
      for (const s of stepsOfOption(c, sp, BUILTIN_TREE, of, teeth)) marks.push({ stageId: s.stageId, text: s.text });
    } else {
      const view = deriveJourney(c, sp);
      for (const stage of view.stages) for (const s of stage.steps) if (chipKey(s.text) === chipKey(of)) marks.push({ stageId: stage.id, text: s.text });
    }
    if (!marks.length) throw new Error(`sample recipe ${recipe.specialty}: nothing to mark done for "${of}"`);
    for (const m of marks) writeJourney(c, putMark(c.journey, markKey(m.stageId, m.text), { s: 'done', at }, now));
  }
  if (recipe.nextVisitInDays !== undefined) {
    const when = new Date(now + recipe.nextVisitInDays * DAY);
    const ymd = `${when.getFullYear()}-${String(when.getMonth() + 1).padStart(2, '0')}-${String(when.getDate()).padStart(2, '0')}`;
    writeJourney(c, setNextVisit(c.journey, ymd));
  }
  return c;
}

/** The slot of a phase label: used by tests to read what a recipe step says. */
const phaseSlot = (sp: Specialty, label: string): string | undefined => {
  const at = sp.steps.findIndex((col) => eqi(col.label, label));
  return at < 0 ? undefined : slotOf(sp.steps[at]!, at);
};
;

/** What the installer made for each picture of the recipe, in the recipe's order. */
export interface MadePhoto {
  spec: RecipePhoto;
  photo: Pick<PhotoRecord, 'id' | 'category'>;
}

/**
 * Put the pictures into the case: the cover strip, the before / after pair, the hero (the first cover), and the photos that sit on a finding. Pure: returns the new
 * case. The diagnosis photo links use the point keys of the recipe (`i:teeth|caries.deep`, or `c:` plus the chip text's key).
 */
export function linkSamplePhotos(c: CaseRecord, made: readonly MadePhoto[]): CaseRecord {
  const next: CaseRecord = { ...c, beforeIds: [], afterIds: [], heroId: null };
  const covers = made.filter((m) => m.spec.cover);
  next.heroId = covers[0]?.photo.id ?? made.find((m) => m.spec.role === 'after')?.photo.id ?? null;
  for (const m of made) {
    if (m.spec.role === 'before') next.beforeIds = [...next.beforeIds, m.photo.id];
    if (m.spec.role === 'after') next.afterIds = [...next.afterIds, m.photo.id];
    if (m.spec.forFinding) {
      const pp = next.pointPhotos;
      writePointPhotos(next, addPointPhoto(pp, m.spec.forFinding, m.photo.id, m.spec.tooth));
    }
  }
  return next;
}

/** Re-exported for the tests: which teeth each treatment of a built case has. */
const plannedOf = (c: CaseRecord) => summarizePlan(parseToothPlan(c.widgets?.teethPlan, BUILTIN_TREE), BUILTIN_TREE).map((s) => ({ item: s.item, root: rootOf(s.item), teeth: s.teeth }));
const chartOf = (c: CaseRecord): ToothChartData => parseToothChart(c.widgets?.teeth, BUILTIN_TREE);
const systemOf = (c: CaseRecord) => storedSystem(c.widgets?.teeth) ?? defaultSystem();
