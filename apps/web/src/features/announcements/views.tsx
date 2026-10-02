import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Gift, Megaphone, X } from 'lucide-react';
import type { AnnouncementDto } from '@casecapture/shared';
import { Button, IconButton, cx } from '@/ui/primitives';
import { ctaOf, pickText, type Cta } from './logic';

/**
 * What a dentist sees. Shared by the real app (Host.tsx) and by the owner's live preview in the console, so the preview is the
 * very same markup. `lang` decides the words and the direction; the app passes its own language, the console passes the language
 * being previewed.
 */

export function useCtaLabel(lang: string) {
  const { t } = useTranslation();
  return (cta: Cta) => cta.label ?? t(`announce.cta.${cta.kind}`, { lng: lang });
}

export const giftText = (t: ReturnType<typeof useTranslation>['t'], credits: number, lang: string) => t('announce.gift', { count: credits, lng: lang });

/** The strip across the top of a page: one message, with its button and (when allowed) a close button. */
export function AnnouncementBanner({
  a,
  lang,
  canInvite,
  onCta,
  onDismiss,
  className,
}: {
  a: AnnouncementDto;
  lang: string;
  canInvite: boolean;
  onCta?: (cta: Cta) => void;
  onDismiss?: () => void;
  className?: string;
}) {
  const { t } = useTranslation();
  const label = useCtaLabel(lang);
  const cta = ctaOf(a, lang, { canInvite });
  const gift = a.gift;
  const Icon = gift ? Gift : Megaphone;
  return (
    <section
      aria-label={t('announce.region', { lng: lang })}
      lang={lang}
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
      data-announcement-banner={a.id}
      className={cx(
        'flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-3 text-[14px] leading-snug',
        gift ? 'border-reward/40 bg-reward-soft text-ink' : 'border-line bg-accent-soft text-ink',
        className,
      )}
    >
      <Icon className={cx('size-5 shrink-0', gift ? 'text-reward-text' : 'text-accent-text')} aria-hidden />
      <div className="min-w-0 flex-1 basis-56">
        <p className="font-semibold">{pickText(a.title, lang)}</p>
        <p className="mt-0.5 whitespace-pre-line text-ink-2">{pickText(a.body, lang)}</p>
        {gift && <p className="mt-0.5 font-semibold text-reward-text">{giftText(t, gift.credits, lang)}</p>}
      </div>
      {cta && (
        <Button variant="primary" size="md" className="min-h-11" onClick={() => onCta?.(cta)}>
          {label(cta)}
        </Button>
      )}
      {a.dismissible && (
        <IconButton label={t('announce.dismiss', { lng: lang })} size="sm" className="min-h-11 min-w-11" onClick={onDismiss}>
          <X className="size-[18px]" aria-hidden />
        </IconButton>
      )}
    </section>
  );
}

/** The words inside a pop-up (under the title): the message, and the gift line when there is a gift. */
export function PopupBody({ a, lang }: { a: AnnouncementDto; lang: string }) {
  const { t } = useTranslation();
  return (
    <div lang={lang} dir={lang === 'ar' ? 'rtl' : 'ltr'} className="flex flex-col gap-3 pt-1">
      <p className="whitespace-pre-line text-[14.5px] leading-relaxed text-ink-2">{pickText(a.body, lang)}</p>
      {a.gift && (
        <p className="flex items-center gap-2 rounded-xl bg-reward-soft px-3 py-2.5 text-[14px] font-semibold text-reward-text">
          <Gift className="size-5 shrink-0" aria-hidden />
          {giftText(t, a.gift.credits, lang)}
        </p>
      )}
    </div>
  );
}

/** The buttons under a pop-up: "Got it" and the message's own button. */
export function PopupButtons({ a, lang, canInvite, onCta, onClose }: { a: AnnouncementDto; lang: string; canInvite: boolean; onCta?: (cta: Cta) => void; onClose?: () => void }) {
  const { t } = useTranslation();
  const label = useCtaLabel(lang);
  const cta = ctaOf(a, lang, { canInvite });
  return (
    <>
      <Button variant="ghost" className="min-h-11" onClick={onClose}>
        {t('announce.gotIt', { lng: lang })}
      </Button>
      {cta && (
        <Button variant="primary" className="min-h-11" onClick={() => onCta?.(cta)}>
          {label(cta)}
        </Button>
      )}
    </>
  );
}

/**
 * The pop-up as a static card, for the console's preview: the same title, body and buttons as the real pop-up, in the same
 * frame (the real one is the shared `Dialog`, which cannot be drawn inside a page).
 */
export function AnnouncementPopupPreview({ a, lang, canInvite, className }: { a: AnnouncementDto; lang: string; canInvite: boolean; className?: string }) {
  const { t } = useTranslation();
  return (
    <div
      role="group"
      aria-label={a.display === 'popup' ? t('announce.region', { lng: lang }) : undefined}
      lang={lang}
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
      className={cx('flex w-full max-w-md flex-col rounded-2xl bg-surface shadow-lg', className)}
    >
      <div className="flex items-start gap-3 px-5 pb-2 pt-4">
        <div className="min-w-0 flex-1">
          <p className="text-[18px] font-bold tracking-[-0.01em] text-ink">{pickText(a.title, lang)}</p>
        </div>
        <span aria-hidden className="grid size-8 place-items-center rounded-lg text-ink-3">
          <X className="size-[18px]" />
        </span>
      </div>
      <div className="px-5 pb-5">
        <PopupBody a={a} lang={lang} />
      </div>
      <div className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-3.5">
        <PopupButtons a={a} lang={lang} canInvite={canInvite} />
      </div>
    </div>
  );
}

/** Wraps something in the page chrome a preview needs (not used by the app). */
export function PreviewFrame({ children }: { children: ReactNode }) {
  return <div className="overflow-hidden rounded-xl border border-line bg-bg">{children}</div>;
}
