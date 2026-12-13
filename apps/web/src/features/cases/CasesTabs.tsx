import { useTranslation } from 'react-i18next';
import { FolderOpen, LayoutTemplate, Users } from 'lucide-react';
import { PageTabs } from '@/ui/PageTabs';
import { TEMPLATES_ROUTE } from '@/features/templates/links';
import { useGlobalFeatures } from '@/features/appconfig/store';
import { SHARED_ROUTE } from '@/features/team/links';
import { readDiagnoseProto } from '@/app/diagnoseProto';
import { pt } from '@/lib/protoText';
import { useDebouncedLiveQuery } from '@/lib/liveQuery';
import { db } from '@/storage/db';
import { isSample } from '@/features/sample/flag';

/** "Cases · My templates · Shared with me": the tabs of the Cases page (the case list, the dentist's own specialty templates, and, with the team switch on, cases shared by colleagues). */
export function CasesTabs({ className }: { className?: string }) {
  const { t } = useTranslation();
  // "Shared with me" exists only while the owner's team switch is on (it is off by default).
  const teams = useGlobalFeatures().teams;
  // PROTOTYPE (new design): short names, so the three tabs fit a phone without a cut word
  const short = !!readDiagnoseProto();
  // PROTOTYPE (new design, owner 2026-11-28): how many cases, said where the cases are: a count on the Cases tab (no sample case, no trash)
  const count = useDebouncedLiveQuery(['cases'], async () => (short ? (await db.cases.toArray()).filter((c) => !c.deletedAt && !isSample(c)).length : 0));
  return (
    <PageTabs
      label={t('casesTabs.label')}
      className={className}
      tabs={[
        {
          to: '/cases',
          end: true,
          icon: <FolderOpen />,
          label:
            short && count ? (
              <>
                {t('nav.cases')}
                <span data-testid="cases-tab-count" className="ms-0.5 grid min-w-6 place-items-center rounded-full bg-surface-2 px-1.5 text-[12px] font-bold leading-5 tabular-nums text-ink-2">
                  {count}
                </span>
              </>
            ) : (
              t('nav.cases')
            ),
        },
        // Opens the page even when templates are locked for this dentist: the page itself shows the lock card (features/templates/access.ts).
        { to: TEMPLATES_ROUTE, icon: <LayoutTemplate />, label: short ? pt('Templates', 'القوالب') : t('nav.myTemplates') },
        ...(teams ? [{ to: SHARED_ROUTE, icon: <Users />, label: short ? pt('Shared', 'المشتركة') : t('team.tab') }] : []),
      ]}
    />
  );
}
