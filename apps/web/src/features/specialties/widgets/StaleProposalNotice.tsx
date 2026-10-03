/**
 * "You accepted X, but the records changed and the app now suggests Y." Shown on a proposal field (every schema tool, and the grade and
 * extent of the periodontal chart) whose accepted value no longer matches the suggestion. It is a plain visible notice with two
 * actions; the stored value never changes by itself: only a tap here changes anything.
 */
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Check } from 'lucide-react';
import { Button } from '@/ui/primitives';

export function StaleProposalNotice({ accepted, suggested, reason, onUse, onKeep }: { accepted: string; suggested: string; reason: string; onUse: () => void; onKeep: () => void }) {
  const { t } = useTranslation();
  return (
    <div role="alert" data-stale-proposal className="flex flex-col gap-2 rounded-lg border border-warn/50 bg-warn-soft px-3 py-2.5">
      <p className="flex items-start gap-2 text-[13px] font-semibold text-ink">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
        <span>{t('widgets.proposal.staleTitle', { value: accepted })}</span>
      </p>
      <p className="text-[13px] text-ink-2">{t('widgets.proposal.staleBody', { value: suggested, reason })}</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" className="min-h-11" icon={<Check className="size-4" />} onClick={onUse}>
          {t('widgets.proposal.useNew', { value: suggested })}
        </Button>
        <Button variant="ghost" size="sm" className="min-h-11" onClick={onKeep}>
          {t('widgets.proposal.keepMine')}
        </Button>
      </div>
    </div>
  );
}
