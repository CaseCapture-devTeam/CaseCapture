import { MemoryRouter } from 'react-router-dom';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShareDto } from '@casecapture/shared';
import i18n from '@/i18n';
import { getSpecialty } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { makeCase } from '@/features/drive/fakeDrive';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import type { CaseRecord } from '@/domain/types';

const mocks = vi.hoisted(() => ({
  build: vi.fn(),
  createShare: vi.fn(),
  listShares: vi.fn(),
  listSharesForCase: vi.fn(),
  revokeShare: vi.fn(),
  putShareOptions: vi.fn(),
  putSharePdf: vi.fn(),
  registerShareExtra: vi.fn(),
  chargeExtra: vi.fn(),
  chargeDownload: vi.fn(),
  buildPdf: vi.fn(),
  wrap: vi.fn(),
  getMine: vi.fn(),
  toast: vi.fn(),
  confirm: vi.fn(async () => true),
}));
vi.mock('./build', () => ({ buildShareHtml: mocks.build }));
vi.mock('./crypto', () => ({ hasWebCrypto: () => true, generateKey: async () => ({ key: {} as CryptoKey, keyB64: 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8' }), encryptHtml: async () => new Uint8Array([1, 2, 3]) }));
vi.mock('./api', async (orig) => ({
  ...(await orig<typeof import('./api')>()),
  createShare: mocks.createShare,
  listShares: mocks.listShares,
  listSharesForCase: mocks.listSharesForCase,
  revokeShare: mocks.revokeShare,
  putShareOptions: mocks.putShareOptions,
  putSharePdf: mocks.putSharePdf,
  registerShareExtra: mocks.registerShareExtra,
  fetchShareInsights: async () => ({ opens: 16, people: 9, places: [{ name: 'Cairo', country: 'EG', count: 7 }, { name: 'Giza', country: 'EG', count: 2 }], devices: { phone: 12, tablet: 0, pc: 4 }, readToEnd: 5, zoomed: [{ label: 'Frontal smile', count: 4 }], days: Array.from({ length: 14 }, (_, i) => i % 3), asked: 0, downloaded: 0 }),
  listShareAsks: async () => [],
}));
vi.mock('./credits', () => ({ chargeShareExtra: mocks.chargeExtra, chargeShareDownload: mocks.chargeDownload, newExtraId: () => '7d0f0c1e-5b7a-4b3e-9a55-0a1b2c3d4e5f' }));
vi.mock('./pdf', () => ({ buildLockedSharePdf: mocks.buildPdf }));
vi.mock('./pwLock', () => ({ wrapKeyWithPassword: mocks.wrap, unwrapKeyWithPassword: async () => null }));
vi.mock('@/features/portfolio/api', async (orig) => ({ ...(await orig<typeof import('@/features/portfolio/api')>()), getMine: mocks.getMine }));
vi.mock('@/features/drive/fullPhotos', async (orig) => ({ ...(await orig<typeof import('@/features/drive/fullPhotos')>()), ensureFullPhotos: async () => undefined }));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<typeof import('@/features/sync/caseEvents')>()), trackFeature: async () => undefined }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast, confirmDialog: mocks.confirm }));

import { ShareDialog } from './ShareDialog';
import { ShareCreateError } from './api';
import { rememberShare, loadShares } from './store';

vi.setConfig({ testTimeout: 20000 });

const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const NEW_ID = 'NEWIDNEWIDNEWID1';
const DAY = 86_400_000;
const dto = (id: string, over: Partial<ShareDto> = {}): ShareDto => ({ id, createdAt: Date.now() - 1000, firstOpenedAt: null, diesAt: Date.now() + 7 * DAY, size: 1000, openCount: 0, lastOpenedAt: null, caseRef: null, keyBox: null, scope: null, hidePatient: null, ...over });

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId = '';
let n = 0;
let c: CaseRecord;

