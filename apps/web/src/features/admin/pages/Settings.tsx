import type { ReactNode } from 'react';
import { NavLink, Navigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CreditCard, FileText, Gauge, LifeBuoy, ToggleRight, UserPlus, Wrench, type LucideIcon } from 'lucide-react';
import { PageHeader, cx } from '@/ui/primitives';
import { adminApi } from '../api';
import { can, useAdmin } from '../access';
import { ErrorState, LoadingBlock } from '../ui/States';
import { useLoader } from '../ui/hooks';
import { FeaturesGroup, LegalGroup, MaintenanceGroup, PaymentsGroup, RegistrationGroup, SupportGroup, TrialGroup } from './settings/groups';

/** The screens the owner sees (the `trial` screen saves two server groups: free trial and counting rules). */
const GROUPS = ['payments', 'trial', 'features', 'registration', 'support', 'legal', 'maintenance'] as const;
type UiGroup = (typeof GROUPS)[number];
const ICONS: Record<UiGroup, LucideIcon> = { payments: CreditCard, trial: Gauge, features: ToggleRight, registration: UserPlus, support: LifeBuoy, legal: FileText, maintenance: Wrench };

export default function Settings() {
  const { t } = useTranslation();
  const { group } = useParams();
  const permissions = useAdmin((s) => s.me?.permissions);
  const canEdit = can(permissions, 'settings.edit');
  const { data, error, loading, reload, setData } = useLoader(() => adminApi.settings.getForPage(), []);
  // A role that may only look at the feature switches (the Developer) gets nothing else from the server: one screen, read-only.
  const restricted = !can(permissions, 'settings.view') || (!!data && 'restricted' in data);
  const shown: readonly UiGroup[] = restricted ? ['features'] : GROUPS;

  // Pay-as-you-go lives next to the monthly plans, as the second track of Plans & packs.
  if (group === 'credits') return <Navigate to="/admin/plans?track=wallet" replace />;
  if (group === 'engagement') return <Navigate to="/admin/plans?track=engagement" replace />;
  if (!group || !(GROUPS as readonly string[]).includes(group) || (restricted && group !== 'features')) return <Navigate to={restricted ? '/admin/settings/features' : '/admin/settings/payments'} replace />;
  const active = group as UiGroup;

  let body: ReactNode;
  if (error && !data) body = <ErrorState error={error} onRetry={() => void reload()} />;
  else if (!data) body = <LoadingBlock rows={3} />;
  else if ('restricted' in data) {
    body = (
      <div key="features">
        <FeaturesGroup settings={data} onSaved={() => undefined} canEdit={false} />
      </div>
    );
  } else {
    const props = { settings: data, onSaved: setData, canEdit };
    // Key by group so switching screens starts each one from the saved values.
    body = (
      <div key={active}>
        {active === 'payments' && <PaymentsGroup {...props} />}
        {active === 'trial' && <TrialGroup {...props} />}
        {active === 'features' && <FeaturesGroup {...props} />}
        {active === 'registration' && <RegistrationGroup {...props} />}
        {active === 'support' && <SupportGroup {...props} />}
        {active === 'legal' && <LegalGroup {...props} />}
        {active === 'maintenance' && <MaintenanceGroup {...props} />}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title={t('console.settings.title')} subtitle={t('console.settings.subtitle')} />
      {loading && data && <span className="sr-only" role="status">{t('common.loading')}</span>}

      <div className="lg:grid lg:grid-cols-[220px_minmax(0,1fr)] lg:items-start lg:gap-8">
        <nav aria-label={t('console.settings.title')} className="no-scrollbar -mx-4 mb-5 flex gap-1.5 overflow-x-auto px-4 lg:sticky lg:top-20 lg:m-0 lg:flex-col lg:overflow-visible lg:p-0">
          {shown.map((g) => {
            const Icon = ICONS[g];
            return (
              <NavLink
                key={g}
                to={`/admin/settings/${g}`}
                replace
                className={({ isActive }) =>
                  cx(
                    'inline-flex h-10 shrink-0 items-center gap-2 rounded-full px-4 text-[13.5px] font-semibold transition-colors duration-150 pointer-coarse:h-11 lg:h-11 lg:rounded-xl lg:px-3.5 lg:text-[14.5px]',
                    isActive ? 'bg-accent text-on-accent lg:bg-accent-soft lg:text-accent-text' : 'bg-surface-2 text-ink-2 hover:text-ink lg:bg-transparent lg:hover:bg-surface-2',
                  )
                }
              >
                <Icon className="size-4 lg:size-[18px]" aria-hidden />
                {t(`console.settings.group.${g}`)}
              </NavLink>
            );
          })}
        </nav>
        <div className="min-w-0">{body}</div>
      </div>
    </div>
  );
}
