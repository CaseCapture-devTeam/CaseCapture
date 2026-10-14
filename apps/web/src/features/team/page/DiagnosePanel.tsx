import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Stethoscope } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { CHART_TOOLS, ChartSection, FindingsRead, PatientBlock, ProblemListRead, ToolsRead, showsChart } from '../view/clinical';
import { ChapterEmpty, ChapterTop } from './Chain';
import type { PageData } from './ctx';
import { useChartsCtx } from './chartsCtx';
import { findingPhotoLookup } from './findingLookup';

/**
 * Diagnose, the first chapter: what was found. The patient's details (when the lead shares them), then the records on the left (the findings tooth chart, which a colleague
 * the lead allowed edits, and the other clinical tools) and the diagnosis on the right (the key findings and the problem list): side by side from the `xl` width, one
 * column below it, the records first. Only what the lead filled in is drawn; a case with nothing yet says so.
 */
export function DiagnosePanel({ data }: { data: PageData }) {
  const { t } = useTranslation();
  const { c, lang } = data;
  const team = useChartsCtx(data);
  const body = c.body;
  // The pictures linked to the findings (read-only for every role: only the lead links pictures, on his own device).
  const lookup = useMemo(() => findingPhotoLookup(c.pointPhotos, c.photos), [c.pointPhotos, c.photos]);
  const photos = { lookup, actions: data.actions };

  const chart = showsChart(body, 'findings', team);
  const otherTools = Object.keys(body.widgets ?? {}).some((id) => !CHART_TOOLS.has(id));
  const records = chart || otherTools;
  const diagnosis = body.findings.some((f) => f.text.trim()) || Object.values(body.problem ?? {}).some((x) => x?.length);
  const nothing = !c.showPatient && !records && !diagnosis;
  const both = records && diagnosis;

  return (
    <div className="flex flex-col gap-5" data-testid="diagnose-panel">
      <ChapterTop data={data} chapter="diagnose" />
      <PatientBlock body={body} show={c.showPatient} />
      {nothing ? (
        <ChapterEmpty testId="diagnose-empty" icon={<Stethoscope className="size-7" aria-hidden />} title={t('team.page.diagnose.empty')} body={t('team.page.diagnose.emptyBody')} />
      ) : (
        <div data-diagnose-layout={both ? 'two' : 'one'} className={cx('flex flex-col gap-5', both && 'xl:grid xl:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] xl:items-start xl:gap-6')}>
          {records && (
            <div data-records-column className="chart-stacked flex min-w-0 flex-col gap-5">
              <ChartSection body={body} side="findings" team={team} />
              <ToolsRead body={body} sp={c.specialty} lang={lang} {...(data.isLead ? {} : { leadName: data.leadName })} />
            </div>
          )}
          {diagnosis && (
            <div data-diagnosis-column className={cx('flex min-w-0 flex-col gap-5', both && 'xl:sticky xl:top-20 xl:max-h-[calc(100dvh-7rem)] xl:overflow-y-auto xl:overscroll-contain xl:rounded-2xl')}>
              <FindingsRead body={body} photos={photos} />
              <ProblemListRead body={body} sp={c.specialty} photos={photos} findingWords={c.findingWords} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
