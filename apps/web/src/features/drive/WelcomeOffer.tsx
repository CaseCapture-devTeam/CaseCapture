import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import { CloudUpload, MonitorSmartphone, ShieldCheck } from 'lucide-react';
import { Button } from '@/ui/primitives';
import { Dialog, toast } from '@/ui/overlays';
import { usePulse } from '@/features/pulse/store';
import { useAccountUsesDrive } from './account';
import { useDriveAvailable } from './available';
import { recordWelcome, shouldShowWelcomeOffer, useOfferState } from './offer';
import { useDrive } from './store';

/** Where the case editor is (any step of any case, but not the templates page): never an offer on top of someone's work. */
export const isEditorPath = (path: string): boolean => /^\/cases\/(?!templates(?:\/|$))[^/]+/.test(path);
/** Pages where nothing may pop up: the "How it works" story, the editor, and the page Google sends the dentist back to. */
export const isQuietPath = (path: string): boolean => path.startsWith('/how-it-works') || path.startsWith('/oauth/') || isEditorPath(path);

/** Is another dialog open right now (the welcome questions closing, a confirm question, a payment…)? */
export const anotherDialogOpen = (): boolean => typeof document !== 'undefined' && document.querySelector('[role="dialog"], [role="alertdialog"]') !== null;

export const CHECK_EVERY_MS = 500;
export const CLOSE_ANIMATION_MS = 300;

/**
 * The one-time offer to connect Google Drive, the second step of the welcome moment: it opens right after the "tell us about your
 * practice" questions were answered or skipped (the parent mounts this only then, so a dentist who arrives already past the
 * welcome never sees it pop up later; the Home and export offers cover them).
 * It waits, without ever stacking: for the story page or the editor to be left, and for any other dialog to close. It is shown
 * once per dentist on this device (remembered in their own database), only where Drive is available and not connected.
 */
export function DriveWelcomeOffer({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  const available = useDriveAvailable();
  const ready = useDrive((s) => s.ready);
  const status = useDrive((s) => s.status);
  const connect = useDrive((s) => s.connect);
  const offer = useOfferState();
  const usesDrive = useAccountUsesDrive();
  const casesElsewhere = usePulse((s) => s.casesElsewhere);
  const path = useLocation().pathname;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const finished = useRef(false);

  const finish = useCallback(() => {
    if (finished.current) return;
    finished.current = true;
    // The dialog fades out first.
    window.setTimeout(onDone, CLOSE_ANIMATION_MS);
  }, [onDone]);

  // Is it still worth asking? Once the connection has been looked up, an unavailable or connected Drive, or an offer made before, ends it.
  const known = ready && offer !== undefined && offer !== null;
  const eligible = known && shouldShowWelcomeOffer({ available, ready, status, state: offer, accountUsesDrive: usesDrive, casesElsewhere });
  useEffect(() => {
    if (known && !eligible && !open) finish();
  }, [known, eligible, open, finish]);

  const quiet = isQuietPath(path);
  useEffect(() => {
    if (!eligible || open || quiet) return;
    const id = window.setInterval(() => {
      if (!anotherDialogOpen()) setOpen(true);
    }, CHECK_EVERY_MS);
    return () => window.clearInterval(id);
  }, [eligible, open, quiet]);

  const notNow = () => {
    if (busy) return;
    setOpen(false);
    void recordWelcome(true).catch(() => undefined);
    finish();
  };

  const go = async () => {
    setBusy(true);
    try {
      await recordWelcome(false).catch(() => undefined);
      await connect(); // leaves for Google; the dentist comes back to this page
    } catch {
      toast(t('drive.connectFailed'), { tone: 'error' });
      setBusy(false);
    }
  };

  const points = [
    { icon: CloudUpload, text: t('drive.welcome.point1') },
    { icon: MonitorSmartphone, text: t('drive.welcome.point2') },
    { icon: ShieldCheck, text: t('drive.welcome.point3') },
  ];

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && notNow()}
      title={t('drive.welcome.title')}
      description={t('drive.welcome.description')}
      size="sm"
      footer={
        <>
          <Button variant="ghost" size="lg" disabled={busy} onClick={notNow} data-drive-welcome-not-now>
            {t('drive.welcome.notNow')}
          </Button>
          <Button variant="primary" size="lg" loading={busy} icon={!busy ? <CloudUpload className="size-5" aria-hidden /> : undefined} onClick={() => void go()} data-drive-welcome-connect>
            {t('drive.welcome.connect')}
          </Button>
        </>
      }
    >
      <ul className="flex flex-col gap-3 pt-2" data-drive-welcome>
        {points.map(({ icon: Icon, text }) => (
          <li key={text} className="flex items-start gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-text">
              <Icon className="size-5" aria-hidden />
            </span>
            <span className="min-w-0 pt-2 text-[14.5px] leading-snug text-ink-2">{text}</span>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
