import type { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAppConfig, useGlobalFeatures } from '@/features/appconfig/store';

/**
 * Every signed-in team route sits inside this. While the owner's `teams` switch is off (the default) the route does not exist for anyone:
 * the address goes back to the case list and none of the team code is fetched (the pages are lazy, and this small gate is all that is loaded).
 *
 * Until the owner's switches are KNOWN (the first answer, or the one remembered from last time, has not arrived yet) the switch reads "off" only because
 * nothing was loaded: a bell or a phone notification that opens a shared case straight after the app starts must wait a moment, not be sent to the list.
 */
export function TeamRoute({ children }: { children: ReactNode }) {
  const on = useGlobalFeatures().teams;
  const known = useAppConfig((s) => s.loaded || s.config !== null);
  const { t } = useTranslation();
  if (on) return <>{children}</>;
  if (!known) {
    return (
      <div role="status" aria-busy aria-label={t('common.loading')} className="mx-auto flex w-full max-w-3xl flex-col gap-3 px-4 py-8" data-team-loading>
        <div aria-hidden className="h-6 w-48 animate-pulse rounded-lg bg-surface-2 motion-reduce:animate-none" />
        <div aria-hidden className="h-24 animate-pulse rounded-lg bg-surface-2 motion-reduce:animate-none" />
      </div>
    );
  }
  return <Navigate to="/cases" replace />;
}
