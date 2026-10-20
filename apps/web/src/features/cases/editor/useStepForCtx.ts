import { useMemo, useState } from 'react';
import { useEditor } from '@/app/stores';
import type { JourneyView } from '../journey';
import { askingBoxes, namesOf, type StepForCtx } from '../cycle/StepFor';
import { problemOrder, stepProblems } from '../cycle/stepLinks';
import { useCycleView } from '../cycle/useCycleView';
import { dismissStepFor, setStepForKeys } from './stepForActions';
import { useEditorWords } from './useEditorWords';

/**
 * What the Track chapter's steps need to say which problem they are for, for the case open in the editor: the links worked out once per version of the case (`stepProblems`), the problems with
 * their words in the language in use, and the three things the dentist can do about a step (say it, "Not now", open its window). `view` is the journey the screen draws. `null` while the case has no
 * diagnosis view (the connected flow is off): the steps then show no "for" line at all.
 */
export function useStepForCtx(view: JourneyView, enabled = true): { ctx: StepForCtx | null; target: { stageId: string; text: string } | null; close: () => void } {
  const c = useEditor((s) => s.c);
  const cycle = useCycleView(enabled);
  const { say, sayDerived } = useEditorWords();
  const [target, setTarget] = useState<{ stageId: string; text: string } | null>(null);
  const rows = cycle?.coverage.rows;
  const ctx = useMemo<StepForCtx | null>(() => {
    if (!c || !rows) return null;
    const links = stepProblems(c, view, rows);
    const { rows: problems, nameOf } = namesOf(rows, sayDerived);
    return {
      links,
      rows: problems,
      order: problemOrder(rows),
      nameOf,
      say,
      boxes: askingBoxes(view, links),
      actions: { set: setStepForKeys, notNow: dismissStepFor, open: (stageId, text) => setTarget({ stageId, text }) },
    };
  }, [c, rows, view, say, sayDerived]);
  return { ctx, target, close: () => setTarget(null) };
}
