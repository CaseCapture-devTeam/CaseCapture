import { useTranslation } from 'react-i18next';
import { Clapperboard, Download, Info, RotateCcw, Share2, ShieldAlert, TriangleAlert, WifiOff, X } from 'lucide-react';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import type { Specialty } from '@/features/specialties/catalog';
import { OutOfCasesCard } from '@/features/cases/editor/ExportCharge';
import { Button, Card, Segmented, Switch, cx } from '@/ui/primitives';
import { Dialog } from '@/ui/overlays';
import { VideoCostLine } from './VideoCostLine';
import { useCaseVideo, type VideoProblem } from './useCaseVideo';

const sizeText = (bytes: number): string => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`);

function ProblemCard({ problem, onRetry }: { problem: VideoProblem; onRetry: () => void }) {
  const { t } = useTranslation();
  if (problem.code === 'blocked') return <OutOfCasesCard message={t(problem.reason === 'trial_exhausted' ? 'caseVideo.blockedTrial' : 'caseVideo.blockedLimit')} />;
  const key =
    problem.code === 'offline'
      ? 'needsConnection'
      : problem.code === 'charge_error'
        ? 'errorBlock'
        : problem.code === 'unsupported'
          ? 'unsupported'
          : problem.code === 'pictures_unreadable'
            ? 'picturesUnreadable'
            : problem.code === 'picture_failed'
              ? problem.counted
                ? 'failedCounted'
                : 'pictureFailed'
              : problem.counted
                ? 'failedCounted'
                : 'failedFree';
  const Icon = problem.code === 'offline' ? WifiOff : TriangleAlert;
  return (
    <Card className="flex flex-col gap-3 border-warn/30 bg-warn-soft p-3.5" role="alert" data-testid="cv-problem" data-problem={problem.code}>
      <div className="flex items-start gap-3">
        <Icon className="mt-0.5 size-5 shrink-0 text-warn" aria-hidden />
        <p className="text-[14px] font-semibold leading-snug text-ink">{t(`caseVideo.${key}`)}</p>
      </div>
      {problem.code !== 'unsupported' && (
        <div>
          <Button variant="primary" icon={<RotateCcw className="size-4" aria-hidden />} onClick={onRetry}>
            {t('caseVideo.retry')}
          </Button>
        </div>
      )}
    </Card>
  );
}

/**
 * "Case video for social media": a short film of the case made on this device (nothing is uploaded). Shape (story or square), music on or off, what it costs, "Make the
 * video", honest progress with Cancel, then the player with Save and Share. A case without a before and an after photo says what is missing.
 */
export function CaseVideoPanel({ c, sp, photos, bare = false }: { c: CaseRecord; sp: Specialty; photos: readonly PhotoRecord[]; bare?: boolean }) {
  const { t } = useTranslation();
  const v = useCaseVideo(c, sp, photos);
  const { state } = v;
  const hint = v.format === 'story' ? t('caseVideo.storyHint') : t('caseVideo.squareHint');
  const idle = state.kind === 'idle' || state.kind === 'cancelled' || state.kind === 'problem' || state.kind === 'consent';

  const progressText = (s: Extract<typeof state, { kind: 'working' }>): string => {
    if (s.phase === 'checking') return t('caseVideo.checking');
    if (s.phase === 'prepare') return t('caseVideo.pictures');
    if (s.phase === 'finish') return t('caseVideo.finishing');
    return s.secondsLeft === null ? t('caseVideo.recording') : t('caseVideo.secondsLeft', { count: Math.max(1, Math.ceil(s.secondsLeft)) });
  };

  const body = (
    <div className="flex flex-col gap-3" data-testid="case-video-body">
      {v.ready.missing && (
        <p className="flex items-start gap-2 rounded-lg bg-surface-2 px-3 py-2.5 text-[13.5px] leading-snug text-ink-2" role="status" data-testid="cv-missing" data-missing={v.ready.missing}>
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          {t(v.ready.missing === 'before' ? 'caseVideo.missingBefore' : v.ready.missing === 'after' ? 'caseVideo.missingAfter' : 'caseVideo.missingBoth')}
        </p>
      )}

      {!v.ready.missing && idle && (
        <>
          <div className="flex flex-col gap-1.5">
            <span className="text-[12.5px] font-semibold text-ink-3">{t('caseVideo.shape')}</span>
            <Segmented
              size="lg"
              value={v.format}
              onChange={v.setFormat}
              options={[
                { value: 'story', label: t('caseVideo.story') },
                { value: 'square', label: t('caseVideo.square') },
              ]}
            />
            <span className="text-[12.5px] leading-snug text-ink-3" data-testid="cv-shape-hint">
              {hint}
            </span>
          </div>
          <div className="flex flex-col gap-0.5">
            <Switch id="cv-music" checked={v.music} onChange={v.setMusic} label={t('caseVideo.music')} />
            <span className="ms-[52px] text-[12.5px] leading-snug text-ink-3">{t('caseVideo.musicHint')}</span>
          </div>
          {state.kind !== 'problem' && <VideoCostLine plan={v.cost} online={v.online} />}
          {state.kind === 'problem' && <ProblemCard problem={state.problem} onRetry={v.start} />}
          {state.kind === 'cancelled' && (
            <p className="text-[13px] leading-snug text-ink-2" role="status" data-testid="cv-cancelled">
              {t('caseVideo.cancelled')}
            </p>
          )}
          <div>
            <Button variant="primary" size="lg" className="w-full sm:w-auto" icon={<Clapperboard className="size-5" aria-hidden />} disabled={!v.canMake} onClick={v.start} data-testid="cv-make">
              {t('caseVideo.make')}
            </Button>
          </div>
        </>
      )}

      {state.kind === 'working' && (
        <div className="flex flex-col gap-2.5" data-testid="cv-working" aria-live="polite">
          <p className="text-[14.5px] font-semibold text-ink">{progressText(state)}</p>
          <div role="progressbar" aria-label={t('caseVideo.recording')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(state.fraction * 100)} className="h-2.5 overflow-hidden rounded-full bg-surface-3">
            <div className="h-full rounded-full bg-accent transition-[width] duration-200" style={{ width: `${Math.round(state.fraction * 100)}%` }} />
          </div>
          <p className={cx('flex items-start gap-1.5 text-[13px] leading-snug', state.paused ? 'font-semibold text-warn' : 'text-ink-2')} data-testid="cv-keep-open">
            <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            {state.paused ? t('caseVideo.paused') : t('caseVideo.keepOpen')}
          </p>
          <div>
            <Button variant="secondary" icon={<X className="size-4" aria-hidden />} onClick={v.cancel} data-testid="cv-cancel">
              {t('caseVideo.cancel')}
            </Button>
          </div>
        </div>
      )}

      {state.kind === 'done' && (
        <div className="flex flex-col gap-3" data-testid="cv-done">
          <p className="text-[14.5px] font-semibold text-ink">{t('caseVideo.preview')}</p>
          <video
            // the first picture shown is two seconds in, where the clinic name is already on screen (the film itself starts with the logo only)
            src={`${state.url}#t=2.2`}
            controls
            playsInline
            preload="metadata"
            aria-label={t('caseVideo.playerLabel')}
            className={cx('mx-auto w-full rounded-xl bg-black', state.format === 'story' ? 'max-h-[60vh] max-w-[300px]' : 'max-w-[420px]')}
            data-testid="cv-player"
          />
          <p className="text-center text-[12.5px] text-ink-3 tnum" data-testid="cv-details">
            {t('caseVideo.details', { seconds: state.seconds, size: sizeText(state.file.data.size), shape: t(state.format === 'story' ? 'caseVideo.story' : 'caseVideo.square') })}
          </p>
          {state.container === 'webm' && (
            <p className="flex items-start gap-1.5 rounded-lg bg-warn-soft px-3 py-2 text-[13px] leading-snug text-warn" role="status" data-testid="cv-webm">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              {t('caseVideo.webm')}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {v.canShare && (
              <Button variant="primary" className="min-w-0 flex-1 sm:flex-none" icon={<Share2 className="size-4" aria-hidden />} onClick={() => void v.deliver('share')} data-testid="cv-share">
                {t('caseVideo.share')}
              </Button>
            )}
            <Button variant={v.canShare ? 'secondary' : 'primary'} className="min-w-0 flex-1 sm:flex-none" icon={<Download className="size-4" aria-hidden />} onClick={() => void v.deliver('save')} data-testid="cv-save">
              {t('caseVideo.save')}
            </Button>
            <Button variant="ghost" onClick={v.reset} data-testid="cv-another">
              {t('caseVideo.makeAnother')}
            </Button>
          </div>
          <p className="min-h-0 text-[12.5px] leading-snug text-ink-2 empty:hidden" role="status" aria-live="polite" data-testid="cv-line">
            {v.line ? (v.line.how === 'shared' ? t('caseVideo.shared') : v.line.how === 'saved' ? t('caseVideo.saved') : v.line.how === 'downloaded' ? t('caseVideo.downloaded') : v.line.how === 'failed' ? t('caseVideo.shareFailed') : '') : ''}
          </p>
          <p className="text-[12.5px] leading-snug text-ink-3">{t('caseVideo.tip')}</p>
        </div>
      )}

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
    </div>
  );

  if (bare) return body;
  return (
    <Card className="p-4 sm:p-5" data-testid="case-video-card">
      <div className="mb-3 flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent-text">
          <Clapperboard className="size-5" aria-hidden />
        </span>
        <div className="min-w-0">
          <h3 className="text-[15px] font-bold text-ink">{t('caseVideo.title')}</h3>
          <p className="mt-0.5 text-[13px] leading-snug text-ink-3">{t('caseVideo.subtitle')}</p>
        </div>
      </div>
      {body}
    </Card>
  );
}

export const CaseVideoCard = CaseVideoPanel;
