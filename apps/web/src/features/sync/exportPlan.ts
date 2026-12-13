import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { newerCharge } from '@/domain/charge';
import { useSession } from '@/features/auth/session';
import { hashPhotosDetailed } from '@/features/photos/dhash';
import { PicturesUnreadableError } from '@/features/photos/health/guard';
import { usePhotoHealth } from '@/features/photos/health/store';
import { db } from '@/storage/db';
import { planForCase, type ExportPlan } from './charge';
import { pendingOfType } from './events';
import { countRuleOf, currentLicence } from './gate';

/**
 * Legacy charges queued by an old app version (`case_counted`) that the licence card does not include yet. New versions
 * charge online before exporting and apply the fresh licence card at once, so they leave nothing pending.
 */
export async function pendingChargeCount(): Promise<number> {
  return pendingOfType('case_counted');
}

/**
 * The photos the reuse guard looks at: the ones used in the case, and NOT before/after pictures. A composite is made from two photos
 * that are already in the case, so it carries no new patient picture; counting it would make every one the dentist makes look like
 * "a replaced photo" (and in a small case could tip it over the line by itself).
 */
export const usedPhotos = <P extends Pick<PhotoRecord, 'category' | 'composite'>>(photos: readonly P[]) => photos.filter((p) => p.category !== 'unused' && !p.composite);

/**
 * The plan for exporting this case right now, read fresh from the database (used by the export itself).
 * Throws `PicturesUnreadableError` when a picture could not be read while its fingerprint was worked out: the list of fingerprints is
 * saved with the charge, and a list cut short by a stuck device would later look like "most photos were replaced". Nothing is charged yet.
 */
export async function evaluateExport(c: CaseRecord, photos: readonly PhotoRecord[]): Promise<{ plan: ExportPlan; hashes: string[] }> {
  const claims = await currentLicence();
  const rule = countRuleOf(claims);
  const stored = await db.cases.get(c.id);
  const { hashes, readFailures } = await hashPhotosDetailed(usedPhotos(photos));
  if (readFailures > 0) throw new PicturesUnreadableError();
  const plan = planForCase(
    { charge: newerCharge(stored?.charge, c.charge), countedAt: stored?.countedAt ?? c.countedAt },
    { claims, countRule: rule, pendingLocal: await pendingChargeCount(), now: Date.now(), currentHashes: hashes.length ? hashes : null },
  );
  return { plan, hashes };
}

/** The same plan, live, for the line shown on the export page before the dentist clicks. */
export function useExportPlan(c: CaseRecord, photos: readonly PhotoRecord[]): ExportPlan {
  const claims = useSession((s) => s.licence);
  const rule = countRuleOf(claims);
  const pending = useLiveQuery(() => pendingChargeCount(), [], 0);
  const used = usedPhotos(photos);
  const key = used.map((p) => `${p.id}:${p.thumb?.size ?? 0}`).join('|');
  const [hashes, setHashes] = useState<string[] | null>(null);
  // A list cut short by a stuck device is not a list: the forecast then knows nothing about the photos (and is worked out again when the pictures are back).
  const health = usePhotoHealth((s) => s.state);

  useEffect(() => {
    let alive = true;
    void hashPhotosDetailed(used).then((r) => alive && setHashes(r.readFailures > 0 || !r.hashes.length ? null : r.hashes));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, health]);

  return useMemo(
    () => planForCase({ charge: c.charge, countedAt: c.countedAt }, { claims, countRule: rule, pendingLocal: pending, now: Date.now(), currentHashes: hashes }),
    [claims, rule, pending, hashes, c.charge, c.countedAt],
  );
}
