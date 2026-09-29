import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Clock, Copy, FileText, ImageOff, Loader2, Ban, CircleCheck, CircleX } from 'lucide-react';
import type { PaymentRequestDto, PaymentStatus } from '@casecapture/shared';
import { Badge, cx } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { useLightbox } from '@/ui/Lightbox';
import { getReceipt } from './receipts';

/** Small building blocks shared by the checkout, the request history and the owner's review page. */

/** Copy text to the clipboard (with a fallback for browsers that block the modern way). */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

export function CopyButton({ value, label, className }: { value: string; label: string; className?: string }) {
  const { t } = useTranslation();
  const [done, setDone] = useState(false);
  const timer = useRef<number>(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <button
      type="button"
      aria-label={`${t('common.copy')}: ${label}`}
      onClick={async () => {
        if (await copyText(value)) {
          setDone(true);
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => setDone(false), 1600);
        } else {
          toast(t('checkout.copyFailed'), { tone: 'error' });
        }
      }}
      className={cx(
        'inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-[10px] border border-line bg-surface px-3.5 text-[13.5px] font-semibold text-ink-2',
        'transition-[background-color,border-color,color] duration-150 hover:border-line-strong hover:bg-surface-2 hover:text-ink',
        done && '!border-ok/40 !bg-ok-soft !text-ok',
        className,
      )}
    >
      {done ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
      <span aria-live="polite">{done ? t('common.copied') : t('common.copy')}</span>
    </button>
  );
}

/** A scannable QR for the InstaPay address or link. Generated on this device (the library loads only when needed). */
export function PayQr({ value, size = 168 }: { value: string; size?: number }) {
  const { t } = useTranslation();
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    setSrc(null);
    setFailed(false);
    void import('qrcode')
      .then((m) => m.toDataURL(value, { margin: 1, width: size * 2, errorCorrectionLevel: 'M', color: { dark: '#0b1220', light: '#ffffff' } }))
      .then((u) => alive && setSrc(u))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [value, size]);
  if (failed) return null;
  return (
    <div className="grid place-items-center rounded-2xl bg-white p-2 ring-1 ring-line" style={{ width: size + 16, height: size + 16 }}>
      {src ? <img src={src} alt={t('checkout.qrAlt')} width={size} height={size} /> : <Loader2 className="size-5 animate-spin text-ink-3 motion-reduce:animate-none" aria-label={t('common.loading')} />}
    </div>
  );
}

const STATUS_TONE: Record<PaymentStatus, 'warn' | 'ok' | 'danger' | 'neutral'> = { pending: 'warn', approved: 'ok', rejected: 'danger', cancelled: 'neutral' };
const STATUS_ICON = { pending: Clock, approved: CircleCheck, rejected: CircleX, cancelled: Ban } as const;

export function StatusBadge({ status }: { status: PaymentStatus }) {
  const { t } = useTranslation();
  const Icon = STATUS_ICON[status];
  return (
    <Badge tone={STATUS_TONE[status]} className="!py-1">
      <Icon className="size-3.5" aria-hidden />
      {t(`requests.status.${status}`)}
    </Badge>
  );
}

/** Open a receipt: an image goes into the full-screen viewer, a PDF opens in a new tab. */
export async function openReceipt(r: Pick<PaymentRequestDto, 'receiptUrl' | 'receiptMime'>, caption?: string): Promise<void> {
  if (r.receiptMime === 'application/pdf') {
    // Open the tab right away (still inside the click) and point it at the file when it has arrived.
    const w = window.open('about:blank', '_blank');
    try {
      const { url } = await getReceipt(r.receiptUrl);
      if (w) w.location.href = url;
      else window.location.href = url;
    } catch (e) {
      w?.close();
      throw e;
    }
    return;
  }
  const { url } = await getReceipt(r.receiptUrl);
  useLightbox.getState().open([{ src: url, caption }]);
}

/** Receipt thumbnail button (images load when scrolled into view; a PDF shows an icon and opens on tap). */
export function ReceiptThumb({ request, caption, size = 'md' }: { request: Pick<PaymentRequestDto, 'receiptUrl' | 'receiptMime'>; caption?: string; size?: 'sm' | 'md' }) {
  const { t } = useTranslation();
  const isPdf = request.receiptMime === 'application/pdf';
  const box = useRef<HTMLButtonElement>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'error'>(isPdf ? 'ready' : 'idle');
  const [src, setSrc] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);

  useEffect(() => {
    if (isPdf || state !== 'idle') return;
    const el = box.current;
    const load = () => {
      setState('loading');
      getReceipt(request.receiptUrl).then(
        (r) => {
          setSrc(r.url);
          setState('ready');
        },
        () => setState('error'),
      );
    };
    if (!el || typeof IntersectionObserver === 'undefined') {
      load();
      return;
    }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        io.disconnect();
        load();
      }
    });
    io.observe(el);
    return () => io.disconnect();
  }, [isPdf, state, request.receiptUrl]);

  const dim = size === 'sm' ? 'size-12' : 'size-16';
  return (
    <button
      ref={box}
      type="button"
      aria-label={t(isPdf ? 'requests.openReceiptPdf' : 'requests.openReceipt')}
      title={t(isPdf ? 'requests.openReceiptPdf' : 'requests.openReceipt')}
      disabled={opening}
      onClick={async () => {
        if (state === 'error') {
          setState('idle');
          return;
        }
        setOpening(true);
        try {
          await openReceipt(request, caption);
        } catch {
          toast(t('requests.receiptFailed'), { tone: 'error' });
        } finally {
          setOpening(false);
        }
      }}
      className={cx(
        'group relative grid shrink-0 place-items-center overflow-hidden rounded-xl border border-line bg-surface-2 text-ink-3',
        'transition-[border-color] duration-150 hover:border-accent/60',
        dim,
      )}
    >
      {isPdf ? (
        <FileText className="size-6" aria-hidden />
      ) : state === 'ready' && src ? (
        <img src={src} alt="" className="size-full object-cover" />
      ) : state === 'error' ? (
        <ImageOff className="size-5" aria-hidden />
      ) : (
        <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
      )}
      {opening && <span className="absolute inset-0 grid place-items-center bg-surface/70"><Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /></span>}
    </button>
  );
}
