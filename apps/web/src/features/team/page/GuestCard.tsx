import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { CirclePlay, Plus, Sparkles, X } from 'lucide-react';
import { db, kvGet, kvSet } from '@/storage/db';
import { usePrefsSettled } from '@/features/prefs/sync';
import { useNewCase } from '@/features/cases/newCase';
import { Button, Card, IconButton } from '@/ui/primitives';

/** Remembered per dentist (each account has its own on-device database). */
export const GUEST_CARD_DISMISSED_KEY = 'team.guestCard.dismissed';

/**
 * Does this colleague have no case of their own on this device yet, and have they not put the card away? `null` while it is not known (nothing is shown
 * then), and also when the device database cannot be read (the card is a nicety, never worth a wrong "you have no cases").
 */
export function useGuestCardWanted(enabled: boolean): { wanted: boolean; dismiss: () => void } {
  const [state, setState] = useState<'unknown' | 'yes' | 'no'>('unknown');
  // Closed on another device: read it again when the account's first look has finished.
  const prefsSettled = usePrefsSettled((s) => s.settled);
  useEffect(() => {
    if (!enabled) return setState('no');
    let live = true;
    void (async () => {
      try {
        const [own, dismissed] = await Promise.all([db.cases.filter((c) => !c.deletedAt).count(), kvGet<boolean>(GUEST_CARD_DISMISSED_KEY, false)]);
        if (live) setState(own === 0 && !dismissed ? 'yes' : 'no');
      } catch {
        if (live) setState('no');
      }
    })();
    return () => {
      live = false;
    };
  }, [enabled, prefsSettled]);
  return {
    wanted: enabled && state === 'yes',
    dismiss: () => {
      setState('no');
      void kvSet(GUEST_CARD_DISMISSED_KEY, true).catch(() => undefined);
    },
  };
}

/**
 * At the bottom of the Overview for a colleague who has no case of their own yet: a friendly way to make one (and to see how the app works). Easy to put
 * away, and it stays away.
 */
export function GuestCard({ onDismiss }: { onDismiss: () => void }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const showNew = useNewCase((s) => s.show);
  return (
    <Card as="section" aria-labelledby="team-guest" className="relative p-4 sm:p-5" data-testid="team-guest-card">
      <IconButton label={t('team.page.guest.dismiss')} size="sm" className="absolute end-2 top-2" onClick={onDismiss} data-testid="team-guest-dismiss">
        <X className="size-[18px]" />
      </IconButton>
      <div className="flex items-start gap-3 pe-9">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-text">
          <Sparkles className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="team-guest" className="text-[15px] font-bold text-ink">
            {t('team.page.guest.title')}
          </h2>
          <p className="mt-1 text-[14px] leading-relaxed text-ink-2">{t('team.page.guest.body')}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={showNew} data-testid="team-guest-new">
              {t('team.page.guest.newCase')}
            </Button>
            <Button variant="ghost" icon={<CirclePlay className="size-4" />} onClick={() => nav('/how-it-works?part=1')} data-testid="team-guest-how">
              {t('team.page.guest.seeHow')}
            </Button>
          </div>
        </div>
      </div>
    </Card>
  );
}
