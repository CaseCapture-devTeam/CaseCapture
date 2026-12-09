import { useMemo } from 'react';
import { batchesToAnswer } from '../charts/overlay';
import { CHART_LIMITS } from '../charts/types';
import type { ChartsCtx } from '../view/teamCharts';
import type { PageData } from './ctx';

/**
 * What the tooth charts of a chapter need to know about the page: the team's view of the case, who is looking and what they may do. A colleague the lead allowed edits
 * the charts (never on the sample case, and not while the lead has as many edits to answer as the case may hold). Shared by Diagnose (findings chart) and Plan (planned chart).
 */
export function useChartsCtx(data: PageData): ChartsCtx {
  const { c, view, lang } = data;
  return useMemo<ChartsCtx>(
    () => ({
      view,
      viewerId: data.viewerId,
      body: c.body,
      lang,
      isLead: data.isLead,
      canEdit: view.canEditCharts && !c.sample && batchesToAnswer(view).length < CHART_LIMITS.waiting,
      myStages: data.myStages,
      specialty: c.specialty,
      writeChart: data.writeChart,
    }),
    [view, data.viewerId, c.body, c.sample, c.specialty, lang, data.isLead, data.myStages, data.writeChart],
  );
}
