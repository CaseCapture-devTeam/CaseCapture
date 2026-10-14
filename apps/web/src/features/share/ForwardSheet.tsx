import { useEffect, useRef, useState } from 'react';
import { MotionConfig } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { Check, Copy, MessageCircle, Share2 } from 'lucide-react';
import { Button, cx } from '@/ui/primitives';
import { Dialog } from '@/ui/overlays';
import { copyText } from '@/features/export/deliver';
import { canWebShare, whatsappShareUrl } from '@/features/referral/logic';
import { shortLink } from './forward';

/** How long "Link copied" stays on the button before it says "Copy link" again. */
export const COPIED_MS = 2200;

const rowBtn = 'w-full !h-12 !rounded-xl !text-[15px]';

/**
 * The sheet of the "Forward" button on the public share page: a bottom sheet on a phone, a dialog on a computer (the app's own Dialog). It shows the line the
 * colleague will read and offers WhatsApp, Copy and (where the phone or browser can) the system share sheet. `url` is the whole link with its key after `#`; it is
 * built and used on this device only. `onForwarded` is told when one of the three was really used (the page counts that as one anonymous button name, never the link).
 */
export function ForwardSheet({
  open,
  onOpenChange,
  url,
  doctor,
  lang,
  onForwarded,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  url: string;
  /** The doctor's name as the case page prints it (with its title), or '' when the page names none. */
  doctor: string;
  /** The language the viewer uses: the language of the line that is sent. */
  lang: 'en' | 'ar';
  onForwarded: () => void;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const manual = useRef<HTMLInputElement>(null);
  const line = doctor ? t('share.forward.messageDoctor', { doctor, lng: lang }) : t('share.forward.message', { lng: lang });
  const text = `${line}\n${url}`;

  // A fresh start every time the sheet opens; the "Link copied" note goes away by itself.
  useEffect(() => {
    if (open) return;
    setCopied(false);
    setCopyFailed(false);
  }, [open]);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), COPIED_MS);
    return () => window.clearTimeout(timer);
  }, [copied]);
  // When the browser refuses to copy, the whole link is shown selected, so one long press copies it by hand.
  useEffect(() => {
    if (copyFailed) manual.current?.select();
  }, [copyFailed]);

  const copy = async () => {
    if (await copyText(url)) {
      setCopyFailed(false);
      setCopied(true);
      onForwarded();
    } else {
      setCopied(false);
      setCopyFailed(true);
    }
  };
  const nativeShare = async () => {
    try {
      await navigator.share({ title: t('share.forward.shareTitle', { lng: lang }), text: line, url });
      onForwarded();
    } catch {
      /* the share sheet was closed without sending */
    }
  };

  return (
    <MotionConfig reducedMotion="never">
      <Dialog open={open} onOpenChange={onOpenChange} size="sm" title={t('share.forward.title')} description={t('share.forward.intro')}>
        <div data-forward-sheet className="flex flex-col gap-3 pt-1">
          <div>
            <p className="m-0 text-[13px] font-semibold text-ink-3">{t('share.forward.messageLabel')}</p>
            <div className="mt-1.5 rounded-xl border border-ok/25 bg-ok-soft px-3.5 py-3 text-[14.5px] leading-relaxed text-ink" data-forward-message dir={lang === 'ar' ? 'rtl' : 'ltr'}>
              <p className="m-0">{line}</p>
              <p className="m-0 mt-0.5 break-all font-semibold text-ok" dir="ltr" data-forward-link>
                {shortLink(url)}
              </p>
            </div>
          </div>

          <a
            href={whatsappShareUrl(text)}
            target="_blank"
            rel="noopener noreferrer"
            data-forward-whatsapp
            onClick={onForwarded}
            className="inline-flex h-12 w-full select-none items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-accent px-5 text-[15px] font-semibold text-on-accent shadow-sm outline-none transition-[background-color] duration-150 ease-out hover:bg-accent-hover focus-visible:ring-[3px] focus-visible:ring-accent/50 motion-reduce:transition-none"
          >
            <MessageCircle className="size-5" aria-hidden />
            {t('share.forward.whatsapp')}
          </a>
          <Button variant="secondary" className={cx(rowBtn, copied && 'border-ok/50 text-ok')} icon={copied ? <Check className="size-5" aria-hidden /> : <Copy className="size-5" aria-hidden />} onClick={() => void copy()} data-forward-copy>
            {copied ? t('share.forward.copied') : t('share.forward.copy')}
          </Button>
          {canWebShare() && (
            <Button variant="ghost" className={rowBtn} icon={<Share2 className="size-5" aria-hidden />} onClick={() => void nativeShare()} data-forward-native>
              {t('share.forward.other')}
            </Button>
          )}
          {/* said aloud once, without moving anything: the note and the words sit in the same place the whole time */}
          <p role="status" aria-live="polite" className="sr-only">
            {copied ? t('share.forward.copied') : ''}
          </p>
          {copyFailed && (
            <div role="alert" data-forward-manual>
              <p className="m-0 text-[13px] leading-snug text-danger">{t('share.forward.copyFailed')}</p>
              <input
                ref={manual}
                readOnly
                dir="ltr"
                value={url}
                aria-label={t('share.forward.copy')}
                onFocus={(e) => e.currentTarget.select()}
                className="mt-2 h-11 w-full rounded-[10px] border border-line bg-surface-2 px-3 text-start text-[13px] text-ink-2 outline-none focus:border-accent focus:ring-[3px] focus:ring-accent/20"
              />
            </div>
          )}
          <p className="m-0 text-[12.5px] leading-snug text-ink-3" data-forward-lifetime>
            {t('share.forward.lifetime')}
          </p>
        </div>
      </Dialog>
    </MotionConfig>
  );
}
