import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertCircle, Loader2, RotateCcw, ShieldCheck } from 'lucide-react';
import { SUPPORT_BODY_MAX } from '@casecapture/shared';
import { Button, Switch, cx, inputCls } from '@/ui/primitives';
import { useLightbox } from '@/ui/Lightbox';
import { captureScreen, downscale, isCaptureCancel, shouldMask, type PictureKind, type Shrunk } from './screenshot';

/**
 * The step between "I picked or captured a picture" and "Send": the dentist sees exactly what will be sent, can add a note,
 * and (for a screen capture) switch the patient privacy mask. Retake and Cancel leave nothing behind.
 */

export type Draft =
  | { kind: 'busy'; source: PictureKind }
  | { kind: 'error'; source: PictureKind; reason: 'capture' | 'unreadable' }
  | { kind: 'capture'; masked: Shrunk; unmasked: Shrunk | null; maskSkipped: boolean }
  | { kind: 'attached'; picture: Shrunk };

/** Owns the draft: capturing the screen (both copies come from one capture) or shrinking a picture the dentist chose. */
export function usePictureDraft() {
  const [draft, setDraft] = useState<Draft | null>(null);
  const token = useRef(0);

  const capture = useCallback(async () => {
    const mine = ++token.current;
    setDraft({ kind: 'busy', source: 'capture' });
    try {
      // Let the "capturing" state paint before the browser's sharing window opens.
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      const shot = await captureScreen();
      const masked = await downscale(shot.masked);
      if (token.current !== mine) return;
      if (shot.maskSkipped) {
        // Nothing could be hidden automatically: the picture is shown as it is, with a warning (the privacy switch is off and locked).
        setDraft({ kind: 'capture', masked, unmasked: masked, maskSkipped: true });
        return;
      }
      setDraft({ kind: 'capture', masked, unmasked: null, maskSkipped: false });
      // The real screen is prepared in the background, so the toggle answers at once.
      const unmasked = await downscale(shot.unmasked);
      if (token.current !== mine) return;
      setDraft((d) => (d?.kind === 'capture' ? { ...d, unmasked } : d));
    } catch (e) {
      if (token.current !== mine) return;
      // Declining or closing the browser's window is a quiet "never mind", not an error.
      setDraft(isCaptureCancel(e) ? null : { kind: 'error', source: 'capture', reason: 'capture' });
    }
  }, []);

  const attach = useCallback(async (file: File) => {
    const mine = ++token.current;
    setDraft({ kind: 'busy', source: 'attached' });
    try {
      const picture = await downscale(file);
      if (token.current === mine) setDraft({ kind: 'attached', picture });
    } catch {
      if (token.current === mine) setDraft({ kind: 'error', source: 'attached', reason: 'unreadable' });
    }
  }, []);

  const clear = useCallback(() => {
    token.current += 1;
    setDraft(null);
  }, []);

  return { draft, capture, attach, clear };
}

/** Object URL for a blob, revoked when it changes or the preview closes. */
function useBlobUrl(blob: Blob | null): string | null {
  const url = useMemo(() => (blob ? URL.createObjectURL(blob) : null), [blob]);
  useEffect(() => () => (url ? URL.revokeObjectURL(url) : undefined), [url]);
  return url;
}

