import { useLiveQuery } from 'dexie-react-hooks';
import { useSession } from '@/features/auth/session';
import { db } from '@/storage/db';
import { quotaSummary } from './quota';

/**
 * How many cases the dentist can still count, live: the licence card's numbers minus legacy charges queued by an old app
 * version that the card doesn't include yet. New charges are made online and the fresh card already includes them.
 */
export function useQuota() {
  const claims = useSession((s) => s.licence);
  const pending = useLiveQuery(() => db.outbox.where('type').equals('case_counted').count(), [], 0);
  const summary = quotaSummary(claims, pending, Date.now());
  return { claims, pending, summary };
}
