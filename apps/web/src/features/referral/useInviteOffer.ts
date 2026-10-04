import type { ReferralDto } from '@casecapture/shared';
import { useInviteData } from './useInviteData';

/** What an invite offer says: the dentist's invite data, and the free cases the inviter really can still get. */
export interface InviteOffer {
  data: ReferralDto;
  /** Free cases the inviter gets (the owner's number, from the same data as the chip); 0 when there is nothing in it or this month's limit is reached. */
  credits: number;
  /** When the inviter's cases arrive: the colleague registers, exports a first case or makes a first payment. */
  trigger: ReferralDto['trigger'];
}

/** The reward is not promised once this month's limit of rewarded invites is used up. */
export const capReached = (d: Pick<ReferralDto, 'monthlyCap' | 'rewardedThisMonth'>): boolean => d.monthlyCap > 0 && d.rewardedThisMonth >= d.monthlyCap;

/**
 * The invite offer for a spot that nudges the dentist to invite (the Home box, the line under an export, the level-up, the out-of-cases
 * pop-up), or null while the data is loading, when it failed and when the owner has invites off: those spots then draw nothing at all.
 * Every spot reads the same store as the chip, so the number is always the owner's own.
 */
export function useInviteOffer(): InviteOffer | null {
  const { data, visible } = useInviteData();
  if (!visible || !data) return null;
  return { data, credits: capReached(data) ? 0 : Math.max(0, data.inviterCredits), trigger: data.trigger };
}
