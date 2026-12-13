import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CircleCheck, CircleHelp, CopyCheck, LoaderCircle, ShieldCheck, TriangleAlert } from 'lucide-react';
import { Button } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { driveAuth } from './auth';
import { runDriveSelfCheck, selfCheckText, type AssumptionId, type SelfCheckLine, type SelfCheckReport } from './selfCheck';

/**
 * Settings > Data > Google Drive > "Check Google Drive": a few minutes of questions to the real Drive, in one temporary folder that is
 * deleted afterwards. Plain pass / difference per question; the full report (with the app version) can be copied and sent to support.
 */
export function DriveSelfCheck({ disabled }: { disabled?: boolean }) {
  const { t } = useTranslation();
  const [running, setRunning] = useState(false);
  const [lines, setLines] = useState<SelfCheckLine[]>([]);
  const [report, setReport] = useState<SelfCheckReport | null>(null);

  const run = async () => {
    setRunning(true);
    setLines([]);
    setReport(null);
    const version = (import.meta.env.VITE_APP_VERSION as string | undefined) ?? '0.0.0';
    try {
      const r = await runDriveSelfCheck({ getToken: () => driveAuth.getAccessToken(), appVersion: version, onLine: (l) => setLines((prev) => [...prev, l]) });
      setReport(r);
    } finally {
      setRunning(false);
    }
  };

  const copy = async () => {
    if (!report) return;
    try {
      await navigator.clipboard.writeText(selfCheckText(report));
      toast(t('drive.selfCheck.copied'), { tone: 'ok' });
    } catch {
      toast(t('drive.selfCheck.copyFailed'), { tone: 'error' });
    }
  };

  return (
    <div className="flex flex-col gap-2.5 border-t border-line pt-3" data-drive-selfcheck>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" icon={running ? <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> : <ShieldCheck className="size-4" aria-hidden />} disabled={disabled || running} onClick={() => void run()}>
          {running ? t('drive.selfCheck.running') : t('drive.selfCheck.run')}
        </Button>
        {report && (
          <Button variant="ghost" icon={<CopyCheck className="size-4" aria-hidden />} onClick={() => void copy()}>
            {t('drive.selfCheck.copy')}
          </Button>
        )}
      </div>
      <p className="text-[12.5px] leading-snug text-ink-3">{t('drive.selfCheck.explain')}</p>
      {lines.length > 0 && (
        <ul className="flex flex-col gap-1.5" aria-live="polite">
          {lines.map((l) => (
            <li key={l.id} className="flex items-start gap-2 text-[13px] leading-snug text-ink-2" data-selfcheck-line={l.id} data-ok={String(l.ok)}>
              {l.ok === true ? <CircleCheck className="mt-0.5 size-4 shrink-0 text-ok" aria-hidden /> : l.ok === false ? <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden /> : <CircleHelp className="mt-0.5 size-4 shrink-0 text-ink-3" aria-hidden />}
              <span>
                {t(`drive.selfCheck.item.${l.id satisfies AssumptionId}`)}
                <span className="sr-only"> {l.ok === true ? t('drive.selfCheck.ok') : l.ok === false ? t('drive.selfCheck.different') : t('drive.selfCheck.notTried')}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {report && (
        <p className="text-[12.5px] leading-snug text-ink-3" role="status">
          {report.stopped ? t('drive.selfCheck.stopped') : t('drive.selfCheck.finished')} {report.cleanedUp ? t('drive.selfCheck.cleaned') : t('drive.selfCheck.notCleaned')}
        </p>
      )}
    </div>
  );
}
