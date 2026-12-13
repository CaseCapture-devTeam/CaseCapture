import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Stethoscope } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { CHART_TOOLS, ChartFold, PatientBlock, ToolsRead, showsChart } from '../view/clinical';
import { ChapterEmpty, ChapterTop } from './Chain';
import type { PageData } from './ctx';
import { useChartsCtx } from './chartsCtx';
import { DiagnosisRead } from './DiagnosisRead';
import { findingPhotoLookup } from './findingLookup';

/**
 * Diagnose, the first chapter: what was found. The patient's details (when the lead shares them), then THE DIAGNOSIS FIRST, as the case editor's own list (see `DiagnosisRead`), and the records
 * as folds: "Tooth chart" (the findings chart, which a colleague the lead allowed edits; open on a PC) and "Clinical records" (the other tools, closed with "N outside the norm"). On the `xl`
 * width the diagnosis sits on the left and the folds on the right; below it everything is one column in that order. Only what the lead filled in is drawn; a case with nothing yet says so.
 */
export function DiagnosePanel({ data }: { data: PageData }) {
  const { t } = useTranslation();
  const { c, lang } = data;
  const team = useChartsCtx(data);
  const body = c.body;
  // The pictures linked to the findings (read-only for every role: only the lead links pictures, on his own device).
  const lookup = useMemo(() => findingPhotoLookup(c.pointPhotos, c.photos), [c.pointPhotos, c.photos]);

  const chart = showsChart(body, 'findings', team);
  const otherTools = Object.keys(body.widgets ?? {}).some((id) => !CHART_TOOLS.has(id));
  const records = chart || otherTools;
  const diagnosis = data.cycle.chain.found > 0 || body.findings.some((f) => f.text.trim()) || Object.values(body.problem ?? {}).some((x) => x?.length);
  const nothing = !c.showPatient && !records && !diagnosis;
  const both = records && diagnosis;

  return (
    <div className="flex flex-col gap-5" data-testid="diagnose-panel">
      <ChapterTop data={data} chapter="diagnose" />
      <PatientBlock body={body} show={c.showPatient} />
      {nothing ? (
        <ChapterEmpty testId="diagnose-empty" icon={<Stethoscope className="size-7" aria-hidden />} title={t('team.page.diagnose.empty')} body={t('team.page.diagnose.emptyBody')} />
      ) : (
        <div data-diagnose-layout={both ? 'two' : 'one'} className={cx('flex flex-col gap-5', both && 'xl:grid xl:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] xl:items-start xl:gap-6')}>
          {diagnosis && (
            <div data-diagnosis-column className="flex min-w-0 flex-col gap-5">
              <DiagnosisRead data={data} lookup={lookup} />
            </div>
          )}
          {records && (
            <div data-records-column className="chart-stacked flex min-w-0 flex-col gap-5">
              <ChartFold body={body} side="findings" team={team} />
              <ToolsRead body={body} sp={c.specialty} lang={lang} {...(data.isLead ? {} : { leadName: data.leadName })} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
