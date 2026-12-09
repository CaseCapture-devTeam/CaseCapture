import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChargeResponse, LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import { DEFAULT_SETTINGS, useEditor, useSettings } from '@/app/stores';
import type { GeneratedFile } from '@/features/export/generate';
import { ApiError, api } from '@/features/auth/api';
import { useSession } from '@/features/auth/session';
import { makeCase, makePhoto, pic } from '@/features/drive/fakeDrive';
import { useQuotaDialog } from '@/features/sync/quotaDialogState';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { ExportStep } from './ExportStep';

/**
 * A plan whose cases are all used, no credits, but a PAID renewal waiting in the queue: the server starts it inside POST /v1/charges.
 * The licence card cannot know that, so the export must still ask the server (the judge) before saying "out of cases".
 */
const mocks = vi.hoisted(() => ({ generateFiles: vi.fn(), toast: vi.fn() }));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<typeof import('@/features/sync/caseEvents')>()), trackCaseExported: vi.fn(async () => undefined), trackStatusChanged: vi.fn(async () => undefined) }));
vi.mock('@/features/export/generate', async (orig) => ({ ...(await orig<typeof import('@/features/export/generate')>()), generateFiles: mocks.generateFiles }));
vi.mock('@/features/engagement/exportMoments', () => ({ celebrateExport: vi.fn(async () => undefined) }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast, confirmDialog: vi.fn(async () => true) }));

vi.setConfig({ testTimeout: 20000 });
const DAY = 24 * 60 * 60 * 1000;
const file = (): GeneratedFile => ({ format: 'pdf', name: 'Ali_CaseCapture.pdf', mime: 'application/pdf', data: pic(3000, 'application/pdf') });

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId: string;
let n = 0;
let online = true;
const applyLicence = vi.fn(async () => undefined);
const refresh = vi.fn(async () => undefined);

const usedUpPlan = (): LicenceClaims => {
  const now = Date.now();
  return {
    v: 2,
    sub: 'u',
    name: 'Dr',
    plan: { id: 'pro', name: 'Pro', billing: 'monthly' },
    features: { formats: ['pptx', 'pdf', 'html'], watermark: false, branding: true, driveBackup: false, templates: true },
    quota: { monthlyLimit: 3, usedThisPeriod: 3, periodStart: now - 5 * DAY, periodEnd: now + 25 * DAY, bonusRemaining: 0, trialLimit: 3, trialUsed: 3, isTrial: false },
    subscriptionEnd: null,
    countRule: 'export',
    offlineUntil: now + DAY,
    serverTime: now,
    iat: 0,
    exp: 0,
  } as unknown as LicenceClaims;
};

const answer = (over: Partial<ChargeResponse> = {}): ChargeResponse => ({ source: 'plan', charged: 0, alreadyCharged: false, cycle: 1, reason: 'first', chargedAt: Date.now(), licence: 'fresh-licence', ...over });

async function seed(over: Record<string, unknown> = {}) {
  const base = makeCase('c1', 5000, { patient: { ...makeCase('x').patient, name: 'Ali' }, output: { ...makeCase('x').output, formats: ['pdf'] }, ...over });
  await db.cases.put(base);
  await db.photos.bulkPut([makePhoto('c1', 0)]);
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

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  userId = `export-renewal-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  online = true;
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
  mocks.generateFiles.mockReset();
  mocks.generateFiles.mockImplementation(async () => ({ files: [file()], errors: [] }));
  applyLicence.mockClear();
  refresh.mockClear();
  useSession.setState({ licence: usedUpPlan(), online: true, applyLicence, refresh } as never);
  useQuotaDialog.getState().hide();
  useSettings.setState({ ...DEFAULT_SETTINGS, loaded: true });
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  useEditor.setState({ c: null, photos: [] });
  useQuotaDialog.getState().hide();
  vi.restoreAllMocks();
  closeUserDb();
  await deleteUserDb(userId);
});

describe('export when the plan is used up on the licence card', () => {
  it('the server is asked, a paid renewal that started there lets the export carry on, and the case is charged once', async () => {
    const charge = vi.spyOn(api, 'charge').mockResolvedValue(answer());
    await seed();
    await render();
    await generateNow();
    expect(charge).toHaveBeenCalledTimes(1);
    expect(applyLicence).toHaveBeenCalledWith('fresh-licence');
    expect(mocks.generateFiles).toHaveBeenCalledTimes(1);
    expect(useQuotaDialog.getState().reason).toBeNull();
    expect(text()).toContain('Your files are ready');
    expect((await db.cases.get('c1'))?.charge?.cycle).toBe(1);
  });

  it('while the server is thinking the page says "checking", never "out of cases", and the dialog stays closed', async () => {
    let release: (v: ChargeResponse) => void = () => undefined;
    vi.spyOn(api, 'charge').mockImplementation(() => new Promise<ChargeResponse>((resolve) => (release = resolve)));
    await seed();
    await render();
    await act(async () => generate().click());
    await settle(150);
    expect(text()).toContain('Checking your credit');
    expect(host!.querySelector('[role="alert"]')).toBeNull();
    expect(useQuotaDialog.getState().reason).toBeNull();
    await act(async () => release(answer()));
    await settle(150);
    expect(useQuotaDialog.getState().reason).toBeNull();
    expect(mocks.generateFiles).toHaveBeenCalledTimes(1);
  });

  it('the server says 402 no_allowance: the out-of-cases answer as before, nothing is built', async () => {
    const charge = vi.spyOn(api, 'charge').mockRejectedValue(new ApiError(402, 'no_allowance', 'no', { reason: 'limit_reached' }));
    await seed();
    await render();
    await generateNow();
    expect(charge).toHaveBeenCalledTimes(1);
    expect(useQuotaDialog.getState().reason).toBe('limit_reached');
    expect(mocks.generateFiles).not.toHaveBeenCalled();
    expect(host!.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('offline: blocked with "Connect to the internet", the server is not called', async () => {
    online = false;
    useSession.setState({ online: false } as never);
    const charge = vi.spyOn(api, 'charge');
    await seed();
    await render();
    await generateNow();
    expect(charge).not.toHaveBeenCalled();
    expect(mocks.generateFiles).not.toHaveBeenCalled();
    expect(useQuotaDialog.getState().reason).toBeNull();
    expect(text()).toContain('Connect to the internet');
  });

  it('a re-export inside the free window never calls the server', async () => {
    const charge = vi.spyOn(api, 'charge');
    await seed({ countedAt: Date.now() - DAY, charge: { cycle: 1, chargedAt: Date.now() - DAY, photoHashes: [] } });
    await render();
    await generateNow();
    expect(charge).not.toHaveBeenCalled();
    expect(mocks.generateFiles).toHaveBeenCalledTimes(1);
    expect(useQuotaDialog.getState().reason).toBeNull();
  });
});
