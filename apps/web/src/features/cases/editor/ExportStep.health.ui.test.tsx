import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChargeResponse, LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import { DEFAULT_SETTINGS, useEditor, useSettings } from '@/app/stores';
import type { GeneratedFile } from '@/features/export/generate';
import { api } from '@/features/auth/api';
import { useSession } from '@/features/auth/session';
import { makeCase, makePhoto, pic } from '@/features/drive/fakeDrive';
import { useQuotaDialog } from '@/features/sync/quotaDialogState';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { ExportStep } from './ExportStep';

/**
 * Picture health in front of an export: when this device cannot open its pictures, nothing is charged, nothing is built, and the dentist is told
 * what to do. When the pictures can be read the export is exactly as before.
 */
const mocks = vi.hoisted(() => ({
  generateFiles: vi.fn(),
  toast: vi.fn(),
  unreadableOf: vi.fn(async (): Promise<string[]> => []),
  hashFailures: { n: 0 },
  check: vi.fn(),
}));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<typeof import('@/features/sync/caseEvents')>()), trackCaseExported: vi.fn(async () => undefined), trackStatusChanged: vi.fn(async () => undefined) }));
vi.mock('@/features/export/generate', async (orig) => ({ ...(await orig<typeof import('@/features/export/generate')>()), generateFiles: mocks.generateFiles }));
vi.mock('@/features/engagement/exportMoments', () => ({ celebrateExport: vi.fn(async () => undefined) }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast, confirmDialog: vi.fn(async () => true) }));
vi.mock('@/features/photos/health/probe', async (orig) => ({ ...(await orig<typeof import('@/features/photos/health/probe')>()), unreadableOf: mocks.unreadableOf }));
vi.mock('@/features/photos/dhash', async (orig) => {
  const real = await orig<typeof import('@/features/photos/dhash')>();
  return {
    ...real,
    // The fingerprints: all 16-character hashes, or (when the test says so) some pictures that could not be read just now.
    hashPhotosDetailed: vi.fn(async (photos: readonly unknown[]) => ({ hashes: photos.map(() => 'ffffffffffffffff').slice(mocks.hashFailures.n), readFailures: mocks.hashFailures.n })),
  };
});

vi.setConfig({ testTimeout: 20000 });
const DAY = 24 * 60 * 60 * 1000;
const file = (): GeneratedFile => ({ format: 'pdf', name: 'Ali_CaseCapture.pdf', mime: 'application/pdf', data: pic(3000, 'application/pdf') });

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;
const applyLicence = vi.fn(async () => undefined);
const refresh = vi.fn(async () => undefined);

const freshPlan = (): LicenceClaims => {
  const now = Date.now();
  return {
    v: 2,
    sub: 'u',
    name: 'Dr',
    plan: { id: 'pro', name: 'Pro', billing: 'monthly' },
    features: { formats: ['pptx', 'pdf', 'html'], watermark: false, branding: true, driveBackup: false, templates: true },
    quota: { monthlyLimit: 30, usedThisPeriod: 1, periodStart: now - 5 * DAY, periodEnd: now + 25 * DAY, bonusRemaining: 0, trialLimit: 3, trialUsed: 3, isTrial: false },
    subscriptionEnd: null,
    countRule: 'export',
    offlineUntil: now + DAY,
    serverTime: now,
    iat: 0,
    exp: 0,
  } as unknown as LicenceClaims;
};
const answer = (): ChargeResponse => ({ source: 'plan', charged: 1, alreadyCharged: false, cycle: 1, reason: 'first', chargedAt: Date.now(), licence: 'fresh-licence' });

