import { useTranslation } from 'react-i18next';
import { Skeleton } from '../../ui/States';
import { adminApi } from '../../api';
import { formatNumber, formatPercent, usdText } from '../../format';
import { useLoader } from '../../ui/hooks';

/** One number with its name. */
function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl bg-surface-2 px-3.5 py-3">
      <div className="text-[12.5px] font-semibold text-ink-3">{label}</div>
      <div className="mt-0.5 text-[18px] font-bold leading-tight text-ink tnum">{value}</div>
      {sub && <div className="mt-0.5 text-[12px] text-ink-3 tnum">{sub}</div>}
    </div>
  );
}

/**
 * "How the reader is doing" under the switches: screenshots read in the last 7 days, how many worked, the typical and slow times, today's AI spend against the
 * daily budget and why some did not work. Numbers from the server's own account (`receipt_reads`); nothing from any picture. Loading, empty and error states.
 */
export function ReaderHealth({ refreshKey }: { refreshKey: string }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const health = useLoader(() => adminApi.settings.paymentsAuto.health(7), [refreshKey]);
  const h = health.data;
  const seconds = (ms: number | null) => (ms === null ? '—' : t('console.payAuto.healthSeconds', { value: formatNumber(Math.round(ms / 100) / 10, lang) }));

  return (
    <section aria-label={t('console.payAuto.healthTitle')} data-reader-health className="mt-5 border-t border-line pt-4">
      <h3 className="text-[14.5px] font-bold text-ink">{t('console.payAuto.healthTitle')}</h3>
      <p className="mt-0.5 text-[13px] text-ink-3">{t('console.payAuto.healthSubtitle')}</p>

      {health.error && !h ? (
        <p role="alert" className="mt-3 text-[13.5px] text-danger">
          {t('console.payAuto.healthLoadFailed')}{' '}
          <button type="button" className="font-bold underline" onClick={() => void health.reload()}>
            {t('common.retry')}
          </button>
        </p>
      ) : !h ? (
        <div className="mt-3 grid gap-2 sm:grid-cols-2" aria-busy>
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
        </div>
      ) : (
        <div className="mt-3 flex flex-col gap-3">
          {!h.available && h.reader !== 'off' && <p className="text-[13px] text-warn">{t('console.payAuto.healthNotReady')}</p>}
          {h.reads === 0 ? (
            <p className="text-[13.5px] text-ink-3">{t('console.payAuto.healthEmpty')}</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <Stat label={t('console.payAuto.healthReads')} value={formatNumber(h.reads, lang)} />
              <Stat label={t('console.payAuto.healthRate')} value={h.okRate === null ? '—' : formatPercent(h.okRate * 100, lang)} />
              <Stat label={t('console.payAuto.healthTypical')} value={seconds(h.medianMs)} sub={`${t('console.payAuto.healthSlow')}: ${seconds(h.p90Ms)}`} />
              <Stat label={t('console.payAuto.healthSpend')} value={usdText(h.spendTodayMicroUsd, lang)} sub={t('console.payAuto.healthSpendOf', { cap: usdText(h.capMicroUsd, lang) })} />
            </div>
          )}
          {h.reads === 0 && (
            <div className="grid gap-2 sm:grid-cols-2">
              <Stat label={t('console.payAuto.healthSpend')} value={usdText(h.spendTodayMicroUsd, lang)} sub={t('console.payAuto.healthSpendOf', { cap: usdText(h.capMicroUsd, lang) })} />
            </div>
          )}
          {h.failures.length > 0 && (
            <div>
              <div className="text-[13px] font-semibold text-ink-2">{t('console.payAuto.healthFailures')}</div>
              <ul className="mt-1 flex flex-col gap-0.5 text-[13.5px] text-ink-2">
                {h.failures.map((f) => (
                  <li key={f.reason} className="flex justify-between gap-3">
                    <span>{t(`console.payAuto.reason.${f.reason}`, { defaultValue: t('console.payAuto.reason.unknown') })}</span>
                    <span className="font-semibold tnum">{formatNumber(f.count, lang)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
