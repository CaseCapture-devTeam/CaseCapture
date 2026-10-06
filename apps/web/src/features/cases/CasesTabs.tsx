import { useTranslation } from 'react-i18next';
import { FolderOpen, LayoutTemplate, Users } from 'lucide-react';
import { PageTabs } from '@/ui/PageTabs';
import { TEMPLATES_ROUTE } from '@/features/templates/links';
import { useGlobalFeatures } from '@/features/appconfig/store';
import { SHARED_ROUTE } from '@/features/team/links';

/** "Cases · My templates · Shared with me": the tabs of the Cases page (the case list, the dentist's own specialty templates, and, with the team switch on, cases shared by colleagues). */
export function CasesTabs({ className }: { className?: string }) {
  const { t } = useTranslation();
  // "Shared with me" exists only while the owner's team switch is on (it is off by default).
  const teams = useGlobalFeatures().teams;
  return (
    <PageTabs
      label={t('casesTabs.label')}
      className={className}
      tabs={[
        { to: '/cases', end: true, icon: <FolderOpen />, label: t('nav.cases') },
        // Opens the page even when templates are locked for this dentist: the page itself shows the lock card (features/templates/access.ts).
        { to: TEMPLATES_ROUTE, icon: <LayoutTemplate />, label: t('nav.myTemplates') },
        ...(teams ? [{ to: SHARED_ROUTE, icon: <Users />, label: t('team.tab') }] : []),
      ]}
    />
  );
}