export function PicturePreview({
  draft,
  online,
  onSend,
  onRetake,
  onCancel,
}: {
  draft: Draft;
  online: boolean;
  onSend: (picture: Shrunk, note: string) => void;
  onRetake: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [note, setNote] = useState('');
  const [hide, setHide] = useState(true);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const isCapture = draft.kind === 'capture';
  const skipped = draft.kind === 'capture' && draft.maskSkipped;
  const masked = shouldMask(isCapture || (draft.kind === 'busy' && draft.source === 'capture') ? 'capture' : 'attached', hide && !skipped);

  // The picture to show: the masked copy when hiding, the real screen once it is ready.
  const chosen: Shrunk | null = draft.kind === 'capture' ? (masked ? draft.masked : (draft.unmasked ?? null)) : draft.kind === 'attached' ? draft.picture : null;
  const url = useBlobUrl(chosen?.blob ?? null);
  const waitingReal = draft.kind === 'capture' && !masked && !draft.unmasked;

  useEffect(() => {
    titleRef.current?.focus({ preventScroll: true });
  }, []);

  return (
    <div className="flex min-h-0 flex-1 flex-col" role="group" aria-labelledby="support-preview-title">
      <div className="scroll-thin flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-4 py-3">
        <h3 id="support-preview-title" ref={titleRef} tabIndex={-1} className="text-[15px] font-bold text-ink outline-none">
          {t('support.previewTitle')}
        </h3>

        {draft.kind === 'busy' && (
          <div className="grid min-h-[200px] place-items-center rounded-xl border border-line bg-surface-2" role="status">
            <span className="flex items-center gap-2 text-[13.5px] text-ink-3">
              <Loader2 className="size-4 animate-spin" aria-hidden />
              {draft.source === 'capture' ? t('support.capturing') : t('support.preparing')}
            </span>
          </div>
        )}

        {draft.kind === 'error' && (
          <div role="alert" className="flex items-start gap-2 rounded-xl bg-warn-soft px-3.5 py-3 text-[13.5px] leading-snug text-warn">
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{draft.reason === 'capture' ? t('support.captureFailed') : t('support.imageUnreadable')}</span>
          </div>
        )}

        {chosen && (
          <button
            type="button"
            onClick={() => url && useLightbox.getState().open([{ src: url }])}
            disabled={!url}
            className={cx('group relative block w-full overflow-hidden rounded-xl border border-line bg-surface-3', url ? 'cursor-zoom-in' : '')}
            aria-label={t('support.imageEnlarge')}
            title={t('support.imageEnlarge')}
            style={{ aspectRatio: `${chosen.width} / ${chosen.height}`, maxHeight: '42vh' }}
          >
            {url && <img src={url} alt={t('support.previewAlt')} className="size-full object-contain" draggable={false} />}
          </button>
        )}
        {waitingReal && (
          <div className="grid min-h-[160px] place-items-center rounded-xl border border-line bg-surface-2" role="status">
            <span className="flex items-center gap-2 text-[13.5px] text-ink-3">
              <Loader2 className="size-4 animate-spin" aria-hidden />
              {t('support.preparing')}
            </span>
          </div>
        )}

        {(isCapture || (draft.kind === 'busy' && draft.source === 'capture')) && (
          <div className="rounded-xl border border-line bg-surface-2 px-3.5 py-3">
            <Switch id="support-hide-patient" checked={hide && !skipped} onChange={setHide} disabled={skipped} label={t('support.hidePatient')} />
            <p role={skipped ? 'alert' : undefined} className={cx('mt-1.5 flex items-start gap-1.5 text-[12.5px] leading-snug', skipped ? 'font-semibold text-warn' : 'text-ink-3')}>
              {skipped ? <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden /> : <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden />}
              {skipped ? t('support.maskSkipped') : hide ? t('support.hiddenNote') : t('support.shownNote')}
            </p>
          </div>
        )}
        {(draft.kind === 'attached' || (draft.kind === 'busy' && draft.source === 'attached')) && (
          <p className="flex items-start gap-1.5 rounded-xl border border-line bg-surface-2 px-3.5 py-3 text-[12.5px] leading-snug text-ink-2">
            <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            {t('support.attachReminder')}
          </p>
        )}

        {(draft.kind === 'capture' || draft.kind === 'attached') && (
          <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-ink-2">
            {t('support.noteLabel')}
            <textarea
              value={note}
              rows={3}
              maxLength={SUPPORT_BODY_MAX}
              dir="auto"
              placeholder={t('support.notePlaceholder')}
              onChange={(e) => setNote(e.target.value)}
              className={cx(inputCls, 'min-h-[84px] resize-none py-2.5 font-normal leading-snug')}
            />
          </label>
        )}
      </div>

      <div className="border-t border-line bg-surface px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2.5">
        {!online && <p className="mb-2 text-[12.5px] text-warn">{t('support.offline')}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="primary"
            className="min-h-11 flex-1"
            disabled={!online || !chosen || waitingReal}
            onClick={() => chosen && onSend(chosen, note)}
          >
            {t('support.sendPicture')}
          </Button>
          <Button variant="secondary" className="min-h-11" onClick={onRetake} icon={<RotateCcw className="size-4" aria-hidden />}>
            {t('support.retake')}
          </Button>
          <Button variant="ghost" className="min-h-11" onClick={onCancel}>
            {t('support.cancel')}
          </Button>
        </div>
      </div>
    </div>
  );
}
