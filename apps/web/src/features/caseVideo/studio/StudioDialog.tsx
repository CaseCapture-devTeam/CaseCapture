import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { CircleCheck, Clapperboard, Download, Images, Info, Loader2, Palette, Share2, ShieldAlert, TriangleAlert, Type, X } from 'lucide-react';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { trackFeature } from '@/features/sync/caseEvents';
import { isSample } from '@/features/sample/flag';
import { Dialog } from '@/ui/overlays';
import { Button, Card, cx } from '@/ui/primitives';
import { VideoCostLine } from '../VideoCostLine';
import { LookPanel } from './LookPanel';
import { PhotosPanel } from './PhotosPanel';
import { PreviewPlayer } from './PreviewPlayer';
import { StudioProblem } from './Problem';
import { WordsPanel } from './WordsPanel';
import { useVideoStudio, type VideoState } from './useVideoStudio';

/**
 * THE CASE VIDEO STUDIO: one place to shape the film of a case and make it, on this device (nothing is uploaded). On a phone it is a full-screen sheet: the live preview stays
 * at the top while the dentist works in three tabs below it (Look, Words, Photos), and the price and "Make the video" stay at the bottom. On a computer it is a large
 * window with the preview on the left. Making the video shows honest progress with Cancel, then the finished video with Save and Share, and "Make another version" comes
 * back to the same studio with every choice kept.
 */

type Tab = 'look' | 'words' | 'photos';
const TABS: { id: Tab; icon: typeof Palette; label: string }[] = [
  { id: 'look', icon: Palette, label: 'caseVideo.studio.tabLook' },
  { id: 'words', icon: Type, label: 'caseVideo.studio.tabWords' },
  { id: 'photos', icon: Images, label: 'caseVideo.studio.tabPhotos' },
];

