import { useLiveQuery } from 'dexie-react-hooks';
import { useSession } from '@/features/auth/session';
import { db } from '@/storage/db';
import { quotaSummary } from './quota';

/**
 * How many cases the dentist can still count, live: the licence card's numbers minus cases already counted on this
 * device that the card doesn't include yet (still waiting in the outbox).
 */
export function useQuota() {
  const claims = useSession((s) => s.licence);
  const rule = claims?.countRule ?? 'export';
  const pending = useLiveQuery(() => db.outbox.where('type').equals(rule === 'create' ? 'case_created' : 'case_counted').count(), [rule], 0);
  const summary = quotaSummary(claims, pending, Date.now());
  return { claims, pending, summary };
}
