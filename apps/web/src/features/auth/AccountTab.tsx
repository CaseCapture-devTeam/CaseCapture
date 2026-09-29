import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BadgeCheck, LogOut, MailWarning } from 'lucide-react';
import { Badge, Button, Card, SectionTitle } from '@/ui/primitives';
import { useSession } from './session';
import { useResendVerification } from './useResendVerification';
import { LogoutDialog } from './LogoutDialog';

/** Settings → Account: who is signed in, email status, and log out. */
export function AccountTab() {
  const { t } = useTranslation();
  const user = useSession((s) => s.user);
  const online = useSession((s) => s.online);
  const { resend, busy } = useResendVerification();
  const [logoutOpen, setLogoutOpen] = useState(false);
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
            </div>
          </Row>
          <Row label={t('account.phone')}>
            <span dir="ltr" className="tnum">
              {user.phone}
            </span>
          </Row>
        </dl>
      </Card>

      <Card className="p-4 sm:p-5">
        <Button variant="secondary" icon={<LogOut className="size-4" />} onClick={() => setLogoutOpen(true)} className="w-full sm:w-auto">
          {t('account.logout')}
        </Button>
      </Card>

      <LogoutDialog open={logoutOpen} onOpenChange={setLogoutOpen} />
    </div>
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
