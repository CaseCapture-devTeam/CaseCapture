import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSession } from '@/features/auth/session';
import { Button } from '@/ui/primitives';
import { confirmDialog, toast } from '@/ui/overlays';
import { useTeamStore } from './useTeam';

/**
 * "Stop sharing" for a case the dentist leads but whose shared copy this device does not hold (it was shared from another device): there is no invite
 * dialog to stop it from, so the locked card and the locked case page carry the button. It asks first; `onStopped` is how the screen reloads its list.
 */
export function StopRemoteButton({ teamCaseId, onStopped }: { teamCaseId: string; onStopped: () => void }) {
  const { t } = useTranslation();
  const store = useTeamStore();
  const online = useSession((s) => s.online);
  const [busy, setBusy] = useState(false);
  const stop = async () => {
    const ok = await confirmDialog({ title: t('team.list.stopTitle'), body: t('team.list.stopBody'), confirmLabel: t('team.list.stopConfirm'), danger: true });
    if (!ok) return;
    setBusy(true);
    try {
      await store.stopRemote(teamCaseId);
      toast(t('team.list.stopped'), { tone: 'ok' });
      onStopped();
    } catch {
      toast(t('team.list.stopFailed'), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col items-start gap-1.5">
      <Button variant="secondary" className="text-danger hover:text-danger" loading={busy} disabled={!online} onClick={() => void stop()} data-testid="team-stop-remote">
        {t('team.list.stopButton')}
      </Button>
      {!online && <p className="text-[12.5px] text-ink-3">{t('team.list.stopOffline')}</p>}
    </div>
  );
}
