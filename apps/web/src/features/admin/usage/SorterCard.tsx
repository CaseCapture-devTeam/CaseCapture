import { useTranslation } from 'react-i18next';
import { ScanSearch } from 'lucide-react';
import { BRAIN_GATE, BRAIN_KINDS, type SorterOverview } from '@casecapture/shared';
import { Card, cx } from '@/ui/primitives';
import { formatDay, formatNumber } from '../format';
import { ErrorState, LoadingBlock } from '../ui/States';
import { useLoader } from '../ui/hooks';
import { adminApi } from '../api';

/** The accuracy on held-out examples as a share, or null when there is nothing to say yet. */
function sorterAccuracy(a: SorterOverview['accuracy']): { answered: number; correct: number; heldOut: number } | null {
  return a && a.answered > 0 ? { answered: Math.round((a.answered / Math.max(1, a.heldOut)) * 100), correct: Math.round((a.correct / a.answered) * 100), heldOut: a.heldOut } : null;
}

/**
 * "Photo sorter" (Console, Usage tab, owner only): how much the shared sorter has learned from the dentists' sorting and how well it does. Numbers only: examples collected (by kind), dentists
 * who help, what came in this week, the model's version, and its accuracy on examples it was NOT built from.
 */
export function SorterCard() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const { data, error, loading, reload } = useLoader(() => adminApi.usage.sorter(), []);
  const n = (v: number) => formatNumber(v, lang);
  let body;
  if (!data && error) body = <ErrorState error={error} onRetry={() => void reload()} />;
  else if (!data || loading) body = <LoadingBlock rows={2} />;
  else {
    const acc = sorterAccuracy(data.accuracy);
    const kinds = Object.entries(data.examples).sort((a, b) => b[1] - a[1]);
    body = (
      <>
        <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4" data-sorter-card>
          <Stat label={t('console.usage.sorter.examples')} value={n(data.total)} />
          <Stat label={t('console.usage.sorter.dentists')} value={n(data.dentists)} />
          <Stat label={t('console.usage.sorter.week')} value={t('console.usage.sorter.weekValue', { total: n(data.last7Days.total), corrected: n(data.last7Days.corrected) })} />
          <Stat label={t('console.usage.sorter.model')} value={data.model.version > 0 ? t('console.usage.sorter.modelValue', { version: n(data.model.version), date: formatDay(new Date(data.model.builtAt).toISOString(), lang) }) : t('console.usage.sorter.noModel')} />
        </dl>
        <p className={cx('m-0 mt-3 text-[13.5px]', acc ? 'text-ink-2' : 'text-ink-3')} data-sorter-accuracy>
          {acc ? t('console.usage.sorter.accuracy', { correct: n(acc.correct), answered: n(acc.answered), held: n(acc.heldOut) }) : t('console.usage.sorter.noAccuracy')}
        </p>
        {kinds.length > 0 && (
          <p className="m-0 mt-1 text-[12.5px] text-ink-3" data-sorter-kinds>
            {kinds.map(([k, c]) => `${t(`console.usage.sorter.kind.${k}`, { defaultValue: k })} ${n(c)}`).join(' · ')}
          </p>
        )}
        <BrainKinds report={data.brain} n={n} />
      </>
    );
  }
  return (
    <Card as="section" className="p-4 sm:p-5" aria-labelledby="sorter-card-title">
      <h2 id="sorter-card-title" className="m-0 mb-3 flex items-center gap-2 text-[16px] font-bold text-ink">
        <ScanSearch className="size-4.5 text-accent-text" aria-hidden />
        {t('console.usage.sorter.title')}
      </h2>
      {body}
    </Card>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[12px] font-semibold text-ink-3">{label}</dt>
      <dd className="m-0 text-[15px] font-bold text-ink tnum">{value}</dd>
    </div>
  );
}

/** One row per kind of photo: does the shared brain sort it by itself yet, and if not, what it still waits for (in plain words). */
function BrainKinds({ report, n }: { report: SorterOverview['brain']; n: (v: number) => string }) {
  const { t } = useTranslation();
  const rows = BRAIN_KINDS.map((k) => [k, report?.kinds[k]] as const).filter(([, r]) => !!r);
  const pct = (v: number | null) => n(Math.round((v ?? 0) * 100));
  return (
    <section className="mt-4 border-t border-line pt-3" aria-labelledby="sorter-brain-title" data-sorter-brain>
      <h3 id="sorter-brain-title" className="m-0 mb-2 text-[13.5px] font-bold text-ink">
        {t('console.usage.sorter.brain.title')}
      </h3>
      {rows.length === 0 ? (
        <p className="m-0 text-[13px] text-ink-3">{t('console.usage.sorter.brain.none')}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {rows.map(([k, r]) => (
            <li key={k} className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5" data-sorter-brain-kind={k} data-on={r!.on ? 'yes' : 'no'}>
              <span className="text-[13.5px] font-semibold text-ink">{t(`console.usage.sorter.kind.${k}`)}</span>
              <span className={cx('rounded-full px-2 py-0.5 text-[11.5px] font-semibold', r!.on ? 'bg-ok-soft text-ok' : 'bg-surface-2 text-ink-3')}>
                {r!.on ? t('console.usage.sorter.brain.on') : t('console.usage.sorter.brain.learning')}
              </span>
              <span className="basis-full text-[12.5px] text-ink-3">
                {r!.on
                  ? t('console.usage.sorter.brain.onValue', { p: pct(r!.precision), n: n(r!.dentists) })
                  : r!.waiting === 'dentists'
                    ? t('console.usage.sorter.brain.why.dentists', { n: n(r!.dentists), need: n(BRAIN_GATE.minDentists) })
                    : r!.waiting === 'examples'
                      ? t('console.usage.sorter.brain.why.examples', { n: n(r!.examples), need: n(BRAIN_GATE.minExamples) })
                      : r!.waiting === 'accuracy'
                        ? t('console.usage.sorter.brain.why.accuracy', { p: pct(r!.precision), need: n(Math.round(BRAIN_GATE.precision * 100)) })
                        : t('console.usage.sorter.brain.why.test')}
              </span>
            </li>
          ))}
        </ul>
      )}
      {!!report?.doubtful && <p className="m-0 mt-2 text-[12.5px] text-ink-3">{t('console.usage.sorter.brain.doubtful', { count: report.doubtful, n: n(report.doubtful) })}</p>}
    </section>
  );
}
