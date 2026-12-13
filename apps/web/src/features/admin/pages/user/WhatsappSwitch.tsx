import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Switch } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { adminApi } from '../../api';
import { errorText } from '../../errors';

/**
 * "Include this dentist in WhatsApp outreach lists" on a dentist's page. Saves at once and is written to the audit log like the other
 * actions on this page. Switched off = the dentist never appears on a WhatsApp list (they asked not to be contacted there). Without
 * `users.edit` it shows the state but cannot be changed.
 */
export function WhatsappSwitch({ userId, blocked, canEdit, onChanged }: { userId: string; blocked: boolean; canEdit: boolean; onChanged: (blocked: boolean) => void }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex min-h-11 flex-wrap items-center gap-x-3">
      <Switch
        id="whatsapp-allowed"
        checked={!blocked}
        disabled={!canEdit || busy}
        label={t('console.userDetail.allowWhatsapp')}
        onChange={(allowed) => {
          setBusy(true);
          adminApi.users
            .setWhatsappBlocked(userId, !allowed)
            .then((r) => {
              onChanged(r.blocked);
              toast(r.blocked ? t('console.userDetail.whatsappStopped') : t('console.userDetail.whatsappAllowed'), { tone: 'ok' });
            })
            .catch((e) => toast(errorText(t, e), { tone: 'error' }))
            .finally(() => setBusy(false));
        }}
      />
      {blocked && <span className="text-[12.5px] text-ink-3">{t('console.userDetail.whatsappStoppedHelp')}</span>}
    </div>
  );
}
