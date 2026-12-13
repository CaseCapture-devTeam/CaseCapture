import { rootOf, segmentLabel, type ToothOptionLabels, type ToothOptionTree } from '@casecapture/shared';
import type { StageView } from '@/features/cases/journey';
import { matchStage } from '@/features/cases/planSteps';
import { pick, type Lang } from '@/features/specialties/widgets/schema';
import type { ToothChartData } from '@/features/specialties/widgets/teeth/model';
import { compareFdi } from '@/features/specialties/widgets/teeth/numbering';
import { snapshotFor } from '@/features/specialties/widgets/teeth/optionIds';
import { planPathOf, type ToothPlanData } from '@/features/specialties/widgets/teeth/planModel';
import { CHART_LIMITS, type ChartEditDraft, type ChartNote, type ChartOp, type ChartSide, type ChartStep } from './types';

/**
 * One pop-up session of a colleague, turned into what is sent. The tooth charts hand the host the WHOLE chart after every tap (as the editor does); the session
 * keeps the chart as it was when the pop-up opened (`base`) and the chart as it is when it closes (`final`), and the difference between the two IS the session:
 * an option the tooth holds now and did not hold before is a "set", one it held and no longer holds is a "clear", and a tap that undid an earlier tap in the same
 * session leaves no trace at all. Pure: no React, no storage, no clock.
 *
 * ONE session = ONE batch. The only case that makes more is a session so large that its operations do not fit in one batch (64): they are cut in order, and each
 * piece is a batch on its own (the lead answers each).
 */

type Chart = ToothChartData | ToothPlanData;

const listOf = (side: ChartSide, chart: Chart, fdi: string): string[] => {
  const e = chart.teeth[fdi] as { status?: string[]; plan?: string[] } | undefined;
  return (side === 'findings' ? e?.status : e?.plan) ?? [];
};
const noteOf = (chart: Chart, fdi: string): string => (chart.teeth[fdi] as { note?: string } | undefined)?.note ?? '';

/** The operations that turn `base` into `final`: clears first, then sets, teeth in chart order. */
export function diffOps(side: ChartSide, base: Chart, final: Chart): ChartOp[] {
  const fdis = [...new Set([...Object.keys(base.teeth), ...Object.keys(final.teeth)])].sort(compareFdi);
  const off: ChartOp[] = [];
  const on: ChartOp[] = [];
  for (const fdi of fdis) {
    const before = listOf(side, base, fdi);
    const after = listOf(side, final, fdi);
    for (const id of before) if (!after.includes(id)) off.push({ fdi, id, on: false });
    for (const id of after) if (!before.includes(id)) on.push({ fdi, id, on: true });
  }
  return [...off, ...on];
}

/** The notes that changed (a note only exists on a tooth that holds "other"; clearing a note to nothing cannot be sent, see the report). */
export function diffNotes(side: ChartSide, base: Chart, final: Chart): ChartNote[] {
  const out: ChartNote[] = [];
  for (const fdi of Object.keys(final.teeth).sort(compareFdi)) {
    const text = noteOf(final, fdi).trim();
    if (text && text !== noteOf(base, fdi).trim() && listOf(side, final, fdi).includes('other')) out.push({ fdi, text });
  }
  return out;
}

/** The names of the options a batch sets that are outside the built-in tree (the dentist's own items), so every device can draw them. */
export function ownLabels(side: ChartSide, tree: ToothOptionTree, ops: readonly ChartOp[]): ToothOptionLabels | undefined {
  const out: ToothOptionLabels = {};
  for (const o of ops) if (o.on) Object.assign(out, snapshotFor(side, side === 'findings' ? tree.findings : tree.plan, o.id));
  return Object.keys(out).length ? out : undefined;
}

export interface StagePick {
  /** The stages the colleague owns, in journey order. */
  stages: readonly StageView[];
  /** A stage's preset steps (the words `matchStage` compares). */
  presetsOf: (stage: StageView) => readonly string[];
}