const sizeText = (bytes: number): string => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`);

function Progress({ state, keepOpen }: { state: Extract<VideoState, { kind: 'working' }>; keepOpen: string }) {
  const { t } = useTranslation();
  const text =
    state.phase === 'checking'
      ? t('caseVideo.checking')
      : state.phase === 'prepare'
        ? t('caseVideo.pictures')
        : state.phase === 'finish'
          ? t('caseVideo.finishing')
          : state.secondsLeft === null
            ? t('caseVideo.recording')
            : t('caseVideo.secondsLeft', { count: Math.max(1, Math.ceil(state.secondsLeft)) });
  const pct = Math.round(state.fraction * 100);
  return (
    <div className="vs-rise cue-gentle flex flex-col gap-3 py-2" data-testid="cv-working" aria-live="polite">
      <div>
        <h3 className="text-[16px] font-bold text-ink">{t('caseVideo.studio.working')}</h3>
        <p className="mt-0.5 text-[13px] leading-snug text-ink-3">{t('caseVideo.studio.workingSub')}</p>
      </div>
      <p className="text-[14.5px] font-semibold text-ink tnum" data-testid="cv-progress-text">
        {text}
      </p>
      <div role="progressbar" aria-label={t('caseVideo.recording')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} className="h-3 overflow-hidden rounded-full bg-surface-3">
        <div className="h-full rounded-full bg-accent transition-[width] duration-200" style={{ width: `${pct}%` }} />
      </div>
      <p className={cx('flex items-start gap-1.5 text-[13px] leading-snug', state.paused ? 'font-semibold text-warn' : 'text-ink-2')} data-testid="cv-keep-open">
        <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
        {state.paused ? t('caseVideo.paused') : keepOpen}
      </p>
    </div>
  );
}

export default function StudioDialog({ open, onOpenChange, c, sp, photos }: { open: boolean; onOpenChange: (o: boolean) => void; c: CaseRecord; sp: Specialty; photos: readonly PhotoRecord[] }) {
  const { t } = useTranslation();
  const v = useVideoStudio(c, sp, photos);
  const { state, film, choices } = v;
  const [tab, setTab] = useState<Tab>('look');
  const tabRefs = useRef<Record<Tab, HTMLButtonElement | null>>({ look: null, words: null, photos: null });
  const sample = isSample(c);

  useEffect(() => {
    if (!sample) void trackFeature('case_video_studio_open', c.specialty);
    // once per opening
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const working = state.kind === 'working';
  const done = state.kind === 'done';
  const editing = !working && !done;
  const board = film?.board ?? null;
  const logo = v.story.status === 'ready' ? v.story.kit.logo : null;
  const previewPhotos = useMemo(() => photos, [photos]);

  const close = (o: boolean) => {
    if (!o) {
      v.cancel();
      v.flush();
    }
    onOpenChange(o);
  };

  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const rtl = document.documentElement.dir === 'rtl';
    const step = e.key === 'ArrowRight' ? (rtl ? -1 : 1) : e.key === 'ArrowLeft' ? (rtl ? 1 : -1) : 0;
    if (!step) return;
    e.preventDefault();
    const next = TABS[(i + step + TABS.length) % TABS.length]!.id;
    setTab(next);
    tabRefs.current[next]?.focus();
  };

  const shapeName = (f: string) => t(f === 'story' ? 'caseVideo.studio.shapeStory' : f === 'wide' ? 'caseVideo.studio.shapeWide' : 'caseVideo.studio.shapeSquare');

  // ------------------------------------------------------------------ the left side: the preview, or the finished video
  const stage =
    state.kind === 'done' ? (
      <div className="flex flex-col items-center gap-2" data-testid="cv-stage-done">
        <video
          // the first picture shown is two seconds in, where the clinic name is already on screen (the film itself starts with the logo only)
          src={`${state.url}#t=2.2`}
          controls
          playsInline
          preload="metadata"
          aria-label={t('caseVideo.playerLabel')}
          // the box has the film's own shape, so there are no black bars around it
          style={{ aspectRatio: state.format === 'story' ? '9 / 16' : state.format === 'wide' ? '16 / 9' : '1 / 1' }}
          className={cx('mx-auto block max-w-full rounded-xl bg-black shadow-md', state.format === 'story' ? 'h-[34dvh] lg:h-[56dvh]' : state.format === 'square' ? 'h-[30dvh] lg:h-[50dvh]' : 'w-full max-w-[420px]')}
          data-testid="cv-player"
        />
      </div>
    ) : (
      <PreviewPlayer board={board} photos={previewPhotos} logo={logo} held={working} maxHeight="var(--vs-ph)" />
    );

  // ------------------------------------------------------------------ the right side
  let body: ReactNode;
  if (state.kind === 'working') {
    body = <Progress state={state} keepOpen={t('caseVideo.keepOpen')} />;
  } else if (state.kind === 'done') {
    body = (
      <div className="vs-rise cue-gentle flex flex-col gap-3 py-2" data-testid="cv-done">
        <div className="flex items-start gap-3">
          <span className="vs-pop cue-gentle grid size-10 shrink-0 place-items-center rounded-full bg-ok-soft text-ok">
            <CircleCheck className="size-6" aria-hidden />
          </span>
          <div>
            <h3 className="text-[16px] font-bold text-ink">{t('caseVideo.studio.doneTitle')}</h3>
            <p className="mt-0.5 text-[13px] leading-snug text-ink-3">{t('caseVideo.studio.doneSub')}</p>
          </div>
        </div>
        <p className="text-[12.5px] text-ink-3 tnum" data-testid="cv-details">
          {t('caseVideo.details', { seconds: state.seconds, size: sizeText(state.file.data.size), shape: shapeName(state.format) })}
        </p>
        <details className="text-[12.5px] text-ink-3" data-testid="cv-how">
          <summary className="inline-flex min-h-11 cursor-pointer items-center">{t('caseVideo.howMade')}</summary>
          <p className="tnum" dir="ltr" data-testid="cv-how-line">
            {t(state.way === 'webcodecs' ? 'caseVideo.wayCodecs' : 'caseVideo.wayRecorder')} · {(state.bitrate / 1e6).toFixed(1)} Mbps · {state.container.toUpperCase()}
          </p>
        </details>
        {state.container === 'webm' && (
          <p className="flex items-start gap-1.5 rounded-lg bg-warn-soft px-3 py-2 text-[13px] leading-snug text-warn" role="status" data-testid="cv-webm">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            {t('caseVideo.webm')}
          </p>
        )}
        <p className="min-h-0 text-[12.5px] leading-snug text-ink-2 empty:hidden" role="status" aria-live="polite" data-testid="cv-line">
          {v.line ? (v.line.how === 'shared' ? t('caseVideo.shared') : v.line.how === 'saved' ? t('caseVideo.saved') : v.line.how === 'downloaded' ? t('caseVideo.downloaded') : v.line.how === 'failed' ? t('caseVideo.shareFailed') : '') : ''}
        </p>
        <p className="text-[12.5px] leading-snug text-ink-3">{t('caseVideo.tip')}</p>
      </div>
    );
  } else if (v.ready.missing) {
    body = (
      <p className="flex items-start gap-2 rounded-lg bg-surface-2 px-3 py-2.5 text-[13.5px] leading-snug text-ink-2" role="status" data-testid="cv-missing" data-missing={v.ready.missing}>
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
        {t(v.ready.missing === 'before' ? 'caseVideo.missingBefore' : v.ready.missing === 'after' ? 'caseVideo.missingAfter' : 'caseVideo.missingBoth')}
      </p>
    );
  } else {
    body = (
      <div className="flex flex-col gap-4">
        {state.kind === 'problem' && <StudioProblem problem={state.problem} onRetry={v.start} />}
        {state.kind === 'cancelled' && (
          <p className="text-[13px] leading-snug text-ink-2" role="status" data-testid="cv-cancelled">
            {t('caseVideo.cancelled')}
          </p>
        )}
        <div role="tablist" aria-label={t('caseVideo.studio.tabs')} className="grid grid-cols-3 gap-1 rounded-xl bg-surface-2 p-1">
          {TABS.map((x, i) => {
            const on = tab === x.id;
            const Icon = x.icon;
            return (
              <button
                key={x.id}
                ref={(el) => void (tabRefs.current[x.id] = el)}
                type="button"
                role="tab"
                id={`vs-tab-${x.id}`}
                aria-selected={on}
                aria-controls={`vs-panel-${x.id}`}
                tabIndex={on ? 0 : -1}
                data-testid={`tab-${x.id}`}
                onClick={() => setTab(x.id)}
                onKeyDown={(e) => onTabKey(e, i)}
                className={cx(
                  'flex min-h-11 items-center justify-center gap-1.5 rounded-[9px] px-2 text-[13.5px] font-semibold transition-[background-color,color,box-shadow] duration-150 focus-visible:ring-[3px] focus-visible:ring-accent/30',
                  on ? 'bg-surface text-ink shadow-sm' : 'text-ink-3 hover:text-ink',
                )}
              >
                <Icon className="size-4 shrink-0" aria-hidden />
                {t(x.label)}
              </button>
            );
          })}
        </div>
        <div key={tab} id={`vs-panel-${tab}`} role="tabpanel" aria-labelledby={`vs-tab-${tab}`} className="vs-rise cue-gentle">
          {v.story.status === 'loading' && (
            <p className="flex items-center gap-2 py-6 text-[13.5px] text-ink-2" role="status" data-testid="studio-loading">
              <Loader2 className="size-4 animate-spin" aria-hidden />
              {t('caseVideo.studio.preparing')}
            </p>
          )}
          {v.story.status === 'error' && (
            <Card className="flex flex-col gap-3 border-warn/30 bg-warn-soft p-3.5" role="alert" data-testid="studio-error">
              <p className="flex items-start gap-2 text-[14px] font-semibold text-ink">
                <TriangleAlert className="mt-0.5 size-5 shrink-0 text-warn" aria-hidden />
                {t('caseVideo.studio.loadError')}
              </p>
              <div>
                <Button variant="primary" onClick={v.reload}>
                  {t('caseVideo.retry')}
                </Button>
              </div>
            </Card>
          )}
          {v.story.status === 'ready' && tab === 'look' && <LookPanel choices={choices} update={v.update} film={film} suggested={v.suggested} clean={v.clean} sample={sample} online={v.online} caseId={c.id} hello={v.hello} onKeepHello={v.keepHello} onRemoveHello={v.removeHello} />}
          {v.story.status === 'ready' && film && tab === 'words' && (
            <WordsPanel outline={film.outline} baseOutline={film.baseOutline} edits={choices.edits} onEdits={(fn) => v.update((p) => ({ ...p, edits: fn(p.edits) }))} isSafe={v.story.kit.isSafe} />
          )}
          {v.story.status === 'ready' && film && tab === 'photos' && (
            <PhotosPanel outline={film.outline} base={film.base} photos={photos} onEdits={(fn) => v.update((p) => ({ ...p, edits: fn(p.edits) }))} />
          )}
        </div>
      </div>
    );
  }

  // ------------------------------------------------------------------ the bottom bar
  let footer: ReactNode = null;
  if (state.kind === 'working') {
    footer = (
      <div className="flex w-full justify-end">
        <Button variant="secondary" icon={<X className="size-4" aria-hidden />} onClick={v.cancel} data-testid="cv-cancel">
          {t('caseVideo.cancel')}
        </Button>
      </div>
    );
  } else if (state.kind === 'done') {
    footer = (
      <div className="flex w-full flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
        <div className="flex flex-1 gap-2 sm:flex-none">
          {v.canShare && (
            <Button variant="primary" size="lg" className="min-w-0 flex-1 sm:flex-none" icon={<Share2 className="size-4" aria-hidden />} onClick={() => void v.deliver('share')} data-testid="cv-share">
              {t('caseVideo.share')}
            </Button>
          )}
          <Button variant={v.canShare ? 'secondary' : 'primary'} size="lg" className="min-w-0 flex-1 sm:flex-none" icon={<Download className="size-4" aria-hidden />} onClick={() => void v.deliver('save')} data-testid="cv-save">
            {t('caseVideo.save')}
          </Button>
        </div>
        <Button variant="ghost" onClick={v.reset} data-testid="cv-another" title={t('caseVideo.studio.makeAnotherHint')}>
          {t('caseVideo.studio.makeAnother')}
        </Button>
      </div>
    );
  } else if (editing && !v.ready.missing) {
    footer = (
      <div className="flex w-full flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <div className="min-w-0 flex-1">
          <VideoCostLine plan={v.cost} online={v.online} clean={v.clean} compact />
        </div>
        <Button variant="primary" size="md" className="w-full sm:h-12 sm:w-auto sm:px-5 sm:text-[15px]" icon={<Clapperboard className="size-5" aria-hidden />} disabled={!v.canMake} onClick={v.start} data-testid="cv-make">
          {t('caseVideo.studio.make')}
        </Button>
      </div>
    );
  }

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={close}
        title={t('caseVideo.studio.title')}
        size="xl"
        maxHeight="h-[100dvh] max-h-[100dvh] sm:h-[min(92dvh,920px)] sm:max-h-[92dvh]"
        footer={footer ? <div className="w-full">{footer}</div> : undefined}
      >
        <div className="lg:grid lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)] lg:items-start lg:gap-8" data-testid="case-video-studio" data-state={state.kind}>
          <div
            className={cx(
              'sticky top-0 z-10 -mx-5 border-b border-line bg-surface px-5 pb-2 pt-1 sm:-mx-6 sm:px-6 lg:mx-0 lg:border-0 lg:px-0 lg:pb-0 lg:[--vs-ph:58dvh]',
              // on a phone the preview gets smaller while the dentist works on lines and photos, so there is room to see them
              editing && tab !== 'look' ? '[--vs-ph:21dvh]' : '[--vs-ph:30dvh]',
            )}
          >
            {stage}
          </div>
          <div className="min-w-0 pt-3 lg:pt-1">{body}</div>
        </div>
      </Dialog>
      <Dialog
        open={state.kind === 'consent'}
        onOpenChange={(o) => !o && v.closeConsent()}
        title={t('exportStyle.consentTitle')}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={v.closeConsent}>
              {t('exportStyle.consentCancel')}
            </Button>
            <Button variant="primary" autoFocus onClick={v.confirmConsent} data-testid="cv-consent-continue">
              {t('exportStyle.consentContinue')}
            </Button>
          </>
        }
      >
        <p className="flex items-start gap-2 pt-1 text-[14.5px] leading-relaxed text-ink-2">
          <ShieldAlert className="mt-0.5 size-5 shrink-0 text-warn" aria-hidden />
          {t('exportStyle.consentBody')}
        </p>
      </Dialog>
    </>
  );
}
