import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { ImagePlus, ShieldCheck, Smartphone } from 'lucide-react';
import { Button } from '@/ui/primitives';
import { isIos } from '@/features/install/store';

/**
 * Shown the first time a dentist on a phone or tablet taps Attach: those devices cannot capture the page from the web,
 * so we explain how to take a screenshot with the device buttons and attach it. The hint for the device in hand comes first.
 */
export function AttachGuide({ onAttach, onLater }: { onAttach: () => void; onLater: () => void }) {
  const { t } = useTranslation();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const ios = isIos(navigator.userAgent, navigator.maxTouchPoints);
  const hints = [t('support.guideHintIos'), t('support.guideHintAndroid')];
  if (!ios) hints.reverse();

  useEffect(() => {
    titleRef.current?.focus({ preventScroll: true });
  }, []);

  return (
    <div className="flex min-h-0 flex-1 flex-col" role="group" aria-labelledby="support-guide-title">
      <div className="scroll-thin flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-4 py-4">
        <h3 id="support-guide-title" ref={titleRef} tabIndex={-1} className="text-[16px] font-bold text-ink outline-none">
          {t('support.guideTitle')}
        </h3>
        <ol className="flex flex-col gap-3">
          <li className="flex items-start gap-3">
            <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-accent-soft text-accent-text">
              <Smartphone className="size-5" />
            </span>
            <div className="min-w-0">
              <p className="text-[14.5px] font-semibold text-ink">1. {t('support.guideStep1')}</p>
              {hints.map((h) => (
                <p key={h} className="mt-1 text-[12.5px] leading-snug text-ink-3">
                  {h}
                </p>
              ))}
            </div>
          </li>
          <li className="flex items-start gap-3">
            <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-accent-soft text-accent-text">
              <ImagePlus className="size-5" />
            </span>
            <p className="pt-1.5 text-[14.5px] font-semibold text-ink">2. {t('support.guideStep2')}</p>
          </li>
        </ol>
        <p className="flex items-start gap-1.5 rounded-xl border border-line bg-surface-2 px-3.5 py-3 text-[12.5px] leading-snug text-ink-2">
          <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {t('support.attachReminder')}
        </p>
      </div>
      <div className="border-t border-line bg-surface px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" className="min-h-11 flex-1" onClick={onAttach} icon={<ImagePlus className="size-4" aria-hidden />}>
            {t('support.attach')}
          </Button>
          <Button variant="ghost" className="min-h-11" onClick={onLater}>
            {t('support.guideLater')}
          </Button>
        </div>
      </div>
    </div>
  );
}
