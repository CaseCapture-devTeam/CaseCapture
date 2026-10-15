import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Camera, Check, FileVideo, Loader2, Square, Trash2, TriangleAlert, Video, X } from 'lucide-react';
import type { VideoHelloRow } from '@/storage/db';
import { MAX_HELLO_SECONDS, MIN_HELLO_SECONDS, helloSeconds, trimWindow } from '@/features/export/video/hello';
import { Button, cx } from '@/ui/primitives';
import { HelloError, failureOf, readClipInfo, startCapture, type Capture, type ClipInfo, type HelloFailure } from '../hello/capture';

/**
 * "Your own hello": the dentist records ten seconds with the phone's front camera (or picks a short clip from the device), trims it to at most ten seconds, looks at it, and
 * it is placed at the start of the video. It is kept only on this device (`../hello/store.ts`), never uploaded. A refused permission, a missing camera and a browser that
 * cannot record each say plainly what to do; picking a clip is always there as the other way. The browser's camera and file reading are passed in (`deps`) so each state is
 * tested without a camera.
 */

export interface HelloDeps {
  startCapture: typeof startCapture;
  readClipInfo: typeof readClipInfo;
}
const REAL: HelloDeps = { startCapture, readClipInfo };

type Draft = { blob: Blob; info: ClipInfo; hasAudio: boolean; start: number; end: number };
type Mode = { kind: 'idle' } | { kind: 'recording'; seconds: number } | { kind: 'reading' } | { kind: 'review'; draft: Draft } | { kind: 'error'; code: HelloFailure | 'bad_clip' | 'save_failed' };

const ERROR_KEY: Record<HelloFailure | 'bad_clip' | 'save_failed', string> = {
  denied: 'helloDenied',
  no_device: 'helloNoDevice',
  unsupported: 'helloUnsupported',
  failed: 'helloFailed',
  bad_clip: 'helloBadClip',
  save_failed: 'helloSaveFailed',
};

const fmt = (n: number): string => (Math.round(n * 10) / 10).toString();

