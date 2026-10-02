import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { CalendarDays, Share2, X } from 'lucide-react';
import { Button, Card, IconButton, cx } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { getSpecialty } from '@/app/stores';
import { copyText } from '@/features/referral/logic';
import type { MonthSummary } from './monthSummary';
import { monthName, summaryRows, summaryShareText } from './summaryText';

/**
 * "Your practice in <month>": counters worked out on this device. Share sends text only (Web Share where the device has it,
 * otherwise it is copied); no patient data is involved and nothing goes to the server.
 */
export function MonthSummaryCard({ summary, onClose, className }: { summary: MonthSummary; onClose: () => void; className?: string }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const ar = lang === 'ar';
  const specialtyName = (id: string) => (ar ? getSpecialty(id).nameAr : getSpecialty(id).name);
  const rows = summaryRows(summary, t as unknown as TFunction, lang, specialtyName);
  const counters = rows.filter((r) => r.key === 'created' || r.key === 'exported' || r.key === 'photos');
  const extras = rows.filter((r) => !counters.includes(r));

  const share = async () => {
    const text = summaryShareText(summary, t as unknown as TFunction, lang, specialtyName);
    try {
      if (typeof navigator.share === 'function') {
        await navigator.share({ text });
        return;
      }
      toast((await copyText(text)) ? t('summary.copied') : t('summary.shareFailed'));
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') toast(t('summary.shareFailed'), { tone: 'error' });
    }
  };

  return (
    <Card as="section" className={cx('p-4 sm:p-5', className)} aria-labelledby="summary-title">
      <div className="flex items-start gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-text">
          <CalendarDays className="size-5" aria-hidden />
        </span>
        <h2 id="summary-title" className="min-w-0 flex-1 pt-2 text-[16px] font-bold leading-snug text-ink">
          {t('summary.title', { month: monthName(summary.month, lang) })}
        </h2>
        <IconButton label={t('summary.close')} onClick={onClose} className="-mt-1 -me-1 shrink-0">
          <X className="size-[18px]" aria-hidden />
        </IconButton>
      </div>

      <dl className="mt-4 grid grid-cols-3 gap-3">
        {counters.map((r) => (
          <div key={r.key} className="flex flex-col-reverse rounded-xl bg-surface-2 p-3">
            <dt className="mt-1.5 text-[12.5px] font-medium leading-snug text-ink-3">{r.label}</dt>
            <dd className="text-[26px] font-bold leading-none tracking-[-0.02em] text-ink tnum">{r.value}</dd>
          </div>
        ))}
      </dl>
      {extras.length > 0 && (
        <dl className="mt-3 grid gap-x-6 gap-y-2 sm:grid-cols-2">
          {extras.map((r) => (
            <div key={r.key} className="flex items-baseline justify-between gap-3 border-b border-line py-1.5 text-[14px]">
              <dt className="text-ink-3">{r.label}</dt>
              <dd className="min-w-0 text-end font-semibold text-ink">{r.value}</dd>
            </div>
          ))}
        </dl>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 flex-1 text-[12.5px] text-ink-3">{t('summary.privacy')}</p>
        <Button variant="primary" icon={<Share2 className="size-4" aria-hidden />} onClick={() => void share()}>
          {t('summary.share')}
        </Button>
      </div>
    </Card>
  );
}
