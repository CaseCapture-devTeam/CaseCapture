import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { newerCharge } from '@/domain/charge';
import { useSession } from '@/features/auth/session';
import { hashPhotos } from '@/features/photos/dhash';
import { db } from '@/storage/db';
import { planForCase, type ExportPlan } from './charge';
import { pendingOfType } from './events';
import { countRuleOf, currentLicence } from './gate';
import type { CountRule } from './quota';

/** Charges made on this device that the licence card does not include yet (the outbox holds them until they sync). */
export async function pendingChargeCount(rule: CountRule): Promise<number> {
  const counted = await pendingOfType('case_counted');
  return rule === 'create' ? counted + (await pendingOfType('case_created')) : counted;
}

const usedPhotos = <P extends Pick<PhotoRecord, 'category'>>(photos: readonly P[]) => photos.filter((p) => p.category !== 'unused');

/** The plan for exporting this case right now, read fresh from the database (used by the export itself). */
export async function evaluateExport(c: CaseRecord, photos: readonly PhotoRecord[]): Promise<{ plan: ExportPlan; hashes: string[] }> {
  const claims = await currentLicence();
  const rule = countRuleOf(claims);
  const stored = await db.cases.get(c.id);
  const hashes = await hashPhotos(usedPhotos(photos));
  const plan = planForCase(
    { charge: newerCharge(stored?.charge, c.charge), countedAt: stored?.countedAt ?? c.countedAt },
    { claims, countRule: rule, pendingLocal: await pendingChargeCount(rule), now: Date.now(), currentHashes: hashes.length ? hashes : null },
  );
  return { plan, hashes };
}

/** The same plan, live, for the line shown on the export page before the dentist clicks. */
export function useExportPlan(c: CaseRecord, photos: readonly PhotoRecord[]): ExportPlan {
  const claims = useSession((s) => s.licence);
  const rule = countRuleOf(claims);
  const pending = useLiveQuery(() => pendingChargeCount(rule), [rule], 0);
  const used = usedPhotos(photos);
  const key = used.map((p) => `${p.id}:${p.thumb?.size ?? 0}`).join('|');
  const [hashes, setHashes] = useState<string[] | null>(null);

  useEffect(() => {
    let alive = true;
    void hashPhotos(used).then((h) => alive && setHashes(h.length ? h : null));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return useMemo(
    () => planForCase({ charge: c.charge, countedAt: c.countedAt }, { claims, countRule: rule, pendingLocal: pending, now: Date.now(), currentHashes: hashes }),
    [claims, rule, pending, hashes, c.charge, c.countedAt],
  );
}