async function seed() {
  const base = makeCase('c1', 5000, { patient: { ...makeCase('x').patient, name: 'Ali' }, output: { ...makeCase('x').output, formats: ['pdf'] } });
  await db.cases.put(base);
  await db.photos.bulkPut([makePhoto('c1', 0), makePhoto('c1', 1)]);
  useEditor.setState({ c: base, photos: await db.photos.toArray(), loading: false, missing: false });
}
async function render() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><ExportStep /></MemoryRouter>));
}
const settle = (ms = 40) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const generate = () => [...host!.querySelectorAll('button')].find((b) => b.className.includes('w-full') && b.className.includes('h-12')) as HTMLButtonElement;
const text = () => host!.textContent ?? '';
const generateNow = async () => {
  await act(async () => generate().click());
  await settle(150);
};
const card = () => host!.querySelector('[data-testid="make-error"]');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  userId = `export-health-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => true);
  mocks.generateFiles.mockReset().mockImplementation(async () => ({ files: [file()], errors: [] }));
  mocks.unreadableOf.mockReset().mockResolvedValue([]);
  mocks.hashFailures.n = 0;
  applyLicence.mockClear();
  refresh.mockClear();
  useSession.setState({ licence: freshPlan(), online: true, applyLicence, refresh } as never);
  useQuotaDialog.getState().hide();
  useSettings.setState({ ...DEFAULT_SETTINGS, loaded: true });
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  useEditor.setState({ c: null, photos: [] });
  vi.restoreAllMocks();
  closeUserDb();
  await deleteUserDb(userId);
});

const UNREADABLE = 'Pictures cannot be opened on this device right now. Nothing was charged. Close CaseCapture and open it again, then export.';

describe('export while this device cannot open its pictures', () => {
  it('takes no credit, builds nothing, and shows the card with the plain wording and Try again', async () => {
    const charge = vi.spyOn(api, 'charge').mockResolvedValue(answer());
    mocks.unreadableOf.mockResolvedValue(['c1-p0']);
    await seed();
    await render();
    await generateNow();
    expect(charge).not.toHaveBeenCalled();
    expect(mocks.generateFiles).not.toHaveBeenCalled();
    expect(card()).not.toBeNull();
    expect(card()!.textContent).toContain(UNREADABLE);
    expect(card()!.textContent).toContain('Try again');
    expect(card()!.getAttribute('role')).toBe('alert');
    const saved = await db.cases.get('c1');
    expect(saved?.charge ?? null).toBeNull();
    expect(saved?.countedAt ?? null).toBeNull();
  });

  it('checks the pictures that go into the case (the full picture and the thumbnail), not the ones left unused', async () => {
    vi.spyOn(api, 'charge').mockResolvedValue(answer());
    await seed();
    await db.photos.update('c1-p1', { category: 'unused' });
    useEditor.setState({ photos: await db.photos.toArray() });
    await render();
    await generateNow();
    const [photos, opts] = mocks.unreadableOf.mock.calls[0] as unknown as [{ id: string }[], { parts: string[] }];
    expect(photos.map((p) => p.id)).toEqual(['c1-p0']);
    expect(opts.parts).toEqual(['blob', 'thumb']);
  });

  it('Try again works once the pictures can be opened: the credit is taken then, once', async () => {
    const charge = vi.spyOn(api, 'charge').mockResolvedValue(answer());
    mocks.unreadableOf.mockResolvedValueOnce(['c1-p0']);
    await seed();
    await render();
    await generateNow();
    expect(card()).not.toBeNull();
    const retry = [...card()!.querySelectorAll('button')].find((b) => b.textContent === 'Try again')!;
    await act(async () => retry.click());
    await settle(200);
    expect(charge).toHaveBeenCalledTimes(1);
    expect(mocks.generateFiles).toHaveBeenCalledTimes(1);
    expect(card()).toBeNull();
    expect(text()).toContain('Your files are ready');
  });

  it('a fingerprint list that a stuck device cut short is never saved: no charge, same wording', async () => {
    const charge = vi.spyOn(api, 'charge').mockResolvedValue(answer());
    mocks.hashFailures.n = 1;
    await seed();
    await render();
    await generateNow();
    expect(charge).not.toHaveBeenCalled();
    expect(mocks.generateFiles).not.toHaveBeenCalled();
    expect(card()!.textContent).toContain(UNREADABLE);
    expect((await db.cases.get('c1'))?.charge ?? null).toBeNull();
  });

  it('says the same in Arabic', async () => {
    await i18n.changeLanguage('ar');
    mocks.unreadableOf.mockResolvedValue(['c1-p0']);
    await seed();
    await render();
    await generateNow();
    expect(card()!.textContent).toContain('لا يمكن فتح الصور على هذا الجهاز الآن. لم يتم خصم أي شيء.');
  });
});

describe('export when the pictures can be read', () => {
  it('is exactly as before: the credit is taken once and the files are made', async () => {
    const charge = vi.spyOn(api, 'charge').mockResolvedValue(answer());
    await seed();
    await render();
    await generateNow();
    expect(charge).toHaveBeenCalledTimes(1);
    expect(mocks.generateFiles).toHaveBeenCalledTimes(1);
    expect(card()).toBeNull();
    expect(text()).toContain('Your files are ready');
    // The saved fingerprints are the full list.
    expect((await db.cases.get('c1'))?.charge?.photoHashes).toEqual(['ffffffffffffffff', 'ffffffffffffffff']);
  });
});
