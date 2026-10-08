import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import { Bell, Smartphone } from 'lucide-react';
import { Button } from '@/ui/primitives';
import { Dialog } from '@/ui/overlays';
import { InstallStepsDialog } from '@/features/install/InstallStepsDialog';
import { CHECK_EVERY_MS, CLOSE_ANIMATION_MS, anotherDialogOpen, isQuietPath } from '@/features/drive/WelcomeOffer';
import { usePushCardDismissed } from './PushCard';
import { usePush } from './store';

/** How long the first look at this phone (a phone that already allowed notifications turns them on by itself) may take before the offer decides without it. */
export const LOOK_WAIT_MS = 3000;

/**
 * The first-run offer of phone notifications: the LAST step of the welcome questions ("Tell us about your practice"). The parent mounts it only after those
 * questions were answered or skipped, so a dentist who arrives already past the welcome never sees it pop up later (the Home card covers them).
 *
 * It asks nothing of the phone by itself: the browser's own question comes only from the tap on "Turn on notifications". "Not now" (or closing it) is remembered the
 * same way as on the Home card (30 days). It ends at once, without showing anything, where it would not help: the browser cannot do notifications, blocked them, or
 * this phone is already on. On an iPhone in Safari it explains the Home Screen step first (the same wording and steps as the card). It waits, without ever stacking, for
 * the story page or the editor to be left and for any other dialog to close.
 */
export function PushWelcomeOffer({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  const state = usePush((s) => s.state);
  const checked = usePush((s) => s.checked);
  const turnOn = usePush((s) => s.turnOn);
  const { dismissed, dismiss } = usePushCardDismissed();
  const path = useLocation().pathname;
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const [steps, setSteps] = useState(false);
  const [waited, setWaited] = useState(false);
  const finished = useRef(false);

  const finish = useCallback(
    (animate: boolean) => {
      if (finished.current) return;
      finished.current = true;
      // A dialog that was shown fades out first; one that never opened ends at once.
      if (animate) window.setTimeout(onDone, CLOSE_ANIMATION_MS);
      else onDone();
    },
    [onDone],
  );

  useEffect(() => {
    const id = window.setTimeout(() => setWaited(true), LOOK_WAIT_MS);
    return () => window.clearTimeout(id);
  }, []);

  const install = state === 'needs-install';
  // Worth asking only while the phone could be turned on (or needs the Home Screen first) and the dentist did not already say "Not now".
  const askable = (state === 'off' || install) && dismissed === false;
  // Where it cannot help, it ends without a word: unsupported, blocked, already on, or "Not now" within the last 30 days.
  const pointless = state === 'unsupported' || state === 'blocked' || state === 'on' || dismissed === true;
  useEffect(() => {
    if (pointless && !open) finish(false);
  }, [pointless, open, finish]);

  const decided = checked || waited;
  const quiet = isQuietPath(path);
  useEffect(() => {
    if (!askable || !decided || open || quiet) return;
    const id = window.setInterval(() => {
      if (!anotherDialogOpen()) setOpen(true);
    }, CHECK_EVERY_MS);
    return () => window.clearInterval(id);
  }, [askable, decided, open, quiet]);

  const notNow = () => {
    if (asking) return;
    setOpen(false);
    dismiss();
    finish(true);
  };

  const go = async () => {
    setAsking(true);
    // The browser's own question comes straight from this tap.
    await turnOn();
    setAsking(false);
    setOpen(false);
    finish(true);
  };

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(o) => !o && !asking && notNow()}
        title={
          <span className="inline-flex items-center gap-2">
            {install ? <Smartphone className="size-5 text-accent-text" aria-hidden /> : <Bell className="size-5 text-accent-text" aria-hidden />}
            {install ? t('push.card.installTitle') : t('push.card.title')}
          </span>
        }
        description={install ? t('push.card.installBody') : t('push.card.body')}
        size="sm"
        footer={
          <>
            <Button variant="ghost" disabled={asking} onClick={notNow} data-testid="push-welcome-later">
              {t('push.card.notNow')}
            </Button>
            {install ? (
              <Button variant="primary" onClick={() => setSteps(true)} data-testid="push-welcome-install">
                {t('push.card.installCta')}
              </Button>
            ) : (
              <Button variant="primary" loading={asking} icon={<Bell className="size-4" aria-hidden />} onClick={() => void go()} data-testid="push-welcome-on">
                {t('push.card.turnOn')}
              </Button>
            )}
          </>
        }
      >
        <p className="pt-2 text-[12.5px] leading-snug text-ink-3" data-testid="push-welcome-privacy">
          {t('push.privacy')}
        </p>
      </Dialog>
      {install && <InstallStepsDialog open={steps} onOpenChange={setSteps} />}
    </>
  );
}
