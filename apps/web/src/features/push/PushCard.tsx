import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Bell, CircleCheck, Smartphone } from 'lucide-react';
import { kvGet, kvSet } from '@/storage/db';
import { usePrefsSettled } from '@/features/prefs/sync';
import { InstallStepsDialog } from '@/features/install/InstallStepsDialog';
import { Button, Card, cx } from '@/ui/primitives';
import { usePush } from './store';

/** Remembered per dentist (each account has its own on-device database): when (ms since 1970) the dentist said "Not now". */
export const PUSH_CARD_DISMISSED_KEY = 'push.card.dismissed';
/** "Not now" is respected this long; if the phone is still not on after that, the card may come back once more. */
export const PUSH_CARD_RETURN_MS = 30 * 24 * 60 * 60 * 1000;
/** How long the one-line "Notifications are on" stays before the card goes away. */
export const PUSH_CARD_DONE_MS = 3500;

/** Is a "Not now" from `at` still in force? (Never said = not in force.) */
export function dismissalHolds(at: unknown, now: number): boolean {
  return typeof at === 'number' && at > 0 && now - at < PUSH_CARD_RETURN_MS;
}

/** `null` until the saved answer is read (nothing is shown then); a database that cannot be read counts as "not dismissed" only after the read failed once, never as a flash. */
export function usePushCardDismissed(): { dismissed: boolean | null; dismiss: () => void } {
  const [dismissed, setDismissed] = useState<boolean | null>(null);
  // "Not now" on another device reaches this one with the account's first look (and later ones): read it again when that look has finished.
  const prefsSettled = usePrefsSettled((s) => s.settled);
  useEffect(() => {
    let live = true;
    void kvGet<number | boolean>(PUSH_CARD_DISMISSED_KEY, 0)
      .then((at) => live && setDismissed(dismissalHolds(at, Date.now())))
      .catch(() => live && setDismissed(false));
    return () => {
      live = false;
    };
  }, [prefsSettled]);
  return {
    dismissed,
    dismiss: () => {
      setDismissed(true);
      void kvSet(PUSH_CARD_DISMISSED_KEY, Date.now()).catch(() => undefined);
    },
  };
}

/**
 * The friendly ask for phone notifications, shown to EVERY signed-in dentist: on Home (near the top for a new dentist, among the other cards for the rest), on the
 * team page and in the "Team on this case" dialog. Together with the last step of the first-run questions (PushWelcomeOffer) and the Settings switch it is the only
 * place the browser's own permission question is ever triggered from, and only by the tap on "Turn on notifications": never out of nowhere.
 * Shown only while the phone could be turned on (or needs the app on the Home Screen first) and "Not now" was not tapped in the last 30 days.
 * Once the phone is on, a one-line confirmation shows for a moment and the card goes away. A blocked browser shows nothing here (Settings explains).
 */
export function PushCard({ className }: { className?: string }) {
  const { t } = useTranslation();
  const titleId = useId();
  const state = usePush((s) => s.state);
  const checked = usePush((s) => s.checked);
  const turnOn = usePush((s) => s.turnOn);
  const { dismissed, dismiss } = usePushCardDismissed();
  const [asking, setAsking] = useState(false);
  const [done, setDone] = useState(false);
  const [steps, setSteps] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);

  const start = async () => {
    setAsking(true);
    const ok = await turnOn();
    setAsking(false);
    if (!ok) return;
    setDone(true);
    timer.current = setTimeout(() => setDone(false), PUSH_CARD_DONE_MS);
  };

  if (done) {
    return (
      <Card className={cx('flex items-center gap-2.5 px-4 py-3', className)} data-testid="push-card-done" role="status">
        <CircleCheck className="size-5 shrink-0 text-ok" aria-hidden />
        <p className="text-[14px] font-semibold text-ink">{t('push.card.done')}</p>
      </Card>
    );
  }

  const install = state === 'needs-install';
  const wanted = checked && (state === 'off' || install) && dismissed === false;
  if (!wanted && !asking) return null;

  return (
    <>
      <Card as="section" aria-labelledby={titleId} className={cx('p-4 sm:p-5', className)} data-testid="push-card">
        <div className="flex items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-text">
            {install ? <Smartphone className="size-5" aria-hidden /> : <Bell className="size-5" aria-hidden />}
          </span>
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-[15px] font-bold text-ink">
              {install ? t('push.card.installTitle') : t('push.card.title')}
            </h2>
            <p className="mt-1 text-[14px] leading-relaxed text-ink-2">{install ? t('push.card.installBody') : t('push.card.body')}</p>
            <p className="mt-1.5 text-[12.5px] leading-snug text-ink-3" data-testid="push-card-privacy">
              {t('push.privacy')}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {install ? (
                <Button variant="primary" onClick={() => setSteps(true)} data-testid="push-card-install">
                  {t('push.card.installCta')}
                </Button>
              ) : (
                <Button variant="primary" loading={asking} icon={<Bell className="size-4" aria-hidden />} onClick={() => void start()} data-testid="push-card-on">
                  {t('push.card.turnOn')}
                </Button>
              )}
              <Button variant="ghost" disabled={asking} onClick={dismiss} data-testid="push-card-later">
                {t('push.card.notNow')}
              </Button>
            </div>
          </div>
        </div>
      </Card>
      {install && <InstallStepsDialog open={steps} onOpenChange={setSteps} />}
    </>
  );
}
