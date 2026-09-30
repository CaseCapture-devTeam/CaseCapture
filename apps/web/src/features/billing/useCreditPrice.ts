import { DEFAULT_CREDITS_SETTINGS } from '@casecapture/shared';
import { useSession } from '@/features/auth/session';
import { useBilling } from './store';

/** The price of one case in piasters = the value of one credit: the live wallet, else the licence card, else the default. */
export function useCreditPrice(): number {
  const live = useBilling((s) => s.wallet?.pricePerCase);
  const card = useSession((s) => s.licence?.wallet?.pricePerCase);
  return live ?? card ?? DEFAULT_CREDITS_SETTINGS.pricePerCase;
}

/** Same, for code outside React (for example the pop-up message when credits arrive). */
export function creditPriceNow(): number {
  return useBilling.getState().wallet?.pricePerCase ?? useSession.getState().licence?.wallet?.pricePerCase ?? DEFAULT_CREDITS_SETTINGS.pricePerCase;
}
