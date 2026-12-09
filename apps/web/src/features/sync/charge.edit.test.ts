import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { identityRecipe, type LicenceClaims } from '@casecapture/shared';
import { useSession } from '@/features/auth/session';
import { blankCase } from '@/features/cases/repo';
import { getSpecialty } from '@/app/stores';
import type { CaseRecord, PhotoRecord } from '@/domain/types';
import { changedShare, hashPhotos, photosReplaced } from '@/features/photos/dhash';
import { replacePhotoImage } from '@/features/photos/service';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { chargeAfterExport, planExport, DEFAULT_CREDITS } from './charge';
import { evaluateExport, usedPhotos } from './exportPlan';

vi.mock('@/features/sync/caseEvents', () => ({ trackCaseCreated: vi.fn(), trackCaseDeleted: vi.fn(), trackFeature: vi.fn(), trackStatusChanged: vi.fn() }));

const DAY = 24 * 60 * 60 * 1000;
const claims = (): LicenceClaims =>
  ({
    v: 2,
    sub: 'u',
    name: 'Dr',
    plan: { id: 'trial', name: 'Free trial', billing: null },
    features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: true, templates: true },
    quota: { monthlyLimit: null, usedThisPeriod: 0, periodStart: 0, periodEnd: 0, bonusRemaining: 0, trialLimit: 3, trialUsed: 0, isTrial: true },
    subscriptionEnd: null,
    countRule: 'export',
    offlineUntil: Date.now() + DAY,
    serverTime: Date.now(),
    iat: 0,
    exp: 0,
  }) as LicenceClaims;

const pic = (size: number) => ({ size, type: 'image/jpeg' }) as unknown as Blob;
/** Eight clearly different fingerprints (far apart in bits). */
const HASHES = ['0000000000000000', 'ffffffffffffffff', 'f0f0f0f0f0f0f0f0', '0f0f0f0f0f0f0f0f', 'ff00ff00ff00ff00', '00ff00ff00ff00ff', 'aaaaaaaaaaaaaaaa', '5555555555555555'];
const photo = (n: number, over: Partial<PhotoRecord> = {}): PhotoRecord => ({
  id: `p${n}`, caseId: 'c1', name: `p${n}`, category: 'extraoral', order: n, cover: false, w: 4, h: 3, blob: pic(100), thumb: pic(10), mime: 'image/jpeg', createdAt: 1, updatedAt: 1, hash: HASHES[n % HASHES.length]!, ...over,
});
const compositeOf = (n: number, hash = '1234567812345678'): PhotoRecord =>
  photo(n, { id: `comp${n}`, hash, composite: { kind: 'beforeAfter', leftId: 'p0', rightId: 'p1', layout: { orientation: 'side', divider: true, showLabels: true, beforeLabel: 'Before', afterLabel: 'After', left: { zoom: 1, panX: 0, panY: 0 }, right: { zoom: 1, panX: 0, panY: 0 } } } });

let userId: string;
let n = 0;
beforeEach(async () => {
  userId = `charge-edit-${++n}`;
  await openUserDb(userId);
  useSession.setState({ licence: claims() });
});
afterEach(async () => {
  useSession.setState({ licence: null });
  closeUserDb();
  await deleteUserDb(userId);
});

describe('editing a photo never causes a new charge', () => {
  it('after heavy editing of every photo the fingerprints are the same and a re-export inside the free window is still free', async () => {
    const photos = HASHES.map((_, i) => photo(i));
    const charge = { cycle: 1, chargedAt: Date.now() - 5 * DAY, photoHashes: HASHES };
    const c: CaseRecord = { ...blankCase(getSpecialty('endo')), id: 'c1', charge, countedAt: charge.chargedAt };
    await db.cases.put(c);
    await db.photos.bulkPut(photos);
    expect((await evaluateExport(c, photos)).plan).toMatchObject({ kind: 'free' });
    const hashesBefore = await hashPhotos(usedPhotos(photos));

    // Every photo is edited twice, then one is reset to the original.
    for (const p of photos) {
      const row = (await db.photos.get(p.id))!;
      await replacePhotoImage(p.id, pic(555), pic(55), 30, 40, 'image/jpeg', { orig: row.blob, recipe: { ...identityRecipe(), rotate90: 1, brightness: 40 } });
      await replacePhotoImage(p.id, pic(777), pic(77), 40, 30, 'image/jpeg', { orig: row.blob, recipe: { ...identityRecipe(), flipH: true, contrast: 30 } });
    }
    await replacePhotoImage('p3', pic(100), pic(10), 4, 3, 'image/jpeg', null);

    const after = await db.photos.toArray();
    expect(after.filter((p) => p.edit)).toHaveLength(HASHES.length - 1);
    expect(await hashPhotos(usedPhotos(after))).toEqual(hashesBefore);
    const { plan, hashes } = await evaluateExport(c, after);
    expect(plan).toMatchObject({ kind: 'free' });
    expect(hashes.sort()).toEqual([...HASHES].sort());
  });

  it('the plan itself (no database) is free after edits as long as the stored fingerprints are used', () => {
    const photos = HASHES.map((_, i) => photo(i, { thumb: pic(77), blob: pic(777) }));
    const hashes = photos.map((p) => p.hash!);
    const plan = planExport({
      claims: claims(),
      countRule: 'export',
      charge: { cycle: 1, chargedAt: Date.now() - DAY, photoHashes: HASHES },
      pendingLocal: 0,
      now: Date.now(),
      currentHashes: hashes,
    });
    expect(plan.kind).toBe('free');
  });
});

