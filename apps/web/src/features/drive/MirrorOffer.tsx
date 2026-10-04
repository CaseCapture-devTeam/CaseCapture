import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import { CloudDownload, CloudUpload } from 'lucide-react';
import { Button } from '@/ui/primitives';
import { Dialog, toast } from '@/ui/overlays';
import { useSession } from '@/features/auth/session';
import { accountUsesDrive, driveHint } from './account';
import { useDriveAvailable } from './available';
import { recordDismissal, recordMirror, shouldShowMirrorOffer, useOfferState } from './offer';
import { useDrive } from './store';
import { CHECK_EVERY_MS, anotherDialogOpen, isQuietPath } from './WelcomeOffer';

/** Keeps an e-mail address together inside a right-to-left sentence (Unicode "isolate" marks around it). */
const isolate = (text: string): string => `\u2068${text}\u2069`;

/**
 * "Your cases are in your Google Drive": the account already backs up to Google Drive (it was connected on another device), and this device has not
 * connected yet. One question, once per device, with one tap to connect; the cases then come in without another question.
 * Like the welcome offer it never stacks: it waits for the story page or the editor to be left and for any other dialog to close. Showing it also
 * counts as the welcome offer, so the dentist is never asked twice. "Not now" is an ordinary dismissal (shared 14-day pause, never again after 3).
 * A dentist who disconnected here by hand is not asked again (the disconnect marks this device, see `disconnectDrive`).
 */
export function MirrorOffer() {
  const { t } = useTranslation();
  const available = useDriveAvailable();
  const ready = useDrive((s) => s.ready);
  const status = useDrive((s) => s.status);
  const connect = useDrive((s) => s.connect);
  const offer = useOfferState();
  const user = useSession((s) => s.user);
  const path = useLocation().pathname;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const usesDrive = accountUsesDrive(user);
  const hint = driveHint(user);
  const eligible = !!offer && ready && shouldShowMirrorOffer({ available, ready, status, state: offer, now: Date.now(), accountUsesDrive: usesDrive });
  const quiet = isQuietPath(path);

  useEffect(() => {
    if (!eligible || open || quiet) return;
    const id = window.setInterval(() => {
      if (anotherDialogOpen()) return;
      // Asked now: never again on this device (and the welcome offer is done too).
      void recordMirror(false).catch(() => undefined);
      setOpen(true);
    }, CHECK_EVERY_MS);
    return () => window.clearInterval(id);
  }, [eligible, open, quiet]);

  const notNow = () => {
    if (busy) return;
    setOpen(false);
    void recordDismissal().catch(() => undefined);
  };

  const go = async () => {
    setBusy(true);
    try {
      await connect(undefined, { intent: 'mirror' }); // leaves for Google (with the account pre-selected); the dentist comes back to this page
    } catch {
      toast(t('drive.connectFailed'), { tone: 'error' });
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && notNow()}
      title={t('drive.mirror.title')}
      description={hint ? t('drive.mirror.body', { email: isolate(hint) }) : t('drive.mirror.bodyNoEmail')}
      size="sm"
      footer={
        <>
          <Button variant="ghost" size="lg" disabled={busy} onClick={notNow} data-drive-mirror-not-now>
            {t('drive.mirror.notNow')}
          </Button>
          <Button variant="primary" size="lg" loading={busy} icon={!busy ? <CloudUpload className="size-5" aria-hidden /> : undefined} onClick={() => void go()} data-drive-mirror-connect>
            {t('drive.mirror.connect')}
          </Button>
        </>
      }
    >
      <div className="flex justify-center pt-2" data-drive-mirror>
        <span className="grid size-14 place-items-center rounded-2xl bg-accent-soft text-accent-text">
          <CloudDownload className="size-7" aria-hidden />
        </span>
      </div>
    </Dialog>
  );
}
