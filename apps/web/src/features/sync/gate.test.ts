import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/features/auth/api';
import type { LicenceClaims } from '@casecapture/shared';
import { useSession } from '@/features/auth/session';
import { blankCase, saveCase } from '@/features/cases/repo';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { track } from './events';
import { allowCreate, checkExportGate, markCountedOnCreate, useQuotaDialog } from './gate';

const NOW = Date.now();
const id = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
const fresh = { id: 'not-saved', countedAt: null };

function card(quota: Partial<LicenceClaims['quota']>, countRule: 'export' | 'create' = 'export'): LicenceClaims {
  return {
    v: 2,
    sub: 'u1',
    name: 'Dr Mona',
    plan: { id: 'trial', name: 'Free trial', billing: null },
    features: { formats: ['pptx', 'pdf', 'html'], watermark: true, branding: false, driveBackup: false, templates: false },
    quota: { monthlyLimit: null, usedThisPeriod: 0, periodStart: 0, periodEnd: 0, bonusRemaining: 0, trialLimit: 3, trialUsed: 0, isTrial: true, ...quota },
    subscriptionEnd: null,
    countRule,
    offlineUntil: NOW + 86_400_000,
    serverTime: NOW,
    iat: 0,
    exp: 0,
  };
}

let userId: string;
let n = 0;
beforeEach(async () => {
  userId = `gate-test-${++n}`;
  await openUserDb(userId);
  useQuotaDialog.getState().hide();
});
afterEach(async () => {
  useSession.setState({ licence: null });
  closeUserDb();
  await deleteUserDb(userId);
});

describe('checkExportGate()', () => {
  it('lets a new case through while free cases remain, without showing the dialog', async () => {
    useSession.setState({ licence: card({ trialUsed: 1 }) });
    expect(await checkExportGate(fresh)).toMatchObject({ allowed: true, remaining: 2 });
    expect(useQuotaDialog.getState().reason).toBeNull();
  });

  it('blocks and opens the dialog when the free cases are used up', async () => {
    useSession.setState({ licence: card({ trialUsed: 3 }) });
    expect(await checkExportGate(fresh)).toMatchObject({ allowed: false, reason: 'trial_exhausted' });
    expect(useQuotaDialog.getState().reason).toBe('trial_exhausted');
  });

  it('takes cases counted on this device (still in the outbox) into account', async () => {
    useSession.setState({ licence: card({ trialUsed: 2 }) });
    expect((await checkExportGate(fresh)).allowed).toBe(true);
    await track('case_counted', { caseId: id(1), specialty: 'general' });
    expect(await checkExportGate(fresh)).toMatchObject({ allowed: false, reason: 'trial_exhausted' });
  });

  it('never gates a case that was already counted', async () => {
    useSession.setState({ licence: card({ trialUsed: 3 }) });
    expect(await checkExportGate({ id: 'c1', countedAt: NOW - 1000 })).toMatchObject({ allowed: true, why: 'already_counted' });
    expect(useQuotaDialog.getState().reason).toBeNull();
  });

  it('trusts the saved copy: a case counted in the database is not counted again (e.g. after an undo)', async () => {
    useSession.setState({ licence: card({ trialUsed: 3 }) });
    const c = blankCase(BUILT_IN_SPECIALTIES.general);
    c.countedAt = NOW - 5000;
    await saveCase(c);
    // the editor's copy is older and has lost the stamp
    expect(await checkExportGate({ id: c.id, countedAt: null })).toMatchObject({ allowed: true, why: 'already_counted' });
    // and saving that older copy does not wipe the stamp or the sync id from the database
    await saveCase({ ...c, countedAt: null, syncId: undefined });
    expect((await db.cases.get(c.id))?.countedAt).toBe(NOW - 5000);
    expect((await db.cases.get(c.id))?.syncId).toBe(c.syncId);
  });

  it('reports the monthly limit for a paid plan', async () => {
    useSession.setState({ licence: card({ isTrial: false, monthlyLimit: 20, usedThisPeriod: 20, periodStart: NOW - 1000, periodEnd: NOW + 86_400_000 }) });
    expect(await checkExportGate(fresh)).toMatchObject({ allowed: false, reason: 'limit_reached' });
    expect(useQuotaDialog.getState().reason).toBe('limit_reached');
  });

  it('lets everyone through when the card has no quota (old card) or there is no card', async () => {
    useSession.setState({ licence: { ...card({}), quota: undefined } as unknown as LicenceClaims });
    expect(await checkExportGate(fresh)).toMatchObject({ allowed: true, why: 'no_quota' });
    useSession.setState({ licence: null });
    expect(await checkExportGate(fresh)).toMatchObject({ allowed: true, why: 'no_quota' });
  });
});

describe('allowCreate()', () => {
  it('does not block creating cases when cases are counted on export', async () => {
    useSession.setState({ licence: card({ trialUsed: 3 }, 'export') });
    expect(await allowCreate()).toBe(true);
  });

  it('blocks creating a case when cases are counted on creation and none are left', async () => {
    useSession.setState({ licence: card({ trialUsed: 2 }, 'create') });
    expect(await allowCreate()).toBe(true);
    // A legacy charge queued by an old app version still counts until the card includes it.
    await track('case_counted', { caseId: id(2), specialty: 'general' });
    expect(await allowCreate()).toBe(false);
    expect(useQuotaDialog.getState().reason).toBe('trial_exhausted');
  });
});

describe('markCountedOnCreate()', () => {
  const answer = { source: 'trial' as const, charged: 0, alreadyCharged: false, cycle: 1, reason: 'first' as const, chargedAt: NOW, licence: 'l' };

  it('"count on create": asks the server online and stamps the case as counted (cycle 1, no photos yet)', async () => {
    useSession.setState({ licence: card({}, 'create'), applyLicence: vi.fn(async () => undefined) } as never);
    const charge = vi.spyOn(api, 'charge').mockResolvedValue(answer);
    const c = blankCase(BUILT_IN_SPECIALTIES.general);
    await saveCase(c);
    await markCountedOnCreate(c.id);
    expect(charge).toHaveBeenCalledTimes(1);
    expect((await db.cases.get(c.id))!).toMatchObject({ countedAt: NOW, charge: { cycle: 1, chargedAt: NOW, photoHashes: [] } });
    charge.mockRestore();
  });

  it('offline: nothing is spent, the case stays uncounted (its first export asks the server)', async () => {
    useSession.setState({ licence: card({}, 'create') });
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const charge = vi.spyOn(api, 'charge');
    const c = blankCase(BUILT_IN_SPECIALTIES.general);
    await saveCase(c);
    await markCountedOnCreate(c.id);
    expect(charge).not.toHaveBeenCalled();
    expect((await db.cases.get(c.id))!.countedAt ?? null).toBeNull();
    vi.restoreAllMocks();
  });

  it('does nothing when cases are counted on export', async () => {
    useSession.setState({ licence: card({}, 'export') });
    const charge = vi.spyOn(api, 'charge');
    const c = blankCase(BUILT_IN_SPECIALTIES.general);
    await saveCase(c);
    await markCountedOnCreate(c.id);
    expect(charge).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});
