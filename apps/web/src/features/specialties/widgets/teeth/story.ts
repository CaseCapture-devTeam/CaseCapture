/**
 * The story of the teeth of one case, tooth by tooth: what is found on each (today) and what is planned for it, with the full path
 * of every option ("Extraction · surgical · with cyst"). Pure and free of React, so the patient page, the team view and the exports can
 * all read the same thing. This file knows nothing of the journey (it stays free of journey imports); `features/cases/toothJourney.ts` adds the steps
 * that touched each tooth.
 */
import { rootOf, type ToothOptionTree } from '@casecapture/shared';
import type { CaseRecord } from '@/domain/types';
import type { L10n } from '../schema';
import { parseToothChart, pathOf } from './model';
import { compareFdi, type Dentition, type NumberingSystem } from './numbering';
import { treeFor } from './options.store';
import { planChartContext } from './planContext';
import { parseToothPlan, planPathOf } from './planModel';
import { defaultSystem } from '@/features/specialties/widgets/teeth/numbering';

export interface StoryEntry {
  /** The option id as stored ("extraction.surgical"). */
  id: string;
  /** The path with the short names, in both languages ("Extraction · surgical"). */
  path: L10n;
  /** The root id ("extraction"). */
  root: string;
  /** The dentist's note on an "other" option. */
  note?: string;
}

export interface ToothStoryEntry {
  /** FDI number (the numbering system says how to show it). */
  fdi: string;
  findings: StoryEntry[];
  plan: StoryEntry[];
}

export interface ToothStory {
  /** The numbering system the case's charts use (the planning chart follows the findings chart). */
  system: NumberingSystem;
  /** The dentition the charts show (widened so no tooth that has a finding or a plan is hidden). */
  dentition: Dentition;
  /** Teeth that have a finding or a plan, in FDI chart order. */
  teeth: ToothStoryEntry[];
}

/** What the two tooth charts of a case say about each tooth. A case with no tooth chart gives no teeth. */
export function toothStory(c: Pick<CaseRecord, 'widgets'> & Partial<Pick<CaseRecord, 'specialty'>>, tree: ToothOptionTree = treeFor(c)): ToothStory {
  const widgets = c.widgets as Record<string, unknown> | undefined;
  const findings = parseToothChart(widgets?.teeth, tree);
  const plan = parseToothPlan(widgets?.teethPlan, tree);
  const { system, dentition } = planChartContext(widgets, plan, defaultSystem(), 'permanent', tree);
  const fdis = [...new Set([...Object.keys(findings.teeth), ...Object.keys(plan.teeth)])].sort(compareFdi);
  return {
    system,
    dentition,
    teeth: fdis.map((fdi) => ({
      fdi,
      findings: (findings.teeth[fdi]?.status ?? []).map((id) => ({
        id,
        path: pathOf(tree, findings.labels, id),
        root: rootOf(id),
        ...(id === 'other' && findings.teeth[fdi]?.note ? { note: findings.teeth[fdi].note } : {}),
      })),
      plan: (plan.teeth[fdi]?.plan ?? []).map((id) => ({
        id,
        path: planPathOf(tree, plan.labels, id),
        root: rootOf(id),
        ...(id === 'other' && plan.teeth[fdi]?.note ? { note: plan.teeth[fdi].note } : {}),
      })),
    })),
  };
}
