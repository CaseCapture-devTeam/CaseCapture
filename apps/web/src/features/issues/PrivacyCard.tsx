import { useTranslation } from 'react-i18next';
import { ShieldCheck } from 'lucide-react';
import { useSettings } from '@/app/stores';
import { Card, SectionTitle, Switch } from '@/ui/primitives';

/**
 * Settings > Data > Privacy: the one switch for the app's problem reports ("Send problem reports", on by default, a synced preference). Says in plain words what goes and what never does.
 * When it is off nothing is collected, not even on this device; the dentist's own "Report a problem" still works.
 */
export function IssuePrivacyCard() {
  const { t } = useTranslation();
  const on = useSettings((s) => s.issueReports);
  return (
    <Card as="section" className="p-4 sm:p-5" aria-labelledby="issue-privacy-title" data-testid="settings-issue-reports">
      <SectionTitle title={<span id="issue-privacy-title">{t('issues.privacy.title')}</span>} />
      <div className="flex flex-col gap-3">
        <Switch id="issue-reports-switch" checked={on} onChange={(v) => useSettings.getState().patch({ issueReports: v })} label={t('issues.privacy.switchLabel')} />
        <p className="text-[13.5px] leading-relaxed text-ink-2">{t('issues.privacy.hint')}</p>
        <p className="flex items-start gap-1.5 text-[12.5px] leading-relaxed text-ink-3">
          <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-ok" aria-hidden />
          {t('issues.privacy.never')}
        </p>
        <p className="text-[12.5px] leading-snug text-ink-3" role="status" aria-live="polite" data-state={on ? 'on' : 'off'}>
          {on ? t('issues.privacy.on') : t('issues.privacy.off')}
        </p>
      </div>
    </Card>
  );
}
