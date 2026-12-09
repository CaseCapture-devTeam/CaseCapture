/**
 * The words of the rows of "Problems and their treatment", worked out once from the case's numbering and dentition: the tooth badge, the "not planned yet" line and the
 * name of the badge as a button. Teeth that are a GROUP read as its words ("Full mouth", "Upper arch", "Upper right", see `toothGroups.ts`) instead of a list; a long list
 * that is no group is short on the screen ("18, 17, 16 …", "29 teeth are not planned yet") with the whole list kept for hover and assistive technology.
 * Pure: the caller hands in `t`, so a screen and a test use the same code.
 */
import type { TFunction } from 'i18next';
import type { Lang } from '@/features/specialties/widgets/schema';
import { toothText, type Dentition, type NumberingSystem } from '@/features/specialties/widgets/teeth/numbering';
import { groupTextOf } from '@/features/specialties/widgets/teeth/toothGroups';
import { COUNT_FORM_OVER } from './autoDiagnosis';
import type { CoverageRow } from './coverage';

export interface BadgeWords {
  /** What the badge shows. */
  text: string;
  /** Everything the badge stands for (hover, assistive technology). */
  full: string;
  /** The badge is a group's words (not numbers: it does not need the left-to-right direction numbers keep). */
  group: boolean;
}

export interface ProblemWords {
  badge: (teeth: readonly string[]) => BadgeWords;
  /** The warning of an open row ("Not planned yet", "Tooth 14 is not planned yet", "Teeth 14, 15 are not planned yet", "Lower arch is not planned yet", "29 teeth are not planned yet"); `full` is the list of teeth when `text` says only how many. */
  unplanned: (row: CoverageRow) => { text: string; full?: string };
  /** The name of the badge as a button ("Plan teeth 36, 37", "Plan: Full mouth"). */
  planName: (teeth: readonly string[]) => string;
}

/** Numbers keep their left-to-right order inside right-to-left text. */
const isolate = (s: string): string => `⁦${s}⁩`;

export function problemWords(opts: { t: TFunction; lang: Lang; system: NumberingSystem; dentition: Dentition }): ProblemWords {
  const { t, lang, system, dentition } = opts;
  const numbers = (teeth: readonly string[]) => teeth.map((f) => toothText(f, system)).join(', ');
  const groupOf = (teeth: readonly string[]) => groupTextOf(teeth, dentition, lang);
  return {
    badge: (teeth) => {
      const group = groupOf(teeth);
      if (group) return { text: group, full: group, group: true };
      return { text: isolate(`${numbers(teeth.slice(0, 3))}${teeth.length > 3 ? ' …' : ''}`), full: isolate(numbers(teeth)), group: false };
    },
    unplanned: (row) => {
      if (row.status !== 'partly') return { text: t('cycle.notPlanned') };
      const teeth = row.unplannedTeeth;
      const group = groupOf(teeth);
      if (group) return { text: t('cycle.partlyPlannedGroup', { group }) };
      if (teeth.length > COUNT_FORM_OVER) return { text: t('cycle.partlyPlannedCount', { count: teeth.length }), full: isolate(numbers(teeth)) };
      return { text: t('cycle.partlyPlanned', { count: teeth.length, teeth: isolate(numbers(teeth)) }) };
    },
    planName: (teeth) => {
      const group = groupOf(teeth);
      if (group) return t('cycle.planGroup', { group });
      return t(teeth.length === 1 ? 'cycle.planTooth' : 'cycle.planTeeth', { teeth: numbers(teeth) });
    },
  };
}
