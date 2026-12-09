import type { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAppConfig, useGlobalFeatures } from '@/features/appconfig/store';

/**
 * The Patient feedback page sits inside this. While the owner has the patient page switched off the page does not exist for anyone (it is about what patients said on their pages): the address goes back to Home and the
 * menu line is not shown. Until the owner's switches are KNOWN a notification that opens the page straight after the app starts waits a moment instead of being sent away.
 */
export function FeedbackRoute({ children }: { children: ReactNode }) {
  const on = useGlobalFeatures().patientPage !== false;
  const known = useAppConfig((s) => s.loaded || s.config !== null);
  const { t } = useTranslation();
  if (on) return <>{children}</>;
  if (!known) {
    return (
      <div role="status" aria-busy aria-label={t('common.loading')} className="mx-auto flex w-full max-w-3xl flex-col gap-3 px-4 py-8" data-feedback-loading>
        <div aria-hidden className="h-6 w-48 animate-pulse rounded-lg bg-surface-2 motion-reduce:animate-none" />
        <div aria-hidden className="h-24 animate-pulse rounded-lg bg-surface-2 motion-reduce:animate-none" />
      </div>
    );
  }
  return <Navigate to="/" replace />;
}
