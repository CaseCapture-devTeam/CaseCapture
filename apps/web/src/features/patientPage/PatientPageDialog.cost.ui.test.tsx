import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { LicenceClaims, PatientPageDto } from '@casecapture/shared';
import i18n from '@/i18n';
import { getSpecialty, useEditor, useSettings, DEFAULT_SETTINGS } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { ApiError, api } from '@/features/auth/api';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { saveCase } from '@/features/cases/repo';
import type { CaseRecord, PhotoRecord } from '@/domain/types';

const mocks = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), list: vi.fn(), stop: vi.fn(), toast: vi.fn(), track: vi.fn(async () => undefined), openAddCases: vi.fn() }));
vi.mock('./api', async (orig) => ({ ...(await orig<typeof import('./api')>()), createPatientPage: mocks.create, updatePatientPage: mocks.update, listPatientPages: mocks.list, stopPatientPage: mocks.stop }));
vi.mock('@/features/drive/fullPhotos', async (orig) => ({ ...(await orig<typeof import('@/features/drive/fullPhotos')>()), ensureFullPhotos: async () => undefined }));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<typeof import('@/features/sync/caseEvents')>()), trackFeature: mocks.track }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast, confirmDialog: vi.fn(async () => true) }));
vi.mock('@/features/photos/service', async (orig) => ({ ...(await orig<typeof import('@/features/photos/service')>()), blobToDataUrl: async () => 'data:image/jpeg;base64,AAAA' }));
vi.mock('@/features/billing/checkoutStore', async (orig) => ({ ...(await orig<typeof import('@/features/billing/checkoutStore')>()), openAddCases: mocks.openAddCases }));

import { PatientPageDialog } from './PatientPageDialog';

vi.setConfig({ testTimeout: 30000 });

const ID = 'AAAAAAAAAAAAAAAA';
const dto = (): PatientPageDto => ({ id: ID, createdAt: Date.now(), updatedAt: Date.now(), endsAt: Date.now() + 80 * 86_400_000, size: 5000, openCount: 0, lastOpenedAt: null, alive: true });
const DAY = 86_400_000;

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId = '';
let n = 0;
let c: CaseRecord;
let photos: PhotoRecord[];
let charge: MockInstance<typeof api.charge>;

const settle = (ms = 40) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const body = () => document.body.textContent ?? '';
const q = (sel: string) => document.body.querySelector<HTMLElement>(sel);
const click = (el: Element | null | undefined) => act(async () => void (el as HTMLElement).click());
const createBtn = () => q('[data-testid="pp-create"]') as HTMLButtonElement;
const cost = () => q('[data-testid="pp-cost"]');

/** A licence card with the numbers the cost line reads. */
function card(over: { quota?: Partial<LicenceClaims['quota']>; wallet?: LicenceClaims['wallet']; patientPages?: LicenceClaims['patientPages'] } = {}): LicenceClaims {
  return {
    v: 2,
    quota: { monthlyLimit: null, usedThisPeriod: 0, periodStart: 0, periodEnd: 0, bonusRemaining: 0, trialLimit: 3, trialUsed: 0, isTrial: true, ...over.quota },
    wallet: over.wallet ?? { balance: 0, pricePerCase: 1000, enabled: true },
    patientPages: over.patientPages ?? { free: 2, freeLeft: 2 },
  } as unknown as LicenceClaims;
}
const onPlan = (limit: number, used: number) => ({ isTrial: false, monthlyLimit: limit, usedThisPeriod: used, periodStart: Date.now() - DAY, periodEnd: Date.now() + 20 * DAY });
const NONE_FREE = { free: 2, freeLeft: 0 };

async function render(licence: LicenceClaims | null, online = true, patch: Partial<CaseRecord> = {}) {
  useSession.setState({ online, licence, applyLicence: vi.fn(async () => undefined) } as never);
  c = { ...c, ...patch };
  await saveCase(c);
  useEditor.setState({ c, photos, past: [], future: [], save: 'saved', loading: false, missing: false });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  const Live = () => {
    const live = useEditor((s) => s.c)!;
    return <PatientPageDialog open onOpenChange={() => undefined} c={live} sp={getSpecialty(live.specialty)} photos={photos} />;
  };
  await act(async () => root!.render(<Live />));
  await settle(80);
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
  URL.createObjectURL = vi.fn(() => 'blob:ui');
});

