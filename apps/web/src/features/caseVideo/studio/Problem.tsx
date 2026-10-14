import { useTranslation } from 'react-i18next';
import { RotateCcw, TriangleAlert, WifiOff } from 'lucide-react';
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
  return (
    <Card className="flex flex-col gap-3 border-warn/30 bg-warn-soft p-3.5" role="alert" data-testid="cv-problem" data-problem={problem.code}>
      <div className="flex items-start gap-3">
        <Icon className="mt-0.5 size-5 shrink-0 text-warn" aria-hidden />
        <p className="text-[14px] font-semibold leading-snug text-ink">{t(key)}</p>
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