const namesOf = (tree: ToothOptionTree, labels: ToothOptionLabels | undefined, id: string): string[] => {
  const root = rootOf(id);
  return (id === root ? [root] : [root, id]).flatMap((x) => [segmentLabel(tree.plan, labels, x, 'en'), segmentLabel(tree.plan, labels, x, 'ar')]);
};

/**
 * The stage a plan batch's steps go to: the colleague's own. One stage: that one. Several: for every newly planned option, `matchStage` among HIS stages only; the
 * stage that wins most options (the earliest on a tie). None: no stage (the lead places the steps). `setIds` are the options the session set.
 */
export function stageForSteps(own: StagePick, setIds: readonly string[], tree: ToothOptionTree, labels: ToothOptionLabels | undefined): StageView | undefined {
  const { stages, presetsOf } = own;
  if (stages.length === 0) return undefined;
  if (stages.length === 1) return stages[0];
  const wins = new Map<string, number>();
  for (const id of setIds) {
    const hit = matchStage(stages, rootOf(id), namesOf(tree, labels, id), (s) => presetsOf(s) as string[]);
    if (hit) wins.set(hit.stage.id, (wins.get(hit.stage.id) ?? 0) + 1);
  }
  const best = Math.max(0, ...wins.values());
  return stages.find((s) => wins.get(s.id) === best && best > 0) ?? stages[0];
}

/** The steps of the options a batch plans: one step per option (the wording of "From your plan"), with the teeth of that option in THIS batch. */
export function stepsFor(ops: readonly ChartOp[], tree: ToothOptionTree, labels: ToothOptionLabels | undefined, lang: Lang): ChartStep[] {
  const byOption = new Map<string, string[]>();
  for (const o of ops) {
    if (!o.on || rootOf(o.id) === 'other') continue;
    byOption.set(o.id, [...(byOption.get(o.id) ?? []), o.fdi]);
  }
  const out: ChartStep[] = [];
  for (const [optionId, teeth] of byOption) {
    const text = pick(planPathOf(tree, labels, optionId), lang).trim().slice(0, CHART_LIMITS.stepText);
    if (text) out.push({ optionId, text, teeth: [...new Set(teeth)].sort(compareFdi).slice(0, CHART_LIMITS.stepTeeth) });
  }
  return out.slice(0, CHART_LIMITS.steps);
}

export interface SessionInput {
  side: ChartSide;
  tree: ToothOptionTree;
  /** The chart when the pop-up opened, and when it closed. */
  base: Chart;
  final: Chart;
  /** The case's language (the wording of the steps). */
  lang: Lang;
  /** Plan side: the stages the colleague owns (none = no stage, no steps). */
  own?: StagePick;
}

/** The batches a session sends: none for an empty session, one normally. */
export function sessionDrafts(input: SessionInput): ChartEditDraft[] {
  const { side, tree, base, final, lang } = input;
  const ops = diffOps(side, base, final);
  const notes = diffNotes(side, base, final);
  // A note on a tooth the session otherwise left alone needs an operation to ride on: setting "other" again says nothing new, the note says the rest.
  for (const n of notes) if (!ops.some((o) => o.fdi === n.fdi)) ops.push({ fdi: n.fdi, id: 'other', on: true });
  if (!ops.length) return [];
  const stage = side === 'plan' && input.own ? stageForSteps(input.own, [...new Set(ops.filter((o) => o.on && rootOf(o.id) !== 'other').map((o) => o.id))], tree, ownLabels(side, tree, ops)) : undefined;
  const drafts: ChartEditDraft[] = [];
  for (let i = 0; i < ops.length; i += CHART_LIMITS.ops) {
    const part = ops.slice(i, i + CHART_LIMITS.ops);
    const teeth = new Set(part.map((o) => o.fdi));
    const labels = ownLabels(side, tree, part);
    const steps = stage ? stepsFor(part, tree, labels, lang) : [];
    const partNotes = notes.filter((n) => teeth.has(n.fdi));
    drafts.push({
      side,
      ops: part,
      ...(partNotes.length ? { note: partNotes } : {}),
      ...(labels ? { labels } : {}),
      ...(stage && steps.length ? { stageId: stage.id, steps } : {}),
    });
  }
  return drafts;
}
