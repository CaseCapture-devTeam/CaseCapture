/**
 * Does the plan answer the problems? For every PROBLEM that is tied to teeth (a tooth-chart item: an option and its teeth) this says whether every one of
 * its teeth has a planned treatment that ANSWERS it, which treatments those are, how many steps of the journey are about them, and what the app would suggest
 * planning for it. Each problem waits for its own treatment (see `answers.ts`): a treatment that sits on the same teeth for another problem does not count; it is listed
 * as an `offers` entry, one tap for the dentist to say it treats this problem too. A problem that is not tied to teeth (a chip from the gum chart, a ceph table, or one the
 * dentist typed) is listed without a status. Pure: reads the case only.
 *
 * Only PROBLEMS wait for a treatment. A row whose point is a FINDING (a normal or neutral state, or a tooth item the dentist flipped) has `kind: 'finding'`, no status, and is in
 * no count; the screens list it quietly apart (see `diagnosisPoints` for how the kind is decided).
 */
import type { ToothOptionTree } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { pick, type Lang } from '@/features/specialties/widgets/schema';
import { suggestPlan } from '@/features/specialties/widgets/teeth/smartSuggest';
import { compareFdi } from '@/features/specialties/widgets/teeth/numbering';
import { parseToothPlan, planPathOf, planStepOptionOf, type ToothPlanData } from '@/features/specialties/widgets/teeth/planModel';
import { slotKey } from '@/features/templates/identity';
import { eqi } from '@/lib/text';
import { chipKey } from '@/lib/chipAlias';
import { deriveJourney, type JourneyView } from '../journey';
import { pointKeyOfItem } from '../pointPhotos';
import { namedSteps } from '../planSteps';
import { toothJourney } from '../toothJourney';
import { TEETH_TOOL, deriveDiagnosis, diagnosisLang, isToothItem, type DiagnosisItem } from './autoDiagnosis';
import { answersOf } from './answers';
import { diagnosisPoints } from '../diagnosisPoints';
import { plannedOf } from './otherPlan';
import { readingPoints, suggestionSources, type ReadingSource } from './readings';
import { isHidden, isReadingKey, isSkipped, parseProblemPlans } from '../problemPlans';
import { kindResolver, type KindOf, type PointKind } from './pointKind';
import { readAuto } from './sync';
import { withRowLinks } from '../rowLinks';

/** `planned`: every tooth has a planned treatment. `partly`: some do. `none`: none does. */
type CoverageStatus = 'planned' | 'partly' | 'none';

export interface CoverageRow {
  /** `<tool>|<item id>` for a tooth item, `chip|<slot>|<text>` for a problem that is not tied to teeth (`chip||<text>` when it sits in no problem column). */
  id: string;
  /** The diagnosis point it is (`i:<tool>|<item id>` or `c:<words>`, see pointPhotos.ts), the key of the dentist's finding-or-problem choice. */
  key: string;
  /** A problem waits for a treatment; a finding does not (it has no status and is counted nowhere). */
  kind: PointKind;
  text: string;
  /** The problem-list column it sits in (the specialty's own name), when known. */
  column?: string;
  /** The tooth-chart item behind a tooth-linked problem. */
  item?: DiagnosisItem;
  /** The teeth of a tooth-linked problem (FDI, chart order); empty for a problem without teeth. */
  teeth: string[];
  /** Only for a tooth-linked problem. */
  status?: CoverageStatus;
  /** A key finding: its words are among the key findings (it is starred in the Diagnose tab). */
  isKey?: boolean;
  /** Only for a reading of a clinical tool outside its norm ("From your records", key `r:<tool>|<field>`): its tool, whether it is flagged, and `gone` once it is back in its norm (its treatments stay). */
  reading?: { tool: string; marked: boolean; gone?: boolean };
  /** Only for a point or reading that is not tied to teeth: where it comes from, so its row can say so. `from`: the clinical tool (and its reading) that wrote or offers it. */
  source?: { from?: ReadingSource };
  /** The other keys the same problem was told by before (a reading it joined, the typed chip it was before a tool wrote it): their treatments are read and written under `key`. */
  alsoKeys?: string[];
  /** Only for a problem that is not tied to teeth, once the dentist chose treatments for it: each with its plan row and the title of the stage its step sits in now. */
  otherPlans?: Array<{ row: string; value: string; stage?: string }>;
  plannedTeeth: string[];
  unplannedTeeth: string[];
  /** The planned treatments that answer this problem (the plan chart's path labels, once each, in the plan chart's order). */
  treatments: string[];
  /** The option ids (full ids) behind `treatments`, in the same order. */
  answering: string[];
  /** Other treatments planned on some of its teeth: they could answer it too if the dentist says so (one tap). Never counted as planned. */
  offers: Array<{ id: string; label: string }>;
  /** The dentist said "Not treating this" (and nothing is planned for it): it stops waiting, and is in no count. */
  skipped?: true;
  /** How many steps of the journey belong to the treatments that answer it and name one of its teeth (0 when none answers). */
  steps: number;
  /** Those steps themselves, as `<stageId>|<chipKey(text)>` (what the journey keys a step by). Only on a tooth-linked problem that has some. */
  stepKeys?: string[];
  /** What the app would suggest planning for it (the first suggestion of the plan chart's rules), when it has one and the problem is not covered. */
  suggested?: { id: string; label: string; newBridge: boolean };
}

