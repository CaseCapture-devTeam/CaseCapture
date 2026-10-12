import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { LEVEL_IDS } from '@casecapture/shared';
import { kvGet, kvSet } from '@/storage/db';
import { useAppConfig } from '@/features/appconfig/store';
import { celebrate, markLevelCelebrated } from '@/features/engagement/celebrate';
import { haptic } from '@/features/engagement/haptics';
import { InviteDialogHost } from '@/features/referral/InviteDialogHost';
import { openInviteDialog } from '@/features/referral/inviteDialogStore';
import { useInviteOffer } from '@/features/referral/useInviteOffer';
import { GiftRow } from './GiftRow';
import { HeroAction } from './HeroAction';
import type { LevelModel } from './heroModel';
import type { UnseenGifts } from './rewardSignals';

/** Follows the account (a synced preference, see `features/prefs/flags.ts`): the level the dentist was last shown, so a higher one is a moment. */
export const LEVEL_SEEN_KEY = 'hero.levelSeen';

/** How high a level is: its place in the owner's tiers (they run from the fewest cases up), else the natural order of the level ids. */
function rankIn(tiers: readonly { id: string }[] | undefined, id: string | null | undefined): number {
  if (!id) return -1;
  const i = tiers?.findIndex((t) => t.id === id) ?? -1;
  return i >= 0 ? i : LEVEL_IDS.indexOf(id as (typeof LEVEL_IDS)[number]);
}

/** Levels already ticked this session (one tick per level, however often the box mounts). */
const ticked = new Set<string>();

export interface LevelUp {
  id: string;
  name: string;
  /** "Got it": the level counts as seen and the moment goes. */
  dismiss: () => void;
}

/**
 * The level-up moment: true while the dentist's level is higher than the one last shown on this device (kv `hero.levelSeen`). The first look on a device only
 * notes where the dentist stands (nothing to celebrate), and a lower level (the owner removed one) is noted quietly. When the moment shows: the confetti
 * (`celebrate('level')`, skipped under reduced motion and when celebrations are off; also de-duplicated with the notification's own celebration) and one
 * haptic tick (off under reduced motion). Returns null otherwise.
 */
export function useLevelUp(level: LevelModel | null): LevelUp | null {
  const seen = useLiveQuery(() => kvGet<string | null>(LEVEL_SEEN_KEY, null), [], undefined);
  const tiers = useAppConfig((s) => s.config?.engagement?.levels?.tiers);
  const id = level?.id ?? null;
  const up = id !== null && seen !== undefined && seen !== null && rankIn(tiers, seen) >= 0 && rankIn(tiers, id) > rankIn(tiers, seen);

  // The first look (or a level that is not higher) is only noted.
  useEffect(() => {
    if (id === null || seen === undefined) return;
    if (seen === null || rankIn(tiers, seen) < 0 || rankIn(tiers, id) < rankIn(tiers, seen)) void kvSet(LEVEL_SEEN_KEY, id).catch(() => undefined);
  }, [id, seen, tiers]);

  const fired = useRef<string | null>(null);
  useEffect(() => {
    if (!up || id === null || fired.current === id) return;
    fired.current = id;
    if (markLevelCelebrated(id)) void celebrate('level');
    if (!ticked.has(id)) {
      ticked.add(id);
      haptic('tick');
    }
  }, [up, id]);

  if (!up || !level) return null;
  return { id: level.id, name: level.name, dismiss: () => void kvSet(LEVEL_SEEN_KEY, level.id).catch(() => undefined) };
}

/**
 * The level-up panel inside the rewards box ("You reached Silver", the gift, Got it); see `GiftRow`. When invites are on, an Invite button sits beside
 * Got it (which stays the primary action): a level-up is a happy moment to tell a colleague. It opens the shared invite pop-up; it is just "Invite +2"
 * (the owner's number, like the chip on a phone), because the pop-up is where it says WHEN the inviter's cases arrive.
 */
export function LevelUpMoment({ levelUp, gifts, onGotIt }: { levelUp: LevelUp; gifts: UnseenGifts; onGotIt: () => void }) {
  return <GiftRow gifts={gifts} onGotIt={onGotIt} levelUp={{ id: levelUp.id, name: levelUp.name }} secondary={<LevelUpInvite />} />;
}

function LevelUpInvite() {
  const { t } = useTranslation();
  const offer = useInviteOffer();
  if (!offer) return null;
  const name = offer.credits > 0 ? t('invite.headline', { count: offer.credits }) : t('invite.title');
  return (
    <>
      <HeroAction tone="onGold" testId="level-up-invite" ariaLabel={name} haspopup onClick={openInviteDialog}>
        {offer.credits > 0 ? t('invite.chipMini', { count: offer.credits }) : t('invite.chipMiniPlain')}
      </HeroAction>
      <InviteDialogHost data={offer.data} />
    </>
  );
}
