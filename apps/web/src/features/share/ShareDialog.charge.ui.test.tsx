import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChargeResponse, LicenceClaims, ShareDto } from '@casecapture/shared';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { ApiError, api } from '@/features/auth/api';
import { useSession } from '@/features/auth/session';
import { makeCase } from '@/features/drive/fakeDrive';
import { planForCase } from '@/features/sync/charge';
import { useQuotaDialog } from '@/features/sync/quotaDialogState';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import type { CaseRecord } from '@/domain/types';

/**
 * The first link of a case that was never charged counts as the case's export: it is authorised and charged through the same request an export makes, before anything
 * is uploaded, once. These tests run the REAL charge path (only the network answer of `api.charge` is a stand-in).
 */

const mocks = vi.hoisted(() => ({
  build: vi.fn(),
  createShare: vi.fn(),
  listShares: vi.fn(),
  listSharesForCase: vi.fn(),
  revokeShare: vi.fn(),
  generateKey: vi.fn(),
  encryptHtml: vi.fn(),
  ensureFullPhotos: vi.fn(async () => undefined),
  track: vi.fn(async () => undefined),
}));
vi.mock('./build', () => ({ buildShareHtml: mocks.build }));
vi.mock('./crypto', () => ({ hasWebCrypto: () => true, generateKey: mocks.generateKey, encryptHtml: mocks.encryptHtml }));
vi.mock('./api', async (orig) => ({ ...(await orig<typeof import('./api')>()), createShare: mocks.createShare, listShares: mocks.listShares, listSharesForCase: mocks.listSharesForCase, revokeShare: mocks.revokeShare }));
vi.mock('@/features/drive/fullPhotos', async (orig) => ({ ...(await orig<typeof import('@/features/drive/fullPhotos')>()), ensureFullPhotos: mocks.ensureFullPhotos }));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<typeof import('@/features/sync/caseEvents')>()), trackFeature: mocks.track }));

import { ShareDialog } from './ShareDialog';

vi.setConfig({ testTimeout: 20000 });

const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const CIPHERTEXT = new Uint8Array([9, 8, 7]);
const NOW = Date.now();
const DAY = 86_400_000;

const dto = (id: string): ShareDto => ({ id, createdAt: NOW, firstOpenedAt: null, diesAt: NOW + 7 * DAY, size: 1000, openCount: 0, lastOpenedAt: null, caseRef: null, keyBox: null, scope: null, hidePatient: null });
const answer = (over: Partial<ChargeResponse> = {}): ChargeResponse => ({ source: 'trial', charged: 0, alreadyCharged: false, cycle: 1, reason: 'first', chargedAt: NOW, licence: 'fresh-licence', ...over });
function claims(quota: Partial<LicenceClaims['quota']> = {}, over: Partial<LicenceClaims> = {}): LicenceClaims {
  return {
    v: 2,
    sub: 'u',
    name: 'Dr',
    plan: { id: 'trial', name: 'Free trial', billing: null },
    features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: false, templates: true },
    quota: { monthlyLimit: null, usedThisPeriod: 0, periodStart: 0, periodEnd: 0, bonusRemaining: 0, trialLimit: 3, trialUsed: 0, isTrial: true, ...quota },
    subscriptionEnd: null,
    countRule: 'export',
    offlineUntil: NOW + DAY,
    serverTime: NOW,
    iat: 0,
    exp: 0,
    ...over,
  } as LicenceClaims;
}

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId = '';
let n = 0;
let c: CaseRecord;
const applyLicence = vi.fn(async () => undefined);
const refresh = vi.fn(async () => undefined);
let charge: ReturnType<typeof vi.spyOn>;

