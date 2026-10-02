import { useSession } from '@/features/auth/session';
import { standingFromLicence, standingFromSubscription, type Standing } from './logic';
import { useBilling } from './store';

/**
 * Where the dentist stands (trial or plan, which cycle, what the plan covers), from the server's answer when it is loaded, else the
 * licence card kept on this device. No cases waiting in the outbox are added (the renew pop-up only needs the plan itself, not the count).
 */
export function useStanding(): Standing | null {
  const sub = useBilling((s) => s.subscription);
  const claims = useSession((s) => s.licence);
  const now = Date.now();
  return sub ? standingFromSubscription(sub, 0, now) : claims?.quota ? standingFromLicence(claims, 0, now) : null;
}
