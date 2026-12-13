import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { Check, Medal as MedalIcon } from 'lucide-react';
import { Dialog } from '@/ui/overlays';
import { cx } from '@/ui/primitives';
import { kvGet } from '@/storage/db';
import { MEDAL_DATES_KEY } from './useRewards';
import { medalName } from './rewardText';
import { shortDate } from './BalanceRow';
import type { Medal } from './heroModel';

/**
 * "Your medals": every medal from 1 to 1000 cases with its short name, whether it is reached (with the day when this device saw it reached), and what
 * the next one needs. A reached medal is solid amber with a tick; one not reached has a dashed outline and says how many cases are left, so nothing
 * depends on colour. Reads only the device's own notes (no network).
 */
export function MedalsDialog({ open, onOpenChange, medals }: { open: boolean; onOpenChange: (open: boolean) => void; medals: Medal[] }) {
  const { t, i18n } = useTranslation();
  const dates = useLiveQuery(() => kvGet<Record<string, number>>(MEDAL_DATES_KEY, {}), [], undefined);
  const next = medals.find((m) => !m.reached);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('rewards.medals.dialogTitle')} description={t('rewards.medals.dialogHint')} size="sm">
      <div data-testid="medals-dialog" className="flex flex-col gap-3 pt-1">
        <p data-testid="medals-next" className="rounded-xl bg-surface-2 px-3.5 py-2.5 text-[14px] font-medium text-ink">
          {next ? `${t('rewards.medals.next', { name: medalName(t, next.n) })}: ${t('rewards.medals.toGo', { count: next.remaining })}` : t('rewards.medals.allReached')}
        </p>
        <ul className="flex flex-col gap-2" aria-label={t('rewards.medals.title')}>
          {medals.map((m) => {
            const day = m.reached ? dates?.[String(m.n)] : undefined;
            return (
              <li key={m.n} data-medal={m.n} data-reached={m.reached ? '' : undefined} className="flex items-center gap-3 rounded-xl border border-line bg-surface px-3 py-2.5">
                <span
                  aria-hidden
                  className={cx('grid size-10 shrink-0 place-items-center rounded-full text-[13px] font-bold tnum', m.reached ? 'bg-reward text-on-reward' : 'border border-dashed border-ink-3 text-ink-2')}
                >
                  {m.n}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1.5 text-[14.5px] font-bold leading-tight text-ink">
                    <MedalIcon className="size-4 shrink-0 text-ink-3" aria-hidden />
                    {medalName(t, m.n)}
                  </p>
                  <p className="mt-0.5 text-[13px] leading-snug text-ink-3">{t('rewards.medals.cases', { count: m.n })}</p>
                </div>
                <p className={cx('flex shrink-0 items-center gap-1 text-[13px] font-semibold', m.reached ? 'text-ok' : 'text-ink-3')}>
                  {m.reached ? (
                    <>
                      <Check className="size-4" aria-hidden />
                      {day ? t('rewards.medals.reachedOn', { date: shortDate(new Date(day).toISOString(), i18n.language) }) : t('rewards.medals.reached')}
                    </>
                  ) : (
                    t('rewards.medals.toGo', { count: m.remaining })
                  )}
                </p>
              </li>
            );
          })}
        </ul>
      </div>
    </Dialog>
  );
}
