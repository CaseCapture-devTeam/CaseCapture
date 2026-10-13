import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as RDialog from '@radix-ui/react-dialog';
import { LoaderCircle, TriangleAlert, X } from 'lucide-react';
import type { DeliverFile } from '@/features/export/deliver';
import { Button } from '@/ui/primitives';
import { injectLightboxProbe } from '@/features/share/visit';
import { useLightboxOpen, useNoPageZoom } from '@/features/share/useNoPageZoom';

function readText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsText(blob);
  });
}

/**
 * The exported web page, shown full-screen INSIDE the app (phones, tablets, the installed app), with a clear Close button that is always
 * on screen. A page opened in a new tab can leave a phone user stranded with no way back; this cannot. The page runs in a sandbox: its own
 * scripts work (the slideshow) and a link in it ("Create your free account") opens in a new tab, but it can never reach the app or the patient data around it.
 */
export function HtmlViewer({ file, onClose }: { file: DeliverFile | null; onClose: () => void }) {
  const { t } = useTranslation();
  const [state, setState] = useState<{ status: 'loading' } | { status: 'ready'; html: string } | { status: 'error' }>({ status: 'loading' });
  const frame = useRef<HTMLIFrameElement>(null);
  const box = useRef<HTMLDivElement>(null);
  // The page tells us when a photo fills the screen: then the pinch is the photo's, and the app around it must not zoom.
  const photoOpen = useLightboxOpen(frame);
  useNoPageZoom(photoOpen, frame, box);
  const framed = useMemo(() => (state.status === 'ready' ? injectLightboxProbe(state.html) : ''), [state]);

  useEffect(() => {
    if (!file) return;
    let live = true;
    setState({ status: 'loading' });
    readText(file.data).then(
      (html) => live && setState({ status: 'ready', html }),
      () => live && setState({ status: 'error' }),
    );
    return () => {
      live = false;
    };
  }, [file]);

  return (
    <RDialog.Root open={!!file} onOpenChange={(o) => !o && onClose()}>
      <RDialog.Portal>
        <RDialog.Overlay className="fixed inset-0 z-[var(--z-modal)] bg-surface" />
        <RDialog.Content data-html-viewer className="fixed inset-0 z-[var(--z-modal)] flex flex-col bg-surface outline-none">
          <div className="safe-top flex items-center gap-2 border-b border-line bg-surface ps-4 pe-3 pb-2 pt-2">
            <RDialog.Title className="min-w-0 flex-1 truncate text-[15px] font-bold text-ink">{file?.name ?? t('exportDelivery.viewer.title')}</RDialog.Title>
            <RDialog.Description className="sr-only">{t('exportDelivery.viewer.description')}</RDialog.Description>
            <RDialog.Close asChild>
              <Button variant="primary" icon={<X className="size-4" aria-hidden />}>
                {t('exportDelivery.viewer.close')}
              </Button>
            </RDialog.Close>
          </div>
          <div ref={box} className="relative min-h-0 flex-1 bg-surface-2">
            {state.status === 'ready' && (
              <iframe ref={frame} title={t('exportDelivery.viewer.title')} sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox" srcDoc={framed} className="size-full border-0 bg-white" />
            )}
            {state.status === 'loading' && (
              <p className="flex h-full items-center justify-center gap-2 text-[14px] text-ink-2" role="status">
                <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
                {t('exportDelivery.viewer.loading')}
              </p>
            )}
            {state.status === 'error' && (
              <p className="flex h-full items-center justify-center gap-2 px-6 text-center text-[14px] text-warn" role="alert">
                <TriangleAlert className="size-4 shrink-0" aria-hidden />
                {t('exportDelivery.viewer.error')}
              </p>
            )}
          </div>
          <div className="safe-bottom bg-surface" />
        </RDialog.Content>
      </RDialog.Portal>
    </RDialog.Root>
  );
}
