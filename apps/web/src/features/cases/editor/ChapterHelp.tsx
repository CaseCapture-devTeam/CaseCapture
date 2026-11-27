import { GuideButton } from '@/features/guide/GuideButton';
import { readDiagnoseProto } from '@/app/diagnoseProto';
import type { GuideId } from '@/features/guide/guides';

export type HelpChapter = Extract<GuideId, 'diagnose' | 'plan' | 'track'>;

/**
 * The "Guide" button at the end of a chapter's title row (Diagnose, Plan, Track). The guidance that used to be printed under the title lives in the chapter's
 * guide: a moving tutorial and a few short points (see `features/guide`, one entry per screen in `guides.ts`). This stays a thin wrapper so the chapters do not change,
 * and keeps the `data-chapter-help` mark that tests and tours look for.
 */
export function ChapterHelp({ chapter }: { chapter: HelpChapter }) {
  // PROTOTYPE (branch proto/diagnose-simple): the one Guide button lives in the top bar
  if (readDiagnoseProto()) return null;
  return <GuideButton id={chapter} data-chapter-help={chapter} />;
}