export interface Coverage {
  rows: CoverageRow[];
  /** Problems with a treatment (every tooth planned, or a treatment chosen for one that is not tied to teeth), and the ones that still need a plan. */
  planned: number;
  toPlan: number;
}

export interface CoverageOptions {
  /** The items of the records, when the caller has them already. */
  items?: readonly DiagnosisItem[];
  /** The journey of the case, when the caller has it already. */
  view?: Pick<JourneyView, 'stages'>;
  /** How a point's kind is decided; default: the case's own flips, else the app's guess (the team page reads the lead's result instead). */
  kindOf?: KindOf;
}

export function coverageOf(c0: CaseRecord, sp: Specialty, tree: ToothOptionTree, lang: Lang = diagnosisLang(c0), opts: CoverageOptions = {}): Coverage {
  const items = opts.items ?? deriveDiagnosis(c0, sp, tree, diagnosisLang(c0));
  // what is linked to a row that is no longer there (an option that used to be one row) is read as if it were already carried to the rows that hold its teeth
  const c = withRowLinks(c0, items);
  const plan: ToothPlanData = parseToothPlan(c.widgets?.teethPlan, tree);
  const view = opts.view ?? deriveJourney(c, sp);
  const journey = toothJourney(c, view, tree);
  const named = namedSteps(view, plan, tree);
  const stepsOf = new Map(journey.teeth.map((t) => [t.fdi, t.steps]));
  // a record whose chip the dentist deleted is a record he does not want in the diagnosis: it is not asked to be planned either
  const memory = readAuto(c.widgets?.[TEETH_TOOL]);
  const kindOf = opts.kindOf ?? kindResolver(c, sp);

  // the teeth of every tooth problem, so a treatment chosen for one problem is not taken for another on the same tooth
  const teethOf = new Map<string, string[]>();
  for (const x of items.filter(isToothItem)) {
    teethOf.set(x.id, x.teeth);
    // what was chosen for the option while it was ONE row is chosen for every one of its rows: it claims all their teeth
    if (x.from) teethOf.set(x.from, [...new Set([...(teethOf.get(x.from) ?? []), ...x.teeth])]);
  }
  const rows: CoverageRow[] = [];
  const toothTexts: string[] = [];
  for (const it of items) {
    if (!isToothItem(it)) continue;
    toothTexts.push(it.text, ...(it.legacy ?? []));
    // the chip this record wrote earlier may still carry older words ("Bruxism: 32 teeth" before "Bruxism: full mouth"): it is the same problem, not another one
    // (a row of an option that used to be one row follows what was decided for that one row until it has a memory of its own)
    const mem = memory[it.id] ?? (it.from ? memory[it.from] : undefined);
    const written = mem?.problem?.text;
    if (written) toothTexts.push(written);
    if (mem?.off) continue;
    const key = pointKeyOfItem(it);
    // a tooth item the dentist flipped to a finding waits for no treatment: no status, no count (what is planned on its teeth stays in the plan)
    if (kindOf({ key, text: it.text, ...(it.problem ? { column: it.problem.column } : {}), item: it }).kind === 'finding') {
      rows.push({ id: `${it.tool}|${it.id}`, key, kind: 'finding', text: it.text, ...(it.problem ? { column: it.problem.column } : {}), item: it, teeth: [...it.teeth].sort(compareFdi), plannedTeeth: [], unplannedTeeth: [], treatments: [], answering: [], offers: [], steps: 0 });
      continue;
    }
    const answered = answersOf(plan, tree, { id: it.id, ...(it.from ? { from: it.from } : {}), option: it.option, teeth: it.teeth }, teethOf);
    const { answering, offers } = answered;
    // a WHOLE-MOUTH treatment chosen for this tooth problem (from the tooth's pop-up, e.g. a Hawley retainer for a rotated tooth) answers it on every one of its teeth
    const wholeMouth = plannedOf(c, key, view.stages);
    const planned = wholeMouth.length ? [...it.teeth] : answered.planned;
    const unplanned = it.teeth.filter((f) => !planned.includes(f));
    const status: CoverageStatus = unplanned.length === 0 ? 'planned' : planned.length === 0 ? 'none' : 'partly';
    const held = (plan.teeth[it.teeth[0]!]?.plan ?? []).filter((id) => it.teeth.every((f) => plan.teeth[f]?.plan.includes(id)));
    const skipped = status !== 'planned' && isSkipped(c.problemPlans, key);
    const first = status === 'planned' || skipped ? undefined : suggestPlan({ teeth: it.teeth.map(() => [it.option]), fdis: it.teeth, tree, held })[0];
    // the steps of the treatments that answer it: the ones the plan made for them (its records), and any step whose words name one of them
    const mine = new Set<string>();
    for (const [key, rec] of Object.entries(plan._steps ?? {})) if (answering.includes(planStepOptionOf(key)) && rec.teeth.some((f) => it.teeth.includes(f))) mine.add(`${rec.stage}|${chipKey(rec.text)}`);
    for (const x of named) if (answering.some((id) => x.named.has(id)) && x.step.teeth.some((f) => it.teeth.includes(f))) mine.add(`${x.stage.id}|${x.step.key}`);
    const seen = new Set<string>();
    const steps = it.teeth.flatMap((f) => stepsOf.get(f) ?? []).filter((s) => {
      const key = `${s.stageId}|${s.stepKey}`;
      if (seen.has(key) || !mine.has(key)) return false;
      seen.add(key);
      return true;
    });
    rows.push({
      id: `${it.tool}|${it.id}`,
      key,
      kind: 'problem',
      text: it.text,
      ...(it.problem ? { column: it.problem.column } : {}),
      item: it,
      teeth: [...it.teeth].sort(compareFdi),
      status,
      plannedTeeth: planned,
      unplannedTeeth: unplanned,
      treatments: answering.map((id) => pick(planPathOf(tree, plan.labels, id), lang)),
      answering,
      offers: offers.map((id) => ({ id, label: pick(planPathOf(tree, plan.labels, id), lang) })),
      steps: steps.length,
      ...(skipped ? { skipped: true as const } : {}),
      ...(steps.length ? { stepKeys: steps.map((x) => `${x.stageId}|${x.stepKey}`) } : {}),
      ...(wholeMouth.length ? { otherPlans: wholeMouth } : {}),
      ...(first ? { suggested: { id: first.id, label: pick(planPathOf(tree, plan.labels, first.id), lang), newBridge: first.newBridge } } : {}),
    });
  }

  // The problems that are not tied to teeth are the points of the Diagnose tab (one source of truth: `diagnosisPoints`, in its order): the key findings and the chips he typed, and
  // what a clinical tool wrote without a chip in a problem column. A point is listed once: a tooth row's key or words (a chip written by a tool item is the same point) skip it.
  const toothKeys = new Set(rows.map((r) => r.key));
  const seenText = [...toothTexts];
  const toolItems = new Map(items.filter((x) => x.kind === 'tool').map((x) => [chipKey(x.text), x] as const));
  const slotOfColumn = (label: string | undefined): string => {
    const at = label ? sp.problem.findIndex((col) => col.label === label) : -1;
    return at < 0 ? '' : slotKey(sp.problem[at]!, at);
  };
  const stages = view.stages;
  const sources = suggestionSources(c, sp, lang);
  for (const pt of diagnosisPoints(c, sp, tree, lang, { items, kindOf })) {
    if (toothKeys.has(pt.key) || !pt.text.trim() || seenText.some((x) => eqi(x, pt.text))) continue;
    seenText.push(pt.text);
    const item = toolItems.get(chipKey(pt.text));
    const key = item ? pointKeyOfItem(item) : pt.key;
    const also = item && pt.key !== key ? [pt.key] : [];
    const from = item ? sources.get(`${item.tool}|${item.id}`) : undefined;
    const plans = pt.kind === 'problem' ? plannedOf(c, [key, ...also], stages) : [];
    const skipped = pt.kind === 'problem' && !plans.length && isSkipped(c.problemPlans, [key, ...also]);
    rows.push({
      id: `chip|${slotOfColumn(pt.column)}|${pt.text}`,
      key,
      kind: pt.kind,
      text: pt.text,
      ...(pt.column ? { column: pt.column } : {}),
      ...(pt.isKey ? { isKey: true } : {}),
      teeth: [],
      plannedTeeth: [],
      unplannedTeeth: [],
      treatments: [],
      answering: [],
      offers: [],
      steps: 0,
      ...(plans.length ? { otherPlans: plans } : {}),
      ...(skipped ? { skipped: true as const } : {}),
      ...(from ? { source: { from } } : {}),
      ...(also.length ? { alsoKeys: also } : {}),
    });
  }

  // The readings of the clinical tools outside their norm are OFFERED, not forced: below the problems, grouped by tool. One that a point already says (its chip, or the same words) is
  // not listed twice. They wait for no treatment (they are not in "to plan") until the dentist chooses one for it; then it counts as planned.
  const readings = readingPoints(c, sp, lang);
  const live = new Set(readings.map((r) => r.key));
  for (const rd of readings) {
    if (seenText.some((x) => eqi(x, rd.text)) || rd.suggested.some((s) => seenText.some((x) => eqi(x, s)))) {
      // the same problem told twice (or three times: a key finding, a column problem and the reading its band suggests both of): ONE row. The row keeps one key (the column problem's,
      // else the first); the others' keys are read and written under it, it is a key finding if any of them was, and it names the reading it came from
      const hosts = rows.filter((r) => !r.status && !r.reading && !r.item && r.kind === 'problem' && (eqi(r.text, rd.text) || rd.suggested.some((s) => eqi(r.text, s))));
      const host = hosts.find((r) => r.column) ?? hosts[0];
      if (host) {
        const more = new Set(host.alsoKeys ?? []);
        for (const o of hosts) {
          if (o === host) continue;
          more.add(o.key);
          for (const k of o.alsoKeys ?? []) more.add(k);
          if (o.isKey) host.isKey = true;
          if (!host.source?.from && o.source?.from) host.source = { ...host.source, from: o.source.from };
          rows.splice(rows.indexOf(o), 1);
        }
        more.add(rd.key);
        more.delete(host.key);
        host.alsoKeys = [...more];
        if (!host.source?.from) host.source = { ...host.source, from: { tool: rd.group, measure: rd.measure, value: rd.value } };
        const joined = plannedOf(c, [host.key, ...host.alsoKeys], stages);
        if (joined.length) host.otherPlans = joined;
      }
      continue;
    }
    seenText.push(rd.text);
    // a reading the dentist removed from the list is not a problem of this case (it stays in the records)
    if (isHidden(c.problemPlans, rd.key)) continue;
    const plans = plannedOf(c, rd.key, stages);
    const skipped = !plans.length && isSkipped(c.problemPlans, rd.key);
    rows.push({ id: `reading|${rd.tool}|${rd.key.slice(rd.key.indexOf('|') + 1)}`, key: rd.key, kind: 'problem', text: rd.text, column: rd.group, reading: { tool: rd.tool, marked: rd.marked }, source: { from: { tool: rd.group, measure: rd.measure, value: rd.value } }, teeth: [], plannedTeeth: [], unplannedTeeth: [], treatments: [], answering: [], offers: [], steps: 0, ...(plans.length ? { otherPlans: plans } : {}), ...(skipped ? { skipped: true as const } : {}) });
  }
  // a reading with treatments that is back in its norm keeps them, and says so
  for (const [key, p] of Object.entries(parseProblemPlans(c.problemPlans) ?? {})) {
    if (!isReadingKey(key) || live.has(key) || !p.items.length || p.hide) continue;
    const tool = key.slice(2, key.indexOf('|'));
    rows.push({ id: `reading|${tool}|${key.slice(key.indexOf('|') + 1)}`, key, kind: 'problem', text: p.label ?? key, ...(p.group ? { column: p.group } : {}), reading: { tool, marked: false, gone: true }, teeth: [], plannedTeeth: [], unplannedTeeth: [], treatments: [], answering: [], offers: [], steps: 0, otherPlans: plannedOf(c, key, stages) });
  }

  const linked = rows.filter((r) => r.status);
  const others = rows.filter((r) => !r.status && r.kind === 'problem' && !r.reading);
  const done = rows.filter((r) => !r.status && r.kind === 'problem' && r.otherPlans).length;
  return { rows, planned: linked.filter((r) => r.status === 'planned').length + done, toPlan: linked.filter((r) => r.status !== 'planned' && !r.skipped).length + others.filter((r) => !r.otherPlans && !r.skipped).length };
}
