import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/ui/primitives';
import { Dialog } from '@/ui/overlays';
import { pt } from '@/lib/protoText';

/**
 * PROTOTYPE: a small live picture of the interactive web page, drawn where the slide picture would be (the style card, the page sections). It is the real page, shrunk to a quarter,
 * redrawn a moment after the case changes (`version`). Not clickable inside; `onOpen` opens the full preview.
 */
export function WebPageThumb({ make, version, height = 260, onOpen }: { make: () => Promise<string>; version: unknown; height?: number; onOpen?: () => void }) {
  useTranslation(); // re-render on a language change
  const [html, setHtml] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    const t = window.setTimeout(() => {
      make()
        .then((h) => {
          if (!alive) return;
          setHtml(h);
          setFailed(false);
        })
        .catch(() => alive && setFailed(true));
    }, 600);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);
  return (
    <button type="button" onClick={onOpen} aria-label={pt('Open the web page preview', 'فتح معاينة صفحة الويب')} data-web-thumb className="relative block w-full overflow-hidden rounded-lg border border-line bg-white text-start" style={{ height }}>
      {html ? (
        <iframe title={pt('Web page picture', 'صورة صفحة الويب')} srcDoc={html} sandbox="allow-scripts" tabIndex={-1} aria-hidden className="pointer-events-none absolute left-0 top-0 origin-top-left" style={{ width: '400%', height: `${height * 4}px`, transform: 'scale(0.25)', border: 0 }} />
      ) : (
        <span className="grid h-full place-items-center text-[13px] text-ink-3">{failed ? pt('The page could not be drawn.', 'تعذر عرض الصفحة.') : pt('Drawing the web page...', 'جار تجهيز صفحة الويب...')}</span>
      )}
    </button>
  );
}

/**
 * PROTOTYPE (review & export): the preview of the interactive web page is the web page itself (built exactly as the file is, shown in a frame), not the PowerPoint slides.
 * `make` builds the page's HTML; nothing is saved or charged.
 */
export function WebPagePreview({ open, onClose, make }: { open: boolean; onClose: () => void; make: () => Promise<string> }) {
  useTranslation(); // re-render on a language change
  const [html, setHtml] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setHtml(null);
    setFailed(false);
    make()
      .then((h) => alive && setHtml(h))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()} title={pt('Interactive web page', 'صفحة ويب تفاعلية')} description={pt('This is the page as your patient or colleague will open it.', 'هذه الصفحة كما سيفتحها المريض أو الزميل.')} size="lg" footer={<Button variant="ghost" onClick={onClose}>{pt('Close', 'إغلاق')}</Button>}>
      {failed ? (
        <p className="py-6 text-center text-[14px] text-danger">{pt('The page could not be drawn. Try again in a moment.', 'تعذر عرض الصفحة. حاول مرة أخرى بعد قليل.')}</p>
      ) : html === null ? (
        <p className="py-10 text-center text-[14px] text-ink-3" role="status">{pt('Drawing the page...', 'جار تجهيز الصفحة...')}</p>
      ) : (
        <iframe title={pt('Interactive web page preview', 'معاينة صفحة الويب التفاعلية')} srcDoc={html} sandbox="allow-scripts" className="h-[68vh] w-full rounded-lg border border-line bg-white" />
      )}
    </Dialog>
  );
}
