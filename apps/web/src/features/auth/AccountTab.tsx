import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { BadgeCheck, ChevronRight, Crown, LogOut, MailWarning } from 'lucide-react';
import { Badge, Button, Card, SectionTitle } from '@/ui/primitives';
import { ProfileCard } from '@/features/profile/ProfileCard';
import { HelpCard } from '@/features/appconfig/HelpCard';
import { ChangeEmailDialog } from './ChangeEmailDialog';
import { useSession } from './session';
import { useResendVerification } from './useResendVerification';
import { useLogout } from './useLogout';

/** Settings → Account: who is signed in, email status, and log out. */
export function AccountTab() {
  const { t } = useTranslation();
  const user = useSession((s) => s.user);
  const online = useSession((s) => s.online);
  const claims = useSession((s) => s.licence);
  const { resend, busy } = useResendVerification();
  const logout = useLogout();
  const [changingEmail, setChangingEmail] = useState(false);
  if (!user) return null;

  return (
    <div className="flex flex-col gap-5">
      <Card className="p-4 sm:p-5">
        <SectionTitle title={t('account.title')} subtitle={t('account.subtitle')} />
        <dl className="flex flex-col divide-y divide-line">
          <Row label={t('account.name')}>{user.name}</Row>
          <Row label={t('account.email')}>
            <span dir="ltr" className="break-all">
              {user.email}
            </span>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {user.emailVerified ? (
                <Badge tone="ok">
                  <BadgeCheck className="size-3.5" aria-hidden />
                  {t('account.verified')}
                </Badge>
              ) : (
                <>
                  <Badge tone="warn">
                    <MailWarning className="size-3.5" aria-hidden />
                    {t('account.notVerified')}
                  </Badge>
                  <Button size="sm" variant="secondary" loading={busy} disabled={!online} onClick={() => void resend()}>
                    {t('account.resend')}
                  </Button>
                </>
              )}
              <Button size="sm" variant="secondary" aria-label={t('emailChange.changeLabel')} onClick={() => setChangingEmail(true)}>
                {t('emailChange.change')}
              </Button>
            </div>
          </Row>
          <Row label={t('account.phone')}>
            <span dir="ltr" className="tnum">
              {user.phone}
            </span>
          </Row>
        </dl>
      </Card>

      <Card className="divide-y divide-line overflow-hidden">
        <NavRow
          to="/subscription"
          icon={<Crown className="size-5" aria-hidden />}
          title={t('account.planRow')}
          subtitle={claims && !claims.quota?.isTrial ? claims.plan.name : t('subscription.trial')}
        />
      </Card>

      <ChangeEmailDialog open={changingEmail} onOpenChange={setChangingEmail} />

      <ProfileCard />

      <HelpCard />

      <Card className="p-4 sm:p-5">
        <Button variant="secondary" icon={<LogOut className="size-4" />} onClick={logout} className="w-full sm:w-auto">
          {t('account.logout')}
        </Button>
      </Card>
    </div>
  );
}

/** A whole-row link to another screen (44px+ touch target, arrow flips in Arabic). */
function NavRow({ to, icon, title, subtitle }: { to: string; icon: React.ReactNode; title: string; subtitle: string }) {
  return (
    <Link to={to} className="flex min-h-16 items-center gap-3.5 px-4 py-3 transition-colors duration-150 hover:bg-surface-2 sm:px-5">
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-text">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold text-ink">{title}</span>
        <span className="block truncate text-[13px] text-ink-3">{subtitle}</span>
      </span>
      <ChevronRight className="size-5 shrink-0 text-ink-3 rtl:rotate-180" aria-hidden />
    </Link>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1 py-3 first:pt-0 last:pb-0 sm:grid-cols-[9rem_1fr] sm:gap-4">
      <dt className="text-[13px] font-semibold text-ink-3">{label}</dt>
      <dd className="min-w-0 text-[15px] font-medium text-ink">{children}</dd>
    </div>
  );
}