async function render() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<ShareDialog open onOpenChange={() => undefined} c={c} sp={getSpecialty(c.specialty)} photos={[]} />));
  await settle();
}
const settle = (ms = 40) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const body = () => document.body.textContent ?? '';
const q = (sel: string) => document.body.querySelector<HTMLElement>(sel);
const all = (sel: string) => [...document.body.querySelectorAll<HTMLElement>(sel)];
const click = (el: Element | null | undefined) => act(async () => void (el as HTMLElement).click());
const create = () => q('[data-testid="share-create"]') as HTMLButtonElement;
const setText = async (el: HTMLInputElement, value: string) => {
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

const list = (over: Record<string, unknown> = {}) => ({ shares: [], active: 0, max: 5, baseMax: 5, plan: 'basic', extras: 0, pro: false, ...over });

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  userId = `share-income-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  c = makeCase('case-1', 5000, { exportedAt: 4000 });
  Object.values(mocks).forEach((m) => 'mockReset' in m && m.mockReset());
  mocks.build.mockImplementation(async () => ({ html: '<html></html>', bytes: 600_000, hasFacePhotos: false }));
  mocks.createShare.mockImplementation(async () => dto(NEW_ID));
  mocks.listShares.mockImplementation(async () => list());
  mocks.listSharesForCase.mockImplementation(async () => []);
  mocks.revokeShare.mockImplementation(async () => true);
  mocks.putShareOptions.mockImplementation(async (id: string, b: Record<string, unknown>) => dto(id, { slug: (b.slug as string) ?? null, handle: 'yousef', noExpiry: b.noExpiry === true, hasPassword: !!b.pwBox }));
  mocks.putSharePdf.mockImplementation(async (id: string) => dto(id, { download: true }));
  mocks.registerShareExtra.mockImplementation(async () => ({ extra: { id: 'x', shareId: null, startsAt: 1, endsAt: 2 }, active: 5, max: 6 }));
  mocks.chargeExtra.mockImplementation(async () => ({ ok: true, alreadyCharged: false, source: 'plan' }));
  mocks.chargeDownload.mockImplementation(async () => ({ ok: true, alreadyCharged: false, source: 'plan' }));
  mocks.buildPdf.mockImplementation(async () => new Uint8Array([9, 9, 9]));
  mocks.wrap.mockImplementation(async () => `v1.310000.${'a'.repeat(22)}.${'b'.repeat(86)}`);
  mocks.getMine.mockImplementation(async () => ({ page: { handle: 'yousef' } }));
  mocks.confirm.mockImplementation(async () => true);
  useSession.setState({ online: true, licence: null });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
  closeUserDb();
  await deleteUserDb(userId);
});

const five = () => Array.from({ length: 5 }, (_, i) => dto(`LIVELIVELIVELIV${i}`, { createdAt: Date.now() - (i + 1) * 1000, firstOpenedAt: Date.now() - 500, openCount: 2 }));

describe('how many live links', () => {
  it('shows "3 of 5 live links" with the plan and what Pro holds while there is room', async () => {
    mocks.listShares.mockImplementation(async () => list({ shares: five().slice(0, 3), active: 3 }));
    await render();
    const meter = q('[data-testid="share-meter"]')!;
    expect(meter.textContent).toContain('3 of 5 live links');
    expect(meter.textContent).toContain('Basic plan');
    expect(meter.textContent).toContain('2 spots left');
    expect(meter.textContent).toContain('Pro holds 15');
    expect(q('[data-testid="share-full"]')).toBeNull();
    expect(create().disabled).toBe(false);
  });

  it('a Pro dentist sees no upsell: "Pro holds ..." is not said', async () => {
    mocks.listShares.mockImplementation(async () => list({ plan: 'pro', pro: true, max: 15, baseMax: 15, active: 2, shares: five().slice(0, 2) }));
    await render();
    expect(q('[data-testid="share-meter"]')!.textContent).toContain('2 of 15 live links');
    expect(q('[data-testid="share-meter"]')!.textContent).not.toContain('Pro holds');
  });

  it('when full: the box, Upgrade to Pro (a link to the plans), One more link, and the list with Remove; Create is off', async () => {
    mocks.listShares.mockImplementation(async () => list({ shares: five(), active: 5 }));
    await render();
    const box = q('[data-testid="share-full"]')!;
    expect(box.textContent).toContain('Your Basic plan holds 5 live links. Pro holds 15.');
    expect(q('[data-testid="share-upgrade"]')!.getAttribute('href')).toBe('/subscription');
    expect(q('[data-testid="share-extra-open"]')!.textContent).toContain('One more link · 1 credit for 30 days');
    expect(all('[data-testid="share-limit-list"] li[data-share-id]')).toHaveLength(5);
    expect(create().disabled).toBe(true);
  });

  it('a link made on another device shows the name of its case when the case is on this device ("Made on another device" only when it is not)', async () => {
    const REF = '7d0f0c1e-5b7a-4b3e-9a55-0a1b2c3d4e5f';
    await db.cases.put({ ...makeCase('case-2', 5000, {}), syncId: REF, patient: { ...makeCase('case-2', 5000, {}).patient, name: 'Layla Hassan' } });
    const links = five();
    links[0] = { ...links[0]!, caseRef: REF };
    mocks.listShares.mockImplementation(async () => list({ shares: links, active: 5 }));
    await render();
    const rows = all('[data-testid="share-limit-list"] li[data-share-id]');
    expect(rows[0]!.textContent).toContain('Layla Hassan');
    expect(rows[0]!.textContent).not.toContain('Made on another device');
    expect(rows.slice(1).every((r) => r.textContent!.includes('Made on another device'))).toBe(true);
  });

  it('the same in Arabic, right to left numbers kept left to right', async () => {
    await i18n.changeLanguage('ar');
    mocks.listShares.mockImplementation(async () => list({ shares: five(), active: 5 }));
    await render();
    expect(q('[data-testid="share-full"]')!.textContent).toContain('تتسع لـ 5 رابط فعّال');
    expect(q('[data-testid="share-extra-open"]')!.textContent).toContain('رصيد واحد');
  });

  it('a link that rides on an extra reads "Extra · ends ... · Renew"', async () => {
    const ends = Date.now() + 10 * DAY;
    mocks.listShares.mockImplementation(async () => list({ shares: [dto('EXTRAEXTRAEXTRA1', { extraEndsAt: ends }), ...five()], active: 6, max: 6, extras: 1 }));
    await render();
    const row = q('[data-testid="share-limit-list"] li[data-share-id="EXTRAEXTRAEXTRA1"]')!;
    expect(row.textContent).toContain('Extra');
    expect(row.textContent).toContain('ends');
    expect(row.querySelector('[data-testid="share-extra-renew"]')!.textContent).toContain('Renew');
  });

  it('a server "too many links" at the moment of creating (another device was faster) shows the full box too', async () => {
    mocks.createShare.mockRejectedValueOnce(new ShareCreateError('limit_active'));
    await render();
    await click(create());
    await settle();
    expect(q('[data-testid="share-problem"]')!.getAttribute('data-problem')).toBe('limit_active');
  });
});

describe('One more link', () => {
  beforeEach(() => {
    mocks.listShares.mockImplementation(async () => list({ shares: five(), active: 5 }));
  });

  it('asks first (1 credit, EGP 20, renew or let it end), charges once, registers the extra, and opens the way', async () => {
    await render();
    await click(q('[data-testid="share-extra-open"]'));
    const sheet = q('[data-testid="share-extra-sheet"]')!;
    expect(sheet.textContent).toContain('1 credit (EGP 20)');
    expect(sheet.textContent).toContain('Renew or let it end');
    mocks.listShares.mockImplementation(async () => list({ shares: five(), active: 5, max: 6, extras: 1 }));
    await click(q('[data-testid="share-extra-confirm"]'));
    await settle();
    expect(mocks.chargeExtra).toHaveBeenCalledWith('7d0f0c1e-5b7a-4b3e-9a55-0a1b2c3d4e5f');
    expect(mocks.registerShareExtra).toHaveBeenCalledWith('7d0f0c1e-5b7a-4b3e-9a55-0a1b2c3d4e5f', undefined);
    expect(q('[data-testid="share-full"]')).toBeNull();
    expect(q('[data-testid="share-meter"]')!.textContent).toContain('5 of 6 live links');
    expect(create().disabled).toBe(false);
  });

  it('cancel charges nothing', async () => {
    await render();
    await click(q('[data-testid="share-extra-open"]'));
    await click(all('button').find((b) => b.textContent === 'Cancel'));
    expect(mocks.chargeExtra).not.toHaveBeenCalled();
  });

  it('no credit left: says so and nothing is registered; a later try uses a fresh reference', async () => {
    mocks.chargeExtra.mockImplementationOnce(async () => ({ ok: false, why: 'no_allowance', reason: 'limit_reached' }));
    await render();
    await click(q('[data-testid="share-extra-open"]'));
    await click(q('[data-testid="share-extra-confirm"]'));
    await settle();
    expect(body()).toContain('You have no credit left for this. Recharge, then try again.');
    expect(mocks.registerShareExtra).not.toHaveBeenCalled();
  });

  it('a registration that failed after the charge is retried with the SAME reference (never charged twice)', async () => {
    mocks.registerShareExtra.mockRejectedValueOnce(new Error('network'));
    await render();
    await click(q('[data-testid="share-extra-open"]'));
    await click(q('[data-testid="share-extra-confirm"]'));
    await settle();
    expect(body()).toContain('That did not work.');
    await click(q('[data-testid="share-extra-confirm"]'));
    await settle();
    expect(mocks.chargeExtra).toHaveBeenCalledTimes(2);
    expect(new Set(mocks.chargeExtra.mock.calls.map((a) => a[0])).size).toBe(1);
    expect(mocks.registerShareExtra).toHaveBeenCalledTimes(2);
  });

  it('Renew on a link renews that link\'s extra', async () => {
    mocks.listShares.mockImplementation(async () => list({ shares: [dto('EXTRAEXTRAEXTRA1', { extraEndsAt: Date.now() + 5 * DAY }), ...five().slice(0, 4)], active: 5, max: 5, extras: 1, baseMax: 4 }));
    await render();
    await click(q('[data-testid="share-extra-renew"]'));
    expect(body()).toContain('Renew this extra link?');
    await click(q('[data-testid="share-extra-confirm"]'));
    await settle();
    expect(mocks.registerShareExtra).toHaveBeenCalledWith('7d0f0c1e-5b7a-4b3e-9a55-0a1b2c3d4e5f', 'EXTRAEXTRAEXTRA1');
  });
});

describe('link options', () => {
  it('a Basic dentist sees No expiry and Password with a Pro badge, switched off, and one line about Pro', async () => {
    await render();
    const panel = q('[data-testid="share-options"]')!;
    expect(panel.textContent).toContain('No expiry');
    expect(panel.textContent).toContain('Password');
    expect(all('[data-testid="share-options"] span').filter((s) => s.textContent === 'Pro').length).toBeGreaterThanOrEqual(3);
    expect((q('#share-opt-noexpiry') as HTMLButtonElement).disabled).toBe(true);
    expect((q('#share-opt-password') as HTMLButtonElement).disabled).toBe(true);
    expect(q('[data-testid="share-options-upgrade"]')!.textContent).toContain('Pro gives your link a readable address, no expiry and a password.');
    expect(panel.textContent).toContain('Pro: included. Basic: 1 credit (EGP 20) for this link.');
  });

  it('Pro: no expiry, a password and the readable name are saved after the link is made; the key is locked by the password on the device', async () => {
    mocks.listShares.mockImplementation(async () => list({ plan: 'pro', pro: true, max: 15, baseMax: 15 }));
    await render();
    await click(q('#share-opt-noexpiry'));
    await click(q('#share-opt-password'));
    await setText(q('[data-testid="share-pw-input"]') as HTMLInputElement, 'abc123');
    await click(create());
    await settle();
    expect(mocks.wrap).toHaveBeenCalledWith(KEY, 'abc123');
    expect(mocks.putShareOptions).toHaveBeenCalledWith(NEW_ID, expect.objectContaining({ noExpiry: true, pwBox: expect.stringMatching(/^v1\./), slug: expect.stringMatching(/^[a-z0-9-]+$/) }));
    // a password link is given WITHOUT the key part
    const url = (q('[data-testid="share-url"]') as HTMLInputElement).value;
    expect(url).toContain('/dr/yousef/');
    expect(url).not.toContain('#');
    expect((await loadShares('case-1'))[0]!.pw).toBe(true);
  });

  it('a password shorter than six characters keeps Create off', async () => {
    mocks.listShares.mockImplementation(async () => list({ plan: 'pro', pro: true, max: 15, baseMax: 15 }));
    await render();
    await click(q('#share-opt-password'));
    await setText(q('[data-testid="share-pw-input"]') as HTMLInputElement, 'abc');
    expect(create().disabled).toBe(true);
    await setText(q('[data-testid="share-pw-input"]') as HTMLInputElement, 'abc123');
    expect(create().disabled).toBe(false);
  });

  it('a Pro dentist with no public address is offered to choose one', async () => {
    mocks.getMine.mockImplementation(async () => ({ page: null }));
    mocks.listShares.mockImplementation(async () => list({ plan: 'pro', pro: true, max: 15, baseMax: 15 }));
    await render();
    expect(q('[data-testid="share-handle-picker"]')!.textContent).toContain('Choose your public address first');
  });

  it('a choice that could not be saved is said, the link is made anyway', async () => {
    mocks.putShareOptions.mockRejectedValue(new Error('x'));
    mocks.listShares.mockImplementation(async () => list({ plan: 'pro', pro: true, max: 15, baseMax: 15 }));
    await render();
    await vi.waitFor(() => expect(mocks.getMine).toHaveBeenCalled());
    await click(q('#share-opt-noexpiry'));
    await click(create());
    await settle();
    expect(mocks.toast).toHaveBeenCalledWith(expect.stringContaining('one of its options could not be saved'), expect.anything());
    expect(body()).toContain('Your link is ready');
  });
});

describe('Allow download', () => {
  it('Pro: the PDF is built and uploaded with nothing to pay', async () => {
    mocks.listShares.mockImplementation(async () => list({ plan: 'pro', pro: true, max: 15, baseMax: 15 }));
    await render();
    await click(q('#share-opt-download'));
    await click(create());
    await settle();
    expect(mocks.chargeDownload).not.toHaveBeenCalled();
    expect(mocks.buildPdf).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.anything(), expect.objectContaining({ hidePatient: true, scope: 'highlights', keyB64: KEY }));
    expect(mocks.putSharePdf).toHaveBeenCalledWith(NEW_ID, new Uint8Array([9, 9, 9]));
  });

  it('Basic: one credit for this link is charged first, then the PDF goes up', async () => {
    await render();
    await click(q('#share-opt-download'));
    await click(create());
    await settle();
    expect(mocks.chargeDownload).toHaveBeenCalledWith(NEW_ID);
    expect(mocks.putSharePdf).toHaveBeenCalled();
    expect(mocks.chargeDownload.mock.invocationCallOrder[0]!).toBeLessThan(mocks.putSharePdf.mock.invocationCallOrder[0]!);
  });

  it('Basic with no credit: no PDF, a plain message, the link is made', async () => {
    mocks.chargeDownload.mockImplementation(async () => ({ ok: false, why: 'no_allowance', reason: 'limit_reached' }));
    await render();
    await click(q('#share-opt-download'));
    await click(create());
    await settle();
    expect(mocks.buildPdf).not.toHaveBeenCalled();
    expect(mocks.toast).toHaveBeenCalledWith(expect.stringContaining('no credit left for the PDF download'), expect.anything());
    expect(body()).toContain('Your link is ready');
  });
});

describe('links of this case', () => {
  it('shows the link insights for Pro and the one-line teaser for Basic', async () => {
    const mine = dto('MINEMINEMINEMIN1', { caseRef: 'ref', keyBox: 'box', openCount: 16, firstOpenedAt: Date.now() - 1000 });
    await rememberShare({ shareId: mine.id, caseId: 'case-1', key: KEY, hidePatient: true, scope: 'highlights', createdAt: Date.now(), diesAt: Date.now() + DAY });
    mocks.listSharesForCase.mockImplementation(async () => [mine]);
    mocks.listShares.mockImplementation(async () => list({ plan: 'pro', pro: true, max: 15, baseMax: 15, shares: [mine], active: 1 }));
    await render();
    const insights = q('[data-testid="insights"]')!;
    expect(insights.textContent).toContain('Opened 16 times by 9 people');
    expect(insights.textContent).toContain('Cairo 7 · Giza 2');
    expect(insights.textContent).toContain('12 phone · 4 PC');
    expect(insights.textContent).toContain('5 of 9 read to the end');
    expect(insights.textContent).toContain('Photos zoomed most: Frontal smile');
    expect(q('[data-testid="insights-spark"]')).not.toBeNull();
    // Basic
    await act(async () => root!.unmount());
    host!.remove();
    document.body.innerHTML = '';
    mocks.listShares.mockImplementation(async () => list({ shares: [mine], active: 1 }));
    await render();
    expect(q('[data-testid="insights"]')).toBeNull();
    expect(q('[data-testid="insights-teaser"]')!.textContent).toContain('See who opened it, from where and what they looked at.');
  });

  it('a Pro link with a readable name shows its address and Edit name, which saves the new name', async () => {
    const mine = dto('MINEMINEMINEMIN1', { caseRef: 'ref', keyBox: 'box', slug: 'class-ii-case', handle: 'yousef' });
    await rememberShare({ shareId: mine.id, caseId: 'case-1', key: KEY, hidePatient: true, scope: 'highlights', createdAt: Date.now(), diesAt: Date.now() + DAY });
    mocks.listSharesForCase.mockImplementation(async () => [mine]);
    mocks.listShares.mockImplementation(async () => list({ plan: 'pro', pro: true, max: 15, baseMax: 15, shares: [mine], active: 1 }));
    await render();
    expect((q('[data-testid="share-url"]') as HTMLInputElement).value).toBe(`${window.location.origin}/dr/yousef/class-ii-case#${KEY}`);
    await click(q('[data-testid="share-edit-name"]'));
    await setText(q(`#share-name-${mine.id}`) as HTMLInputElement, 'my-new-name');
    await click(all('[data-testid="share-name-form"] button').find((b) => b.textContent === 'Save'));
    await settle();
    expect(mocks.putShareOptions).toHaveBeenCalledWith(mine.id, { slug: 'my-new-name' });
  });
});

describe('inside the app (a router around the dialog)', () => {
  it('the Upgrade button is a router link and the dialog still works', async () => {
    mocks.listShares.mockImplementation(async () => list({ shares: five(), active: 5 }));
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root!.render(<MemoryRouter><ShareDialog open onOpenChange={() => undefined} c={c} sp={getSpecialty(c.specialty)} photos={[]} /></MemoryRouter>));
    await settle();
    expect(q('[data-testid="share-upgrade"]')!.getAttribute('href')).toBe('/subscription');
  });
});
