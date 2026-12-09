import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, Check, Minus } from 'lucide-react';
import type { PlanDto } from '@casecapture/shared';
import { cx } from '@/ui/primitives';

const FORMAT_KEY = { pptx: 'plans.fmtPptx', pdf: 'plans.fmtPdf', html: 'plans.fmtHtml' } as const;

function FeatureRow({ on, children }: { on: boolean; children: React.ReactNode }) {
  const { t } = useTranslation();
  return (
    <li className={cx('flex items-start gap-2.5 text-[14px] leading-snug', on ? 'text-ink' : 'text-ink-3')}>
      <span className={cx('mt-px grid size-5 shrink-0 place-items-center rounded-full', on ? 'bg-ok-soft text-ok' : 'bg-surface-2 text-ink-3')}>
        {on ? <Check className="size-3.5" strokeWidth={3} aria-hidden /> : <Minus className="size-3.5" aria-hidden />}
      </span>
      <span>
        {children}
        {!on && <span className="sr-only"> — {t('plans.notIncluded')}</span>}
      </span>
    </li>
  );
}

/**
 * What a plan includes (formats, watermark, branding, Drive backup, templates, devices, priority support), as a fold inside the plan card:
 * the rows are the ones the owner sets in Console -> Plans, so a plan that differs from another shows it here.
 */
export function PlanFeatures({ plan }: { plan: PlanDto }) {
  const { t } = useTranslation();
  const listId = useId();
  const f = plan.features;
  return (
    <details className="group mt-5 border-t border-line pt-1" data-testid="plan-features">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-lg text-[14px] font-semibold text-ink-2 hover:text-ink [&::-webkit-details-marker]:hidden" aria-controls={listId}>
        {t('tracks.plan.included')}
        <ChevronDown className="size-4 shrink-0 transition-transform duration-150 group-open:rotate-180" aria-hidden />
      </summary>
      <ul id={listId} className="mt-2 flex flex-col gap-2.5 pb-1">
        {(['pptx', 'pdf', 'html'] as const).map((fmt) => (
          <FeatureRow key={fmt} on={f.formats.includes(fmt)}>
            {t(FORMAT_KEY[fmt])}
          </FeatureRow>
        ))}
        <FeatureRow on={!f.watermark}>{t('plans.noWatermark')}</FeatureRow>
        <FeatureRow on={f.branding}>{t('plans.branding')}</FeatureRow>
        <FeatureRow on={f.driveBackup}>{t('plans.driveBackup')}</FeatureRow>
        <FeatureRow on={f.templates}>{t('plans.templates')}</FeatureRow>
        <FeatureRow on>{t('plans.devices', { count: f.maxDevices })}</FeatureRow>
        <FeatureRow on={f.prioritySupport}>{t('plans.prioritySupport')}</FeatureRow>
      </ul>
    </details>
  );
}
