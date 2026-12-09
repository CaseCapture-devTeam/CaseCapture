import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Bell, Check, TriangleAlert } from 'lucide-react';
import { NOTICE_BODY_MAX, NOTICE_TITLE_MAX, noticeChecks, type NoticeContext, type ProposalNotice } from '@casecapture/shared';
import { Input, Segmented, Switch, Textarea, cx } from '@/ui/primitives';
import { formatNumber } from '../../format';

/** The ids of the facts a notice is checked against (each has a sentence under `console.finance.smart.fact.*` and a warning under `...factWarn.*`). */
export const NOTICE_FACT_IDS = ['wallet_is_money', 'paid_stays_paid', 'plans_not_affected', 'price_named', 'no_auto_charge', 'paid_plan_keeps_price', 'cases_apply_now', 'trial_live', 'start_named'] as const;

/**
 * What dentists will read, and the owner's say over it: a switch (shown or not), the words in English and in Arabic (one at a time), and a short checklist of how charging really
 * works beside them. The checklist says which of those facts the words seem to contradict; it never blocks the owner (it is his notice), it only warns.
 */
export function NoticePanel({
  context,
  notice,
  onChange,
  on,
  onToggle,
  canShow,
  from,
  disabled,
}: {
  context: NoticeContext;
  notice: ProposalNotice;
  onChange: (n: ProposalNotice) => void;
  on: boolean;
  onToggle: (v: boolean) => void;
  /** False when the change starts at once: there is nothing to announce in advance. */
  canShow: boolean;
  /** The day the notice starts to show (today), already written. */
  from: string;
  disabled?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [editing, setEditing] = useState<'en' | 'ar'>(lang === 'ar' ? 'ar' : 'en');
  const id = useId();
  const checks = noticeChecks(context, notice);
  const warnings = checks.filter((c) => c.warn).length;
  const titleKey = editing === 'en' ? 'titleEn' : 'titleAr';
  const bodyKey = editing === 'en' ? 'bodyEn' : 'bodyAr';
  const off = !on || !canShow || disabled;

  return (
    <div data-finance="notice">
      <p className="text-[13.5px] font-semibold text-ink">{t('console.finance.smart.notice.title')}</p>
      <div className="mt-1 flex min-h-11 items-center">
        <Switch checked={on && canShow} onChange={onToggle} disabled={!canShow || disabled} label={t('console.finance.smart.notice.show')} />
      </div>
      {!canShow && <p className="mt-0.5 text-[12.5px] text-ink-3">{t('console.finance.smart.notice.startsNow')}</p>}
      <div className={cx('mt-2 flex flex-col gap-2', off && 'opacity-60')}>
        <div role="group" aria-label={t('console.finance.smart.notice.language')}>
          <Segmented size="sm" value={editing} onChange={setEditing} options={[{ value: 'en', label: 'English' }, { value: 'ar', label: 'العربية' }]} />
        </div>
        <Input
          id={`${id}-title`}
          aria-label={t('console.finance.smart.notice.headline')}
          dir={editing === 'ar' ? 'rtl' : 'ltr'}
          value={notice[titleKey]}
          maxLength={NOTICE_TITLE_MAX}
          disabled={off}
          onChange={(e) => onChange({ ...notice, [titleKey]: e.target.value })}
        />
        <Textarea
          id={`${id}-body`}
          aria-label={t('console.finance.smart.notice.words')}
          rows={5}
          dir={editing === 'ar' ? 'rtl' : 'ltr'}
          value={notice[bodyKey]}
          maxLength={NOTICE_BODY_MAX}
          disabled={off}
          onChange={(e) => onChange({ ...notice, [bodyKey]: e.target.value })}
          className="text-[14px]"
        />
        <div className="flex items-center justify-between gap-3 text-[12.5px] text-ink-3">
          <span className="inline-flex items-center gap-1.5">
            <Bell className="size-3.5 shrink-0" aria-hidden />
            {t('console.finance.smart.notice.shownFrom', { from })}
          </span>
          <span className="shrink-0 whitespace-nowrap tnum">{t('console.finance.smart.notice.count', { n: formatNumber(notice[bodyKey].length, lang), max: formatNumber(NOTICE_BODY_MAX, lang) })}</span>
        </div>
      </div>

      {on && canShow && (
        <div className="mt-3 rounded-xl bg-surface-2 px-3.5 py-3" data-finance="notice-facts">
          <p className="m-0 text-[13px] font-semibold text-ink">{t('console.finance.smart.notice.checkTitle')}</p>
          <p className="m-0 mt-0.5 text-[12.5px] text-ink-3" role="status">
            {warnings === 0 ? t('console.finance.smart.notice.checkOk') : t('console.finance.smart.notice.checkWarn', { count: warnings, n: formatNumber(warnings, lang) })}
          </p>
          <ul className="m-0 mt-2 flex list-none flex-col gap-1.5 p-0">
            {checks.map((c) => (
              <li key={c.id} data-fact={c.id} data-warn={c.warn} className={cx('flex items-start gap-2 text-[13px] leading-snug', c.warn ? 'font-semibold text-warn' : 'text-ink-2')}>
                {c.warn ? <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> : <Check className="mt-0.5 size-4 shrink-0 text-ok" aria-hidden />}
                <span>{c.warn ? t(`console.finance.smart.factWarn.${c.id}`) : t(`console.finance.smart.fact.${c.id}`)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
