import { useTranslation } from 'react-i18next';
import { FolderOpen, LayoutTemplate } from 'lucide-react';
import { PageTabs } from '@/ui/PageTabs';
import { TEMPLATES_ROUTE } from '@/features/templates/links';

/** "Cases · My templates": the two tabs of the Cases page (the case list and the dentist's own specialty templates). */
export function CasesTabs({ className }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <PageTabs
      label={t('casesTabs.label')}
      className={className}
      tabs={[
        { to: '/cases', end: true, icon: <FolderOpen />, label: t('nav.cases') },
        // Opens the page even when templates are locked for this dentist: the page itself shows the lock card (features/templates/access.ts).
        { to: TEMPLATES_ROUTE, icon: <LayoutTemplate />, label: t('nav.myTemplates') },
      ]}
    />
  );
}
