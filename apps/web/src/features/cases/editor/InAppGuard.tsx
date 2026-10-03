import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Copy, TriangleAlert } from 'lucide-react';
import { copyText, type Platform } from '@/features/export/deliver';
import { Button, Card } from '@/ui/primitives';

/**
 * Shown above Generate when the page is open inside another app's browser (Facebook, Instagram, WhatsApp...). Those browsers usually
 * ignore downloads and have no share sheet, so a paid export there would charge a case and deliver nothing. The warning comes BEFORE
 * any charge; "Export anyway" is the dentist's informed choice.
 */
export function InAppGuard({ platform, onProceed }: { platform: Platform; onProceed: () => void }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null);
  if (!platform.inApp) return null;
  const steps = platform.os === 'ios' ? 'ios' : 'android';

  const copy = async () => setCopied((await copyText(window.location.href)) ? 'ok' : 'fail');

  return (
    <Card className="border-warn/30 bg-warn-soft p-4 sm:p-5" data-testid="in-app-guard">
      <div className="flex items-start gap-3">
        <TriangleAlert className="mt-0.5 size-5 shrink-0 text-warn" aria-hidden />
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-bold leading-snug text-ink">{t('exportDelivery.guard.title', { app: t(`exportDelivery.guard.app.${platform.inApp}`) })}</h2>
          <p className="mt-1 text-[13.5px] leading-snug text-ink-2">{t('exportDelivery.guard.body')}</p>
          <ol className="mt-3 flex list-decimal flex-col gap-1 ps-5 text-[13.5px] leading-snug text-ink-2">
            {[1, 2, 3].map((n) => (
              <li key={n}>{t(`exportDelivery.guard.steps.${steps}.${n}`)}</li>
            ))}
          </ol>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button variant="primary" icon={copied === 'ok' ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />} onClick={() => void copy()}>
              {t('exportDelivery.guard.copy')}
            </Button>
            <Button variant="secondary" onClick={onProceed}>
              {t('exportDelivery.guard.anyway')}
            </Button>
          </div>
          <p className="mt-2 min-h-5 text-[12.5px] text-ink-2" role="status">
            {copied === 'ok' ? t('exportDelivery.guard.copied') : copied === 'fail' ? t('exportDelivery.guard.copyFailed') : ''}
          </p>
        </div>
      </div>
    </Card>
  );
}