const settle = (ms = 40) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const body = () => document.body.textContent ?? '';
const q = (sel: string) => document.body.querySelector<HTMLElement>(sel);
const click = (el: Element | null | undefined) => act(async () => void (el as HTMLElement).click());
const createBtn = () => q('[data-testid="share-create"]') as HTMLButtonElement;
const tryAgain = () => [...document.body.querySelectorAll('button')].find((b) => b.textContent === 'Try again');
async function mountDialog(theCase: CaseRecord) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<ShareDialog open onOpenChange={vi.fn()} c={theCase} sp={getSpecialty(theCase.specialty)} photos={[]} />));
  await settle(60);
}
async function unmountDialog() {
  await act(async () => root!.unmount());
  host!.remove();
  document.body.innerHTML = '';
  root = host = null;
}
async function render(caseOver: Partial<CaseRecord> = {}) {
  c = makeCase('case-1', 5000, { exportedAt: null, ...caseOver });
  await db.cases.put(c);
  await mountDialog(c);
}
const stored = () => db.cases.get('case-1');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  userId = `share-charge-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  for (const m of Object.values(mocks)) m.mockReset();
  mocks.build.mockImplementation(async () => ({ html: '<html>secret case page</html>', bytes: 600_000, hasFacePhotos: false }));
  mocks.createShare.mockImplementation(async () => dto('NEWIDNEWIDNEWID1'));
  mocks.listShares.mockImplementation(async () => ({ shares: [], active: 0, max: 5 }));
  mocks.listSharesForCase.mockImplementation(async () => []);
  mocks.revokeShare.mockImplementation(async () => true);
  mocks.generateKey.mockImplementation(async () => ({ key: {} as CryptoKey, keyB64: KEY }));
  mocks.encryptHtml.mockImplementation(async () => CIPHERTEXT);
  mocks.ensureFullPhotos.mockImplementation(async () => undefined);
  applyLicence.mockClear();
  refresh.mockClear();
  useSession.setState({ online: true, licence: claims(), applyLicence, refresh } as never);
  useQuotaDialog.getState().hide();
  useEditor.setState({ c: null, photos: [], loading: false, missing: false });
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  charge = vi.spyOn(api, 'charge').mockResolvedValue(answer());
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  document.body.innerHTML = '';
  useEditor.setState({ c: null, photos: [] });
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
  closeUserDb();
  await deleteUserDb(userId);
});

describe('the cost line', () => {
  it('a case that was never charged says what its first link uses and that it counts as its export', async () => {
    await render();
    const line = q('[data-testid="share-cost"]')!;
    expect(line.textContent).toContain('Uses 1 of your free trial cases');
    expect(line.textContent).toContain("This also counts as this case's export. More links and re-exports of this case are free until");
    expect(charge).not.toHaveBeenCalled();
  });

  it('says where the case comes from: a plan case, the wallet', async () => {
    useSession.setState({ licence: claims({ isTrial: false, monthlyLimit: 10, usedThisPeriod: 2 }, { plan: { id: 'pro', name: 'Pro', billing: 'monthly' } as never }) });
    await render();
    expect(q('[data-testid="share-cost"]')!.textContent).toContain('Uses 1 case from your plan');
    await unmountDialog();
    useSession.setState({ licence: claims({ trialUsed: 3 }, { wallet: { balance: 1000, pricePerCase: 500, enabled: true } as never }) });
    await render();
    expect(q('[data-testid="share-cost"]')!.textContent).toContain('Uses 1 credit');
  });

  it('a case that is already charged shows nothing new, and never asks the server', async () => {
    await render({ countedAt: NOW - DAY, charge: { cycle: 1, chargedAt: NOW - DAY, photoHashes: [] } });
    expect(q('[data-testid="share-cost"]')).toBeNull();
    expect(q('[data-testid="out-of-cases"]')).toBeNull();
    await click(createBtn());
    await settle(100);
    expect(charge).not.toHaveBeenCalled();
    expect(body()).toContain('Your link is ready');
    expect(mocks.createShare).toHaveBeenCalledTimes(1);
  });

  it('is in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    await render();
    const line = q('[data-testid="share-cost"]')!;
    expect(line.textContent).toContain('تُخصم حالة واحدة من حالاتك التجريبية المجانية');
    expect(line.textContent).toContain('يُحسب هذا أيضًا تصديرًا لهذه الحالة');
  });

  it('an old licence card (no quota numbers) says nothing', async () => {
    useSession.setState({ licence: { ...claims(), quota: undefined } as unknown as LicenceClaims });
    await render();
    expect(q('[data-testid="share-cost"]')).toBeNull();
  });
});

describe('the first link of a case that was never charged', () => {
  it('asks the server for the case BEFORE anything is uploaded, as an export would, and keeps the answer on the case', async () => {
    const order: string[] = [];
    charge.mockImplementation(async () => {
      order.push('charge');
      return answer({ chargedAt: NOW - 5 });
    });
    mocks.createShare.mockImplementation(async () => {
      order.push('upload');
      return dto('NEWIDNEWIDNEWID1');
    });
    await render();
    await click(createBtn());
    await settle(150);
    expect(order).toEqual(['charge', 'upload']);
    expect(charge).toHaveBeenCalledTimes(1);
    // Exactly the export request: the case's anonymous id, cycle 1, "first". Nothing about the link, its key or the page.
    const sent = charge.mock.calls[0]![0] as Record<string, unknown>;
    expect(Object.keys(sent).sort()).toEqual(['caseRef', 'cycle', 'reason']);
    expect(sent).toMatchObject({ cycle: 1, reason: 'first' });
    expect(JSON.stringify(charge.mock.calls)).not.toContain(KEY);
    expect(applyLicence).toHaveBeenCalledWith('fresh-licence');
    expect(body()).toContain('Your link is ready');
    // The case remembers the charge (like an export does) but is NOT marked exported.
    const row = (await stored())!;
    expect(row.countedAt).toBe(NOW - 5);
    expect(row.charge).toMatchObject({ cycle: 1, chargedAt: NOW - 5 });
    expect(row.exportedAt).toBeNull();
    // The usage events: the link is counted, an export is not.
    expect(mocks.track).toHaveBeenCalledWith('share_link', c.specialty);
    expect(mocks.track).not.toHaveBeenCalledWith('case_exported', expect.anything());
  });

  it('the upload is the locked page only: no readable case content leaves the device', async () => {
    await render();
    await click(createBtn());
    await settle(150);
    expect(mocks.encryptHtml).toHaveBeenCalledTimes(1);
    expect(mocks.createShare).toHaveBeenCalledWith(CIPHERTEXT, expect.objectContaining({ replace: true, scope: 'highlights', hidePatient: true }));
    expect(JSON.stringify(charge.mock.calls)).not.toContain('secret case page');
  });

  it('a failed upload after the charge: trying again charges nothing more', async () => {
    mocks.createShare.mockRejectedValueOnce(new Error('network'));
    await render();
    await click(createBtn());
    await settle(150);
    expect(charge).toHaveBeenCalledTimes(1);
    expect(q('[data-testid="share-problem"]')!.getAttribute('data-problem')).toBe('failed');
    expect((await stored())!.charge).toMatchObject({ cycle: 1 });
    await click(tryAgain());
    await settle(150);
    expect(charge).toHaveBeenCalledTimes(1);
    expect(mocks.createShare).toHaveBeenCalledTimes(2);
    expect(body()).toContain('Your link is ready');
  });

  it('a second link of the same case, and an export afterwards, are not charged again', async () => {
    await render();
    await click(createBtn());
    await settle(150);
    expect(charge).toHaveBeenCalledTimes(1);
    // The export's own plan now sees a charge inside the free window: free.
    const row = (await stored())!;
    expect(planForCase(row, { claims: claims(), countRule: 'export', pendingLocal: 0, now: Date.now(), currentHashes: null }).kind).toBe('free');
    // A new dialog on the same case (another link) asks nothing.
    await unmountDialog();
    c = row;
    await mountDialog(row);
    expect(q('[data-testid="share-cost"]')).toBeNull();
    await click(createBtn());
    await settle(150);
    expect(charge).toHaveBeenCalledTimes(1);
    expect(mocks.createShare).toHaveBeenCalledTimes(2);
  });

  it('a stale copy of the case (no charge memory) cannot charge again: the saved case is the truth', async () => {
    await render();
    await db.cases.update('case-1', { countedAt: NOW - 1000, charge: { cycle: 1, chargedAt: NOW - 1000, photoHashes: [] } });
    await click(createBtn());
    await settle(150);
    expect(charge).not.toHaveBeenCalled();
    expect(mocks.createShare).toHaveBeenCalledTimes(1);
  });

  it('saves the charge in the open editor without adding to its undo history', async () => {
    await render();
    useEditor.setState({ c: { ...c }, photos: [], loading: false, missing: false, past: [], future: [] } as never);
    await click(createBtn());
    await settle(150);
    const editorCase = useEditor.getState().c!;
    expect(editorCase.charge).toMatchObject({ cycle: 1 });
    expect(editorCase.countedAt).toBeTruthy();
    expect(useEditor.getState().past).toEqual([]);
    expect(editorCase.exportedAt).toBeNull();
    expect((await stored())!.charge).toMatchObject({ cycle: 1 });
  });

  it('when the server says the case was already charged (another device) the same memory is kept and nothing more is taken', async () => {
    charge.mockResolvedValue(answer({ alreadyCharged: true, chargedAt: NOW - 3 * DAY }));
    await render();
    await click(createBtn());
    await settle(150);
    expect(charge).toHaveBeenCalledTimes(1);
    expect((await stored())!.charge).toMatchObject({ chargedAt: NOW - 3 * DAY });
    expect(body()).toContain('Your link is ready');
  });

  it('an old licence card and a case never charged: the server still takes the first case', async () => {
    useSession.setState({ licence: { ...claims(), quota: undefined } as unknown as LicenceClaims });
    await render();
    await click(createBtn());
    await settle(150);
    expect(charge).toHaveBeenCalledTimes(1);
    expect(mocks.createShare).toHaveBeenCalledTimes(1);
  });

  it('nobody is charged for a page that could not be made (too large): the charge comes after the checks', async () => {
    mocks.build.mockImplementation(async () => ({ html: 'x', bytes: 50 * 1024 * 1024, hasFacePhotos: false }));
    await render();
    await click(createBtn());
    await settle(100);
    expect(q('[data-testid="share-problem"]')!.getAttribute('data-problem')).toBe('too_large');
    expect(charge).not.toHaveBeenCalled();
    expect((await stored())!.charge).toBeNull();
  });
});

describe('when the case cannot be paid for', () => {
  it('a used-up free trial: the Recharge card, the button is off, nothing is asked or uploaded, no second dialog opens', async () => {
    useSession.setState({ licence: claims({ trialUsed: 3 }) });
    await render();
    expect(q('[data-testid="out-of-cases"]')!.textContent).toContain('You have used all your free trial cases. Recharge to share this case.');
    expect(q('[data-testid="out-of-cases"]')!.textContent).toContain('Recharge');
    expect(createBtn().disabled).toBe(true);
    expect(charge).not.toHaveBeenCalled();
    expect(mocks.createShare).not.toHaveBeenCalled();
    expect(useQuotaDialog.getState().reason).toBeNull();
  });

  it('a plan the card shows as used up still asks the server (a paid renewal may start); its refusal shows the Recharge card inside the dialog', async () => {
    useSession.setState({ licence: claims({ isTrial: false, monthlyLimit: 10, usedThisPeriod: 10 }, { plan: { id: 'pro', name: 'Pro', billing: 'monthly' } as never }) });
    charge.mockRejectedValue(new ApiError(402, 'no_allowance', 'no', { reason: 'limit_reached', canTopUp: 'true' }));
    await render();
    expect(createBtn().disabled).toBe(false);
    await click(createBtn());
    await settle(150);
    expect(charge).toHaveBeenCalledTimes(1);
    expect(mocks.createShare).not.toHaveBeenCalled();
    expect(q('[data-testid="out-of-cases"]')!.textContent).toContain('You have no cases left. Recharge to share this case.');
    expect(useQuotaDialog.getState().reason).toBeNull();
    expect((await stored())!.charge).toBeNull();
    expect(body()).not.toContain('Your link is ready');
  });

  it('the connection drops at the moment of charging: nothing charged, nothing uploaded, a plain message and a Try again', async () => {
    charge.mockRejectedValueOnce(new ApiError(0, 'offline'));
    await render();
    await click(createBtn());
    await settle(150);
    expect(q('[data-testid="share-problem"]')!.getAttribute('data-problem')).toBe('charge_offline');
    expect(body()).toContain('nothing was charged and no link was made');
    expect(mocks.createShare).not.toHaveBeenCalled();
    expect((await stored())!.charge).toBeNull();
    await click(tryAgain());
    await settle(150);
    expect(charge).toHaveBeenCalledTimes(2);
    expect(body()).toContain('Your link is ready');
  });

  it('any other refusal: a plain message and a Try again', async () => {
    charge.mockRejectedValueOnce(new ApiError(403, 'account_suspended'));
    await render();
    await click(createBtn());
    await settle(150);
    expect(q('[data-testid="share-problem"]')!.getAttribute('data-problem')).toBe('charge_error');
    expect(mocks.createShare).not.toHaveBeenCalled();
    expect(tryAgain()).toBeDefined();
  });

  it('offline from the start: the cost line says a connection is needed, Create is off, nothing is asked', async () => {
    useSession.setState({ online: false });
    await render();
    expect(createBtn().disabled).toBe(true);
    expect(q('[data-testid="share-offline"]')!.textContent).toBe('Sharing a link needs the internet.');
    expect(q('[data-testid="share-cost"]')!.textContent).toContain('You are offline. Connect to the internet for a moment to use it.');
    expect(charge).not.toHaveBeenCalled();
  });

  it('the blocked card is in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    useSession.setState({ licence: claims({ trialUsed: 3 }) });
    await render();
    expect(q('[data-testid="out-of-cases"]')!.textContent).toContain('استخدمتَ كل حالاتك التجريبية المجانية. اشحن رصيدك لتشارك هذه الحالة.');
  });
});