export function HelloPanel({
  caseId,
  hello,
  onKeep,
  onRemove,
  deps = REAL,
}: {
  caseId: string;
  hello: VideoHelloRow | null;
  /** The dentist chose "Use this hello": keep it (resolves false when it could not be kept). */
  onKeep: (row: VideoHelloRow) => Promise<boolean>;
  onRemove: () => void;
  deps?: HelloDeps;
}) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<Mode>({ kind: 'idle' });
  const capture = useRef<Capture | null>(null);
  const liveRef = useRef<HTMLVideoElement | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      capture.current?.cancel();
      capture.current = null;
    };
  }, []);

  const toReview = useCallback(
    async (blob: Blob, hasAudio: boolean, known?: number) => {
      setMode({ kind: 'reading' });
      const info = await deps.readClipInfo(blob, known).catch(() => null);
      if (!alive.current) return;
      if (!info || !(info.duration > 0)) return setMode({ kind: 'error', code: 'bad_clip' });
      const w = trimWindow(info.duration, 0, Math.min(info.duration, MAX_HELLO_SECONDS));
      setMode({ kind: 'review', draft: { blob, info, hasAudio, ...w } });
    },
    [deps],
  );

  const cancelled = useRef(false);
  const record = useCallback(async () => {
    setMode({ kind: 'recording', seconds: 0 });
    try {
      const cap = await deps.startCapture({}, (seconds) => alive.current && setMode((m) => (m.kind === 'recording' ? { kind: 'recording', seconds } : m)));
      capture.current = cap;
      if (liveRef.current) {
        liveRef.current.srcObject = cap.stream;
        void liveRef.current.play().catch(() => undefined);
      }
      const clip = await cap.result;
      capture.current = null;
      if (!alive.current) return;
      await toReview(clip.blob, clip.hasAudio, clip.seconds);
    } catch (e) {
      capture.current = null;
      if (!alive.current) return;
      // a recording the dentist cancelled goes back to where it was
      if (e instanceof HelloError && e.code === 'failed' && cancelled.current) {
        cancelled.current = false;
        return setMode({ kind: 'idle' });
      }
      setMode({ kind: 'error', code: failureOf(e) });
    }
  }, [deps, toReview]);

  const onFile = (file: File | undefined) => {
    if (!file) return;
    void toReview(file, true);
  };

  const keep = async (d: Draft) => {
    const row: VideoHelloRow = { caseId, blob: d.blob, duration: d.info.duration, start: d.start, end: d.end, hasAudio: d.hasAudio, w: d.info.w, h: d.info.h, at: Date.now() };
    const ok = await onKeep(row);
    if (!alive.current) return;
    setMode(ok ? { kind: 'idle' } : { kind: 'error', code: 'save_failed' });
  };

  const edit = () => {
    if (!hello) return;
    setMode({ kind: 'review', draft: { blob: hello.blob, info: { duration: hello.duration, w: hello.w, h: hello.h }, hasAudio: hello.hasAudio, start: hello.start, end: hello.end } });
  };

  const fileInput = (
    <label className="inline-flex">
      <input type="file" accept="video/*" className="sr-only" data-testid="hello-file" onChange={(e) => onFile(e.target.files?.[0])} onClick={(e) => ((e.target as HTMLInputElement).value = '')} />
      <span
        className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-line bg-surface px-4 text-[14px] font-semibold text-ink hover:border-line-strong focus-within:ring-[3px] focus-within:ring-accent/30"
        data-testid="hello-pick"
      >
        <FileVideo className="size-4 shrink-0" aria-hidden />
        {t('caseVideo.studio.helloPick')}
      </span>
    </label>
  );

  return (
    <div className="flex flex-col gap-2.5" data-testid="hello-panel" data-mode={mode.kind}>
      {mode.kind === 'idle' && !hello && (
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" icon={<Camera className="size-4" aria-hidden />} onClick={() => void record()} data-testid="hello-record">
            {t('caseVideo.studio.helloRecord')}
          </Button>
          {fileInput}
        </div>
      )}

      {mode.kind === 'idle' && hello && (
        <div className="flex flex-col gap-2 rounded-xl border-2 border-line bg-surface p-3" data-testid="hello-attached">
          <p className="flex items-start gap-2 text-[14px] font-semibold text-ink">
            <Check className="mt-0.5 size-4 shrink-0 text-ok" aria-hidden />
            {t('caseVideo.studio.helloAttached', { seconds: fmt(helloSeconds(hello)) })}
          </p>
          <p className="text-[12.5px] leading-snug text-ink-3">{hello.hasAudio ? t('caseVideo.studio.helloAttachedHint') : t('caseVideo.studio.helloSilent')}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={edit} data-testid="hello-edit">
              {t('caseVideo.studio.helloEdit')}
            </Button>
            <Button variant="ghost" size="sm" icon={<Trash2 className="size-4" aria-hidden />} onClick={onRemove} data-testid="hello-remove">
              {t('caseVideo.studio.helloRemove')}
            </Button>
          </div>
        </div>
      )}

      {mode.kind === 'recording' && (
        <div className="flex flex-col gap-2" data-testid="hello-recording">
          <video ref={liveRef} muted playsInline autoPlay aria-label={t('caseVideo.studio.helloLive')} className="mx-auto aspect-[3/4] max-h-[44dvh] w-full max-w-[300px] rounded-xl bg-black object-contain [transform:scaleX(-1)]" data-testid="hello-live" />
          <p className="text-center text-[14px] font-semibold text-ink tnum" role="timer" data-testid="hello-timer">
            {t('caseVideo.studio.helloRecording', { seconds: Math.floor(mode.seconds) })}
          </p>
          <div className="flex justify-center gap-2">
            <Button
              variant="primary"
              icon={<Square className="size-4 fill-current" aria-hidden />}
              onClick={() => capture.current?.stop()}
              data-testid="hello-stop"
            >
              {t('caseVideo.studio.helloStop')}
            </Button>
            <Button
              variant="ghost"
              icon={<X className="size-4" aria-hidden />}
              onClick={() => {
                cancelled.current = true;
                capture.current?.cancel();
              }}
              data-testid="hello-cancel"
            >
              {t('caseVideo.studio.helloCancel')}
            </Button>
          </div>
        </div>
      )}

      {mode.kind === 'reading' && (
        <p className="flex items-center gap-2 py-2 text-[13.5px] text-ink-2" role="status" data-testid="hello-reading">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          {t('caseVideo.studio.helloReading')}
        </p>
      )}

      {mode.kind === 'review' && <Review draft={mode.draft} onChange={(d) => setMode({ kind: 'review', draft: d })} onUse={() => void keep(mode.draft)} onAgain={() => void record()} onClose={() => setMode({ kind: 'idle' })} />}

      {mode.kind === 'error' && (
        <div className="flex flex-col gap-2 rounded-xl bg-warn-soft px-3 py-2.5" role="alert" data-testid="hello-error" data-code={mode.code}>
          <p className="flex items-start gap-2 text-[13.5px] leading-snug text-ink">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
            {t(`caseVideo.studio.${ERROR_KEY[mode.code]}`)}
          </p>
          <div className="flex flex-wrap gap-2">
            {mode.code !== 'unsupported' && mode.code !== 'no_device' && (
              <Button variant="secondary" size="sm" icon={<Video className="size-4" aria-hidden />} onClick={() => void record()}>
                {t('caseVideo.studio.helloRecord')}
              </Button>
            )}
            {fileInput}
            <Button variant="ghost" size="sm" onClick={() => setMode({ kind: 'idle' })}>
              {t('caseVideo.studio.helloCancel')}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Looking at the clip and choosing the part of it the video uses (at most ten seconds). */
function Review({ draft, onChange, onUse, onAgain, onClose }: { draft: Draft; onChange: (d: Draft) => void; onUse: () => void; onAgain: () => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [url, setUrl] = useState<string | null>(null);
  const player = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const u = URL.createObjectURL(draft.blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [draft.blob]);
  const d = draft.info.duration;
  const long = d > MAX_HELLO_SECONDS + 0.05;
  const set = (s: number, e: number) => {
    const w = trimWindow(d, s, e);
    onChange({ ...draft, ...w });
    if (player.current) player.current.currentTime = w.start;
  };
  return (
    <div className="flex flex-col gap-2.5" data-testid="hello-review">
      {url && (
        <video
          ref={player}
          src={url}
          controls
          playsInline
          preload="metadata"
          aria-label={t('caseVideo.studio.helloPreview')}
          data-testid="hello-preview"
          className="mx-auto aspect-[3/4] max-h-[44dvh] w-full max-w-[300px] rounded-xl bg-black object-contain"
          onLoadedMetadata={(e) => void (e.currentTarget.currentTime = draft.start)}
          onTimeUpdate={(e) => {
            const v = e.currentTarget;
            if (v.currentTime >= draft.end) {
              v.pause();
              v.currentTime = draft.start;
            }
          }}
        />
      )}
      {long && (
        <p className="text-[13px] leading-snug text-ink-2" data-testid="hello-toolong">
          {t('caseVideo.studio.helloTooLong', { seconds: Math.round(d) })}
        </p>
      )}
      {d > MIN_HELLO_SECONDS + 0.05 && (
        <div className="flex flex-col gap-2">
          <label className="flex flex-col gap-1 text-[12.5px] font-semibold text-ink-2">
            {t('caseVideo.studio.helloStartAt', { s: fmt(draft.start) })}
            <input type="range" min={0} max={Math.max(0, d - MIN_HELLO_SECONDS)} step={0.1} value={draft.start} onChange={(e) => set(Number(e.target.value), Math.max(draft.end, Number(e.target.value) + MIN_HELLO_SECONDS))} className="h-11 w-full accent-[var(--color-accent)]" data-testid="hello-start" />
          </label>
          <label className="flex flex-col gap-1 text-[12.5px] font-semibold text-ink-2">
            {t('caseVideo.studio.helloEndAt', { s: fmt(draft.end) })}
            <input type="range" min={MIN_HELLO_SECONDS} max={d} step={0.1} value={draft.end} onChange={(e) => set(Math.min(draft.start, Number(e.target.value) - MIN_HELLO_SECONDS), Number(e.target.value))} className="h-11 w-full accent-[var(--color-accent)]" data-testid="hello-end" />
          </label>
        </div>
      )}
      <p className={cx('text-[13px] font-semibold text-ink tnum')} data-testid="hello-uses">
        {t('caseVideo.studio.helloUses', { from: fmt(draft.start), to: fmt(draft.end), len: fmt(helloSeconds(draft)) })}
      </p>
      {!draft.hasAudio && <p className="text-[12.5px] leading-snug text-ink-3">{t('caseVideo.studio.helloSilent')}</p>}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" icon={<Check className="size-4" aria-hidden />} onClick={onUse} data-testid="hello-use">
          {t('caseVideo.studio.helloUse')}
        </Button>
        <Button variant="secondary" icon={<Camera className="size-4" aria-hidden />} onClick={onAgain} data-testid="hello-again">
          {t('caseVideo.studio.helloAgain')}
        </Button>
        <Button variant="ghost" onClick={onClose}>
          {t('caseVideo.studio.helloCancel')}
        </Button>
      </div>
    </div>
  );
}
