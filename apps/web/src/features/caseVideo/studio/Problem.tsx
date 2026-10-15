import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, RotateCcw, TriangleAlert, WifiOff } from 'lucide-react';
import { OutOfCasesCard } from '@/features/cases/editor/ExportCharge';
import { Button, Card } from '@/ui/primitives';
import type { VideoProblem } from './useVideoStudio';

/** What went wrong while making the video, in plain words, with "Try again" where trying again makes sense. Nothing is charged twice: the case remembers what was counted. */
export function StudioProblem({ problem, onRetry }: { problem: VideoProblem; onRetry: () => void }) {
  const { t } = useTranslation();
  if (problem.code === 'blocked') return <OutOfCasesCard message={t(problem.reason === 'trial_exhausted' ? 'caseVideo.blockedTrial' : 'caseVideo.blockedLimit')} />;
  const key =
    problem.code === 'offline'
      ? 'caseVideo.needsConnection'
      : problem.code === 'charge_error'
        ? 'caseVideo.errorBlock'
        : problem.code === 'clean_blocked'
          ? 'caseVideo.studio.blockedClean'
          : problem.code === 'clean_offline'
            ? 'caseVideo.studio.offlineClean'
            : problem.code === 'clean_error'
              ? 'caseVideo.studio.errorClean'
              : problem.code === 'unsupported'
                ? 'caseVideo.unsupported'
                : problem.code === 'pictures_unreadable'
                  ? 'caseVideo.picturesUnreadable'
                  : problem.code === 'picture_failed'
                    ? problem.counted
                      ? 'caseVideo.failedCounted'
                      : 'caseVideo.pictureFailed'
                    : problem.counted
                      ? 'caseVideo.failedCounted'
                      : 'caseVideo.failedFree';
  const Icon = problem.code === 'offline' || problem.code === 'clean_offline' ? WifiOff : TriangleAlert;
  const detail = (problem.code === 'failed' || problem.code === 'picture_failed') && problem.detail ? problem.detail : null;
  return (
    <Card className="flex flex-col gap-3 border-warn/30 bg-warn-soft p-3.5" role="alert" data-testid="cv-problem" data-problem={problem.code}>
      <div className="flex items-start gap-3">
        <Icon className="mt-0.5 size-5 shrink-0 text-warn" aria-hidden />
        <p className="text-[14px] font-semibold leading-snug text-ink">{t(key)}</p>
      </div>
      {detail && <WhatWentWrong detail={detail} />}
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

/** The browser's own words, folded away: for the dentist to read out to us when the video will not come. */
function WhatWentWrong({ detail }: { detail: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const codec = /encod|codec|muxer|recorder|software|webcodecs/i.test(detail);
  return (
    <div className="flex flex-col gap-2 ps-8">
      {codec && <p className="text-[13px] leading-snug text-ink-2" data-testid="cv-problem-advice">{t('caseVideo.differentWay')}</p>}
      <button
        type="button"
        className="inline-flex min-h-11 w-fit items-center gap-1.5 rounded-md text-[13px] font-semibold text-ink-2 hover:text-ink focus-visible:ring-[3px] focus-visible:ring-accent/30"
        aria-expanded={open}
        aria-controls="cv-problem-detail"
        onClick={() => setOpen((v) => !v)}
        data-testid="cv-problem-toggle"
      >
        <ChevronDown className={`size-4 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
        {t('caseVideo.whatWentWrong')}
      </button>
      {open && (
        <p id="cv-problem-detail" dir="ltr" className="select-text break-words rounded-md bg-surface-2 p-2 text-start font-mono text-[12px] leading-snug text-ink" data-testid="cv-problem-detail">
          {detail}
        </p>
      )}
    </div>
  );
}
