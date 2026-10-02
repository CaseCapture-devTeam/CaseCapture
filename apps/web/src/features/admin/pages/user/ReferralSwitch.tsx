import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Switch } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { adminApi } from '../../api';
import { errorText } from '../../errors';

/**
 * "Allow this dentist to invite colleagues" on a dentist's page. Saves at once (the server writes it to the audit log like the other
 * actions on this page). Switched off = the dentist's invite card is hidden, new sign-ups with their link are not linked to them,
 * and they get no gift for invites still waiting. Without `users.edit` it shows the state but cannot be changed.
 */
export function ReferralSwitch({ userId, blocked, canEdit, onChanged }: { userId: string; blocked: boolean; canEdit: boolean; onChanged: (blocked: boolean) => void }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex min-h-11 flex-wrap items-center gap-x-3">
      <Switch
        id="referral-allowed"
        checked={!blocked}
        disabled={!canEdit || busy}
        label={t('console.userDetail.allowInvites')}
        onChange={(allowed) => {
          setBusy(true);
          adminApi.users
            .setReferralBlocked(userId, !allowed)
            .then((r) => {
              onChanged(r.blocked);
              toast(r.blocked ? t('console.userDetail.invitesStopped') : t('console.userDetail.invitesAllowed'), { tone: 'ok' });
            })
            .catch((e) => toast(errorText(t, e), { tone: 'error' }))
            .finally(() => setBusy(false));
        }}
      />
      {blocked && <span className="text-[12.5px] text-ink-3">{t('console.userDetail.invitesStoppedHelp')}</span>}
    </div>
  );
}
