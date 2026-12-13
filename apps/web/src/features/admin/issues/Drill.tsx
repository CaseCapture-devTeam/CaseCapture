import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { IssueBreakdownDim, IssuesDrillResponse } from '@casecapture/shared';
import { Button } from '@/ui/primitives';
import { Dialog } from '@/ui/overlays';
import { adminApi } from '../api';
import { formatNumber, formatStamp } from '../format';
import { shortBuild } from '../issuesLogic';
import { useLoader } from '../ui/hooks';
import { ErrorState, LoadingBlock } from '../ui/States';

export interface DrillTarget {
  dim: IssueBreakdownDim;
  value: string;
  label: string;
  days: 7 | 30;
}

/** "Open the matching reports and dentists" for one cell of the overview. */
export function DrillDialog({ target, onClose, onOpenGroup }: { target: DrillTarget | null; onClose: () => void; onOpenGroup: (signature: string) => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const loader = useLoader<IssuesDrillResponse | null>(() => (target ? adminApi.issues.drill(target.dim, target.value, target.days) : Promise.resolve(null)), [target?.dim, target?.value, target?.days]);
  const { data, error, loading } = loader;
  const n = (v: number) => formatNumber(v, lang);
  return (
    <Dialog
      open={target !== null}
      onOpenChange={(o) => !o && onClose()}
      title={t('console.issues.overview.drill.title', { what: target?.label ?? '' })}
      size="lg"
      footer={
        <div className="flex justify-end">
          <Button variant="secondary" className="min-h-11" onClick={onClose}>
            {t('console.issues.drawer.close')}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-5" data-issues="drill">
        {!!error && !data && <ErrorState error={error} onRetry={() => void loader.reload()} />}
        {loading && !data && <LoadingBlock rows={2} />}
        {data && (
          <>
            <section aria-labelledby="drill-dentists">
              <h3 id="drill-dentists" className="m-0 mb-2 text-[14px] font-bold text-ink">
                {t('console.issues.overview.drill.dentists')}
              </h3>
              {data.dentists.length === 0 ? (
                <p className="m-0 text-[14px] text-ink-3">{t('console.issues.overview.drill.noDentists')}</p>
              ) : (
                <ul className="m-0 flex list-none flex-col divide-y divide-line rounded-xl border border-line p-0" data-issues="drill-dentists">
                  {data.dentists.map((d) => (
                    <li key={d.id} className="flex flex-wrap items-baseline justify-between gap-x-4 px-3 py-2 text-[13.5px]">
                      <Link to={`/admin/users/${d.id}`} className="font-semibold text-accent-text hover:underline" dir="auto">
                        {d.name || d.id.slice(0, 8)}
                      </Link>
                      <span className="text-ink-3">
                        {[d.failedRequests > 0 ? t('console.issues.overview.drill.failedRequests', { n: n(d.failedRequests) }) : null, d.reports > 0 ? t('console.issues.overview.drill.reportsCount', { n: n(d.reports) }) : null].filter(Boolean).join(' · ')}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section aria-labelledby="drill-reports">
              <h3 id="drill-reports" className="m-0 mb-2 text-[14px] font-bold text-ink">
                {t('console.issues.overview.drill.reports')}
              </h3>
              {data.reports.length === 0 ? (
                <p className="m-0 text-[14px] text-ink-3">{t('console.issues.overview.drill.none')}</p>
              ) : (
                <ul className="m-0 flex list-none flex-col divide-y divide-line rounded-xl border border-line p-0" data-issues="drill-reports">
                  {data.reports.map((r) => (
                    <li key={r.id} className="px-3 py-2 text-[13px]">
                      <button type="button" onClick={() => onOpenGroup(r.signature)} className="min-h-11 text-start font-semibold text-accent-text hover:underline" dir="ltr">
                        {r.signature}
                      </button>
                      <div className="text-ink-3" dir="auto">
                        {[r.dentist?.name, r.browser, r.os, r.asOrg ?? (r.asn ? `AS${r.asn}` : null), r.colo, shortBuild(r.build), formatStamp(r.createdAt, lang)].filter(Boolean).join(' · ')}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </div>
    </Dialog>
  );
}