beforeEach(async () => {
  vi.stubGlobal('crypto', webcrypto);
  userId = `pp-cost-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
  Object.values(mocks).forEach((m) => 'mockReset' in m && m.mockReset());
  mocks.create.mockImplementation(async () => dto());
  mocks.update.mockImplementation(async () => dto());
  mocks.list.mockImplementation(async () => ({ items: [], max: 3 }));
  mocks.stop.mockImplementation(async () => true);
  charge = vi.spyOn(api, 'charge').mockResolvedValue({ source: 'free_page', charged: 0, alreadyCharged: false, cycle: 1, reason: 'first', chargedAt: 1_800_000_000_000, licence: 'fresh', freePagesLeft: 1 });
  useSettings.setState({ ...DEFAULT_SETTINGS, loaded: true, clinic: 'Smile Clinic', doctor: 'Hassan', clinicWhatsApp: '+201001234567' });
  const f = fixtureCase('ortho', { photoCount: 0 });
  c = f.c;
  c.problem = { '0': [{ text: 'Mouth breather', hl: false }] };
  photos = f.photos;
  photos.forEach((p) => {
    p.blob = new Blob(['not-a-real-jpeg'], { type: 'image/jpeg' });
    p.thumb = new Blob(['thumb'], { type: 'image/jpeg' });
  });
  await saveCase(c);
  await db.photos.bulkAdd(photos.map((p) => ({ ...p, caseId: c.id })));
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle' });
  await i18n.changeLanguage('en');
  closeUserDb();
  await deleteUserDb(userId);
});

describe('Patient page dialog: what the first page costs, above "Create the patient\'s page"', () => {
  it('a free first page: "Your first 2 patient pages are free · 1 left after this one"', async () => {
    await render(card());
    expect(cost()!.dataset.cost).toBe('free');
    expect(cost()!.textContent).toContain('Your first 2 patient pages are free · 1 left after this one');
    expect(cost()!.textContent).toContain('Updating the page later is free too.');
    expect(createBtn().disabled).toBe(false);
  });

  it('says the cost again in a few words beside the button (the dialog is long)', async () => {
    await render(card());
    expect(q('[data-testid="pp-cost-foot"]')!.textContent).toBe('Your first 2 patient pages are free · 1 left after this one');
    expect(q('[data-testid="pp-cost-foot"]')!.closest('.border-t')!.contains(createBtn())).toBe(true);
  });

  it('the last free page says so', async () => {
    await render(card({ patientPages: { free: 2, freeLeft: 1 } }));
    expect(cost()!.textContent).toContain('Your first 2 patient pages are free · this is the last free one');
  });

  it('after the free ones, one case from the plan: "Uses 1 case from your plan (9 left)"', async () => {
    await render(card({ patientPages: NONE_FREE, quota: onPlan(15, 5) }));
    expect(cost()!.dataset.cost).toBe('plan');
    expect(cost()!.textContent).toContain('Uses 1 credit from your plan (9 left)');
    expect(cost()!.textContent).toContain('You pay once for this patient. Updating the page later is free.');
  });

  it('on a trial and on an extra pack', async () => {
    await render(card({ patientPages: NONE_FREE, quota: { trialUsed: 1 } }));
    expect(cost()!.textContent).toContain('Uses 1 of your free trial credits (1 left)');
    await act(async () => root!.unmount());
    host!.remove();
    document.body.innerHTML = '';
    await render(card({ patientPages: NONE_FREE, quota: { ...onPlan(15, 15), bonusRemaining: 5 } }));
    expect(cost()!.textContent).toContain('Uses 1 extra credit from your pack (4 left)');
  });

  it('on credits: "Uses 1 credit (EGP 10)"', async () => {
    await render(card({ patientPages: NONE_FREE, quota: onPlan(15, 15), wallet: { balance: 5000, pricePerCase: 1000, enabled: true } }));
    expect(cost()!.dataset.cost).toBe('wallet');
    expect(cost()!.textContent).toContain('Uses 1 credit');
    expect(cost()!.textContent).toMatch(/EGP\s?10\b/);
  });

  it('nothing left: the same out-of-cases message and Recharge button as the export page, and the page cannot be made', async () => {
    await render(card({ patientPages: NONE_FREE, quota: onPlan(15, 15) }));
    const block = q('[data-testid="out-of-cases"]')!;
    expect(block.textContent).toContain('You have no credits left. Recharge to make this patient page.');
    expect(cost()).toBeNull();
    expect(createBtn().disabled).toBe(true);
    // the reason is beside the greyed-out button too
    expect(q('[data-testid="pp-cost-foot"]')!.textContent).toBe('You have no credits left. Recharge to make this patient page.');
    const recharge = [...block.querySelectorAll('button')].find((b) => (b.textContent ?? '').trim() === i18n.t('addCases.cta'))!;
    await click(recharge);
    expect(mocks.openAddCases).toHaveBeenCalledTimes(1);
    expect(charge).not.toHaveBeenCalled();
  });

  it('a used-up trial says so', async () => {
    await render(card({ patientPages: NONE_FREE, quota: { trialUsed: 3 } }));
    expect(q('[data-testid="out-of-cases"]')!.textContent).toContain('You have used all your free trial credits. Recharge to make this patient page.');
  });

  it('offline: the first page cannot be made, with a plain sentence next to the cost', async () => {
    await render(card(), false);
    expect(createBtn().disabled).toBe(true);
    expect(cost()!.textContent).toContain('You are offline. Connect to the internet for a moment to make this page.');
    // said once, not twice
    expect(document.body.querySelectorAll('[data-testid="pp-offline"]')).toHaveLength(0);
  });

  it('a card with no numbers (an old card) says nothing about cost and does not block', async () => {
    await render(null);
    expect(cost()).toBeNull();
    expect(createBtn().disabled).toBe(false);
  });
});

describe('Patient page dialog: paying and what is said afterwards', () => {
  it('tapping Create asks for the charge once, makes the page, and from then on says "Updates are free." and never mentions cost again', async () => {
    await render(card());
    await click(createBtn());
    await settle(200);
    expect(charge).toHaveBeenCalledTimes(1);
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(q('[data-testid="pp-done"]')).not.toBeNull();
    expect(cost()!.dataset.cost).toBe('paid');
    expect(cost()!.textContent).toBe('Updates are free.');
    expect(body()).not.toMatch(/Your first 2 patient pages|Uses 1|You pay once/);
    // Update: free, no second charge
    await click(q('[data-testid="pp-update"]'));
    await settle(200);
    expect(charge).toHaveBeenCalledTimes(1);
    expect(mocks.update).toHaveBeenCalledTimes(1);
  });

  it('a case that paid for its page, stopped it and opens the dialog again: "already paid", free to make again, nothing asked', async () => {
    await render(card({ patientPages: NONE_FREE, quota: onPlan(15, 15) }), true, { patientPageCharge: { chargedAt: 5 } });
    expect(q('[data-testid="out-of-cases"]')).toBeNull();
    expect(cost()!.textContent).toBe('This patient’s page is already paid for, so making it again is free.');
    expect(createBtn().disabled).toBe(false);
    await click(createBtn());
    await settle(200);
    expect(charge).not.toHaveBeenCalled();
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });

  it('the server finds nothing left although the card said there was (a stale card): the recharge choice shows, no page was made', async () => {
    charge.mockRejectedValue(new ApiError(402, 'no_allowance', 'no', { reason: 'limit_reached', canTopUp: 'true' }));
    await render(card());
    await click(createBtn());
    await settle(200);
    expect(mocks.create).not.toHaveBeenCalled();
    expect(q('[data-testid="out-of-cases"]')!.textContent).toContain('You have no credits left. Recharge to make this patient page.');
    expect(cost()).toBeNull();
  });

  it('losing the connection on the charge keeps the dialog usable: a plain message, nothing charged, a retry that works', async () => {
    charge.mockRejectedValueOnce(new ApiError(0, 'offline'));
    await render(card());
    await click(createBtn());
    await settle(200);
    const problem = q('[data-testid="pp-problem"]')!;
    expect(problem.textContent).toContain('Nothing was charged');
    expect(mocks.create).not.toHaveBeenCalled();
    expect(createBtn().disabled).toBe(false);
    await click([...problem.querySelectorAll('button')].find((b) => /Try again/.test(b.textContent ?? '')));
    await settle(200);
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(q('[data-testid="pp-done"]')).not.toBeNull();
  });

  it('another refusal (a suspended account) is a plain error with a retry, nothing uploaded', async () => {
    charge.mockRejectedValueOnce(new ApiError(403, 'account_suspended'));
    await render(card());
    await click(createBtn());
    await settle(200);
    expect(q('[data-testid="pp-problem"]')!.textContent).toContain('We couldn’t confirm your case just now. Nothing was charged.');
    expect(mocks.create).not.toHaveBeenCalled();
  });
});

describe('Patient page dialog: the cost line in Arabic', () => {
  it('reads right to left, with the same facts', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    await render(card());
    expect(cost()!.textContent).toContain('أول 2 صفحات مريض لك مجانية · تبقى لك 1 بعد هذه');
    await act(async () => root!.unmount());
    host!.remove();
    document.body.innerHTML = '';
    await render(card({ patientPages: NONE_FREE, quota: onPlan(15, 5) }));
    expect(cost()!.textContent).toContain('تستهلك رصيدا واحدا من باقتك (تبقى 9)');
    await act(async () => root!.unmount());
    host!.remove();
    document.body.innerHTML = '';
    await render(card({ patientPages: NONE_FREE, quota: onPlan(15, 15) }));
    expect(q('[data-testid="out-of-cases"]')!.textContent).toContain('لم يتبق لديك رصيد. اشحن رصيدك لإنشاء صفحة المريض هذه.');
  });
});