describe('before/after pictures and the "most photos were replaced" rule', () => {
  const T = DEFAULT_CREDITS.photoChangeThresholdPct;

  it('the maths: one made picture is a share of 1 / (photos + 1) of what the guard compares, if it were counted', () => {
    // 10 real photos: 1/11 = 9%, nowhere near the 50% line; but with only 1 real photo 1/2 = 50% would tip it by itself.
    const stored = HASHES.slice(0, 8);
    const ten = [...stored, 'abcdabcdabcdabcd', 'dcbadcbadcbadcba'].slice(0, 8);
    expect(changedShare([...ten, '1234567812345678'], stored)).toBeCloseTo(1 / 9, 6);
    expect(photosReplaced([...stored, '1234567812345678'], stored, T)).toBe(false);
    expect(changedShare([HASHES[0]!, '1234567812345678'], [HASHES[0]!])).toBe(0.5);
    expect(photosReplaced([HASHES[0]!, '1234567812345678'], [HASHES[0]!], T)).toBe(true);
    // Several made pictures together, and some real change, add up.
    expect(photosReplaced([...stored.slice(0, 4), 'abcdabcdabcdabcd', '1234567812345678', '8765432187654321', '1111222233334444'], stored, T)).toBe(true);
  });

  it('the guard leaves made pictures out of the comparison, so adding any number of them never costs a case', async () => {
    const real = HASHES.slice(0, 2).map((_, i) => photo(i));
    const made = [compositeOf(5), compositeOf(6, '2222333344445555'), compositeOf(7, '9999888877776666')];
    expect(usedPhotos([...real, ...made]).map((p) => p.id)).toEqual(['p0', 'p1']);
    const charge = { cycle: 1, chargedAt: Date.now() - DAY, photoHashes: [HASHES[0]!, HASHES[1]!] };
    const c: CaseRecord = { ...blankCase(getSpecialty('endo')), id: 'c1', charge, countedAt: charge.chargedAt };
    await db.cases.put(c);
    // Without the rule 3 new fingerprints among 5 photos (60%) would count as "replaced".
    const { plan, hashes } = await evaluateExport(c, [...real, ...made]);
    expect(plan).toMatchObject({ kind: 'free' });
    expect(hashes).toEqual([HASHES[0], HASHES[1]]);
    // And the memory of a later paid export holds the real photos only.
    expect(chargeAfterExport(2, 5, hashes).photoHashes).toEqual([HASHES[0], HASHES[1]]);
  });

  it('real replaced photos still count even when made pictures are present', async () => {
    const charge = { cycle: 1, chargedAt: Date.now() - DAY, photoHashes: [HASHES[0]!, HASHES[1]!, HASHES[2]!, HASHES[3]!] };
    const c: CaseRecord = { ...blankCase(getSpecialty('endo')), id: 'c1', charge, countedAt: charge.chargedAt };
    await db.cases.put(c);
    const fresh = ['5a5a5a5a5a5a5a5a', '3c3c3c3c3c3c3c3c', 'a5a5a5a5a5a5a5a5'].map((hash, i) => photo(10 + i, { hash }));
    const { plan } = await evaluateExport(c, [photo(0), ...fresh, compositeOf(20)]);
    expect(plan).toMatchObject({ kind: 'charge', reason: 'photos_replaced', cycle: 2 });
  });

  it('a case with nothing but made pictures is not judged (no fingerprints to compare)', async () => {
    const charge = { cycle: 1, chargedAt: Date.now() - DAY, photoHashes: [HASHES[0]!] };
    const c: CaseRecord = { ...blankCase(getSpecialty('endo')), id: 'c1', charge, countedAt: charge.chargedAt };
    await db.cases.put(c);
    expect((await evaluateExport(c, [compositeOf(1)])).plan).toMatchObject({ kind: 'free' });
  });

  it('photos left in "unused" are still left out, as before', () => {
    expect(usedPhotos([photo(0), photo(1, { category: 'unused' })]).map((p) => p.id)).toEqual(['p0']);
  });
});
