import { webcrypto } from 'node:crypto';
import { Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES } from '@casecapture/shared';
import i18n from '@/i18n';
import { setAccessToken } from '@/features/auth/api';
import { useAppConfig } from '@/features/appconfig/store';
import { useSession } from '@/features/auth/session';
import { getCase } from '@/features/cases/repo';
import { parseJourney } from '@/features/cases/journey';
import type { CaseRecord } from '@/domain/types';
import { openUserDb } from '@/storage/db';
import { AppLinkSection } from './AppLinkSection';
import AppLinkPage from './AppLinkPage';
import { emulateLinks } from './linkServer';
import { flush, harness, setLanguage } from '../testKit';
import { leadWorld, signInAs } from '../uiWorld';
import { NAME_MARKER, type Person, type World } from '../teamHarness';
import { setTeamStore } from '../useTeam';
import { syncNow } from '../lead/engine';

/**
 * The dentist's section "Link for another app" in the Share dialog, through the screen: made in one tap (the case is shared quietly), shown with its PIN, shown again on the dentist's other
 * device, renewed, stopped, locked; and the link it makes really opens the case. Nothing secret goes to the server in the clear.
 */

const mocks = vi.hoisted(() => ({ toast: vi.fn(), confirm: vi.fn(async (_o?: unknown) => true), copy: vi.fn(async (_t: string) => true) }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast, confirmDialog: mocks.confirm }));
vi.mock('@/features/export/deliver', async (orig) => ({ ...(await orig<typeof import('@/features/export/deliver')>()), copyText: mocks.copy }));

/** The dentist's account lock: one real RSA pair that every device of the dentist holds (or none, like a device that has not unlocked the account yet). */
const lock = vi.hoisted(() => ({ pub: null as string | null, priv: null as CryptoKey | null }));
vi.mock('../accountLock', async (orig) => ({
  ...(await orig<typeof import('../accountLock')>()),
  accountPublicKey: async () => lock.pub,
  openAccountBox: async (box: string) => (lock.priv ? (await import('../device')).openSealed(lock.priv, box) : null),
  openAccountBoxBytes: async (box: string) => (lock.priv ? (await import('../device')).openSealedBytes(lock.priv, box) : null),
}));

vi.setConfig({ testTimeout: 30000 });

const h = harness();
let w: World | null = null;
let lead: Person;
let c: CaseRecord;
let net: ReturnType<typeof emulateLinks>;

const until = async (ok: () => boolean, ms = 6000) => {
  for (let waited = 0; waited < ms && !ok(); waited += 100) await flush(100);
};
const urlOf = () => (h.q('[data-testid="applink-url"]') as HTMLInputElement | null)?.value ?? '';
const mount = async () => {
  await h.mount(<AppLinkSection c={c} />);
  await until(() => !!h.q('[data-testid="applink-maker"]') || !!h.q('[data-testid="applink-card"]') || !!h.q('[data-testid="applink-elsewhere"]'));
};
/** Pick the PIN and make the link. */
const make = async (pin = '4821') => {
  await h.type(h.q('[data-testid="applink-pin"]'), pin);
  await h.click(h.q('[data-testid="applink-make"]'));
  await until(() => !!h.q('[data-testid="applink-card"]'));
};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await setLanguage('en');
  mocks.toast.mockReset();
  mocks.confirm.mockReset();
  mocks.confirm.mockImplementation(async () => true);
  mocks.copy.mockClear();
  const world = await leadWorld();
  w = world.w;
  lead = world.lead;
  c = world.c;
  net = emulateLinks({ server: world.w.server, leadId: lead.userId });
  vi.stubGlobal('fetch', net.fetch);
  setAccessToken('pass');
  // this dentist holds the account lock (the one a sign-in makes), so a link can be locked for the account
  const pair = (await webcrypto.subtle.generateKey({ name: 'RSA-OAEP', hash: 'SHA-256', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, false, ['encrypt', 'decrypt'])) as CryptoKeyPair;
  lock.pub = Buffer.from(new Uint8Array(await webcrypto.subtle.exportKey('spki', pair.publicKey))).toString('base64url');
  lock.priv = pair.privateKey;
});
afterEach(async () => {
  await h.unmount();
  setTeamStore(null);
  setAccessToken(null);
  await w?.cleanup();
  w = null;
  useSession.setState({ licence: null });
  await setLanguage('en');
});

describe('Link for another app (the dentist\'s section)', () => {
  it('is not there while team cases are switched off', async () => {
    useAppConfig.setState({ config: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, teams: false } } as never, loaded: true });
    useSession.setState({ licence: { globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, teams: false }, features: {} } as never });
    await h.mount(<AppLinkSection c={c} />);
    await flush(100);
    expect(h.q('[data-testid="applink-section"]')).toBeNull();
  });

  it('makes the link in one tap: the case is shared quietly with the patient\'s name, the address and the PIN are shown, and only hashes reach the server', async () => {
    await mount();
    expect(h.q('[data-testid="applink-maker"]')).not.toBeNull();
    expect(h.body()).toContain('Link for another app');
    expect(h.body()).toContain('CaseCapture still cannot read it');
    expect((h.q('[data-testid="applink-pin"]') as HTMLInputElement).value).toMatch(/^\d{4}$/);
    await make('4821');
    const saved = (await getCase(c.id))!;
    expect(saved.team).toBeTruthy();
    expect(saved.team!.showPatient).toBe(true);
    expect(saved.team!.allowExport).toBe(false);

    const url = urlOf();
    expect(url).toMatch(/\/e\/[A-Za-z0-9_-]{16}#[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/);
    expect(url).toContain(saved.team!.key);
    expect(h.q('[data-testid="applink-pin-shown"]')!.textContent).toBe('••••');
    await h.click(h.btn('Show PIN'));
    expect(h.q('[data-testid="applink-pin-shown"]')!.textContent).toBe('4821');
    expect(h.q('[data-testid="applink-status"]')!.textContent).toBe('Not opened yet');

    // what the server was sent: the link id, a hash of the token, the PIN's proof, the locked box - never the token, the key or the PIN
    const token = url.split('#')[1]!.split('.')[1]!;
    const posts = net.seen.filter((r) => r.method === 'POST' && r.url.endsWith('/app-link'));
    expect(posts).toHaveLength(1);
    const sent = `${posts[0]!.url}\n${posts[0]!.body}`;
    for (const secret of [token, saved.team!.key, '4821']) expect(sent).not.toContain(secret);
    expect(Object.keys(JSON.parse(posts[0]!.body!)).sort()).toEqual(['linkBox', 'linkId', 'pinProof', 'tokenHash']);
    expect(net.links[0]!.pinProof).not.toBe('4821');
    expect(net.seen.every((r) => !r.url.includes(token) && !r.url.includes(saved.team!.key))).toBe(true);
  });

  it('Copy copies the whole address', async () => {
    await mount();
    await make();
    await h.click(h.btn('Copy'));
    expect(mocks.copy).toHaveBeenCalledWith(urlOf());
    expect(mocks.toast).toHaveBeenCalledWith(expect.anything(), { tone: 'ok' });
  });

  it('the same link and PIN show on the dentist\'s other device (the secrets travel locked for the account), not on a device without the account lock', async () => {
    await mount();
    await make('2468');
    const url = urlOf();
    await h.unmount();

    const onLead = (await getCase(c.id))!;
    const tablet = w!.device(lead);
    await openUserDb(tablet.dbId);
    signInAs(tablet);
    setTeamStore(tablet.store);
    // the case is on the tablet too (it came with the dentist's backup); the tablet holds the same account lock
    const { db } = await import('@/storage/db');
    await db.cases.put(onLead);
    await h.mount(<AppLinkSection c={c} />);
    await until(() => !!h.q('[data-testid="applink-card"]'));
    expect(urlOf()).toBe(url);
    await h.click(h.btn('Show PIN'));
    expect(h.q('[data-testid="applink-pin-shown"]')!.textContent).toBe('2468');
  });

  it('a device that cannot open the locked copy (no account lock here) says the link was made elsewhere, and can still stop it or make a new one', async () => {
    await mount();
    await make();
    const onLead = (await getCase(c.id))!;
    await h.unmount();
    const phone = w!.device(lead);
    await openUserDb(phone.dbId);
    signInAs(phone);
    setTeamStore(phone.store);
    const { db } = await import('@/storage/db');
    await db.cases.put(onLead);
    lock.pub = null;
    lock.priv = null;
    await h.mount(<AppLinkSection c={c} />);
    await until(() => !!h.q('[data-testid="applink-elsewhere"]'));
    expect(h.q('[data-testid="applink-card"]')).toBeNull();
    expect(h.body()).toContain('This link was made on another device');
    expect(h.btn('Make a new link')).toBeTruthy();
    expect(h.btn('Stop this link')).toBeTruthy();
  });

  it('"Make a new link" asks for a new PIN, says the old one stops, and the old address dies on the server', async () => {
    await mount();
    await make('1111');
    const first = urlOf();
    await h.click(h.q('[data-testid="applink-renew"]'));
    expect(h.q('[data-testid="applink-maker"]')).not.toBeNull();
    expect(h.body()).toContain('The old link stops working as soon as the new one is made.');
    await make('2222');
    expect(urlOf()).not.toBe(first);
    expect(net.links.filter((l) => !l.revoked)).toHaveLength(1);
    expect(net.links.filter((l) => l.revoked)).toHaveLength(1);
  });

  it('Stop asks first, then the link is gone and the section offers to make one again', async () => {
    await mount();
    await make();
    await h.click(h.q('[data-testid="applink-stop"]'));
    await until(() => !!h.q('[data-testid="applink-maker"]'));
    expect(mocks.confirm).toHaveBeenCalledWith(expect.objectContaining({ danger: true }));
    expect(net.links.every((l) => l.revoked)).toBe(true);
    expect(h.q('[data-testid="applink-card"]')).toBeNull();
  });

  it('Stop does nothing when the dentist says no', async () => {
    mocks.confirm.mockImplementation(async () => false);
    await mount();
    await make();
    await h.click(h.q('[data-testid="applink-stop"]'));
    await flush(100);
    expect(h.q('[data-testid="applink-card"]')).not.toBeNull();
    expect(net.links.filter((l) => !l.revoked)).toHaveLength(1);
  });

  it('a locked link says so, and its Copy and Open are off', async () => {
    await mount();
    await make();
    net.links[0]!.lockedAt = 1;
    net.links[0]!.wrong = 5;
    await h.unmount();
    await mount();
    expect(h.q('[data-testid="applink-card"]')!.hasAttribute('data-locked')).toBe(true);
    expect(h.q('[data-testid="applink-status"]')!.textContent).toBe('Locked: five wrong PINs were typed');
    expect((h.btn('Copy') as HTMLButtonElement).disabled).toBe(true);
    expect(h.body()).toContain('Make a new link and give the clinic the new address and PIN.');
  });

  it('offline: the button is off and says why', async () => {
    useSession.setState({ online: false });
    await mount();
    expect((h.q('[data-testid="applink-make"]') as HTMLButtonElement).disabled).toBe(true);
    expect(h.body()).toContain('Connect to the internet to make or stop the link.');
  });

  it('asks before the patient\'s name is shown to colleagues of an already shared case that hid it', async () => {
    const { share } = lead.store;
    await w!.as(lead, () => share.call(lead.store, c.id, { showPatient: false, allowExport: true }));
    expect((await getCase(c.id))!.team!.showPatient).toBe(false);
    await mount();
    await make();
    expect(mocks.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Show the patient’s name to your colleagues too?' }));
    expect((await getCase(c.id))!.team!.showPatient).toBe(true);
  });

  it('keeps the case unshared and makes no link when the dentist says no to showing the name', async () => {
    await w!.as(lead, () => lead.store.share(c.id, { showPatient: false, allowExport: true }));
    mocks.confirm.mockImplementation(async () => false);
    await mount();
    await h.type(h.q('[data-testid="applink-pin"]'), '4821');
    await h.click(h.q('[data-testid="applink-make"]'));
    await flush(200);
    expect(net.links).toHaveLength(0);
    expect((await getCase(c.id))!.team!.showPatient).toBe(false);
  });

  it('is in Arabic too', async () => {
    await setLanguage('ar');
    await mount();
    expect(h.body()).toContain('رابط لتطبيق آخر');
    expect(h.body()).toContain('رمز PIN');
    expect(h.body()).not.toContain('Link for another app');
  });
});

describe('the link the dentist made opens the case, and what it does reaches the real case', () => {
  it('end to end: make the link, open the address in a browser with nothing, type the PIN, tick a step - the lead\'s device puts it in the case', async () => {
    await mount();
    await make('4821');
    const url = new URL(urlOf());
    const fragment = url.hash.slice(1);
    await h.unmount();

    // another browser: nobody signed in
    setTeamStore(null);
    useSession.setState({ status: 'signedOut', user: null as never });
    localStorage.clear();
    window.history.replaceState(null, '', `${url.pathname}#${fragment}`);
    await h.mount(
      <Routes>
        <Route path="/e/:id" element={<AppLinkPage />} />
      </Routes>,
      url.pathname,
    );
    await flush(300);
    await h.type(h.q('[data-testid="link-pin-input"]'), '4821');
    await h.click(h.q('[data-testid="link-pin-go"]'));
    await until(() => !!h.q('[data-testid="team-header"]'));
    expect(h.body()).toContain(NAME_MARKER);
    expect(i18n.language).toBe('en');

    // tick a step of the first stage through the page itself (the Track chapter)
    await h.click(h.q('#team-tab-track'));
    await until(() => h.all('li[data-step]').length > 0);
    const step = h.all('li[data-step][data-status="planned"]')[0]!;
    const stepKey = step.getAttribute('data-step')!;
    await h.click(step.querySelector('button'));
    await until(() => h.q(`li[data-step="${CSS.escape(stepKey)}"]`)?.getAttribute('data-status') === 'done');
    expect(h.q(`li[data-step="${CSS.escape(stepKey)}"]`)!.getAttribute('data-status')).toBe('done');

    // the lead's device takes it into the real case
    expect(Object.keys(parseJourney((await getCase(c.id))!.journey)?.marks ?? {})).toHaveLength(0);
    await w!.as(lead, async () => {
      expect(await syncNow(c.id, lead.deps)).toMatchObject({ applied: true });
    });
    const marks = parseJourney((await getCase(c.id))!.journey)?.marks ?? {};
    expect(Object.entries(marks).filter(([k, m]) => k.endsWith(`|${stepKey}`) && m.s === 'done')).toHaveLength(1);
    window.history.replaceState(null, '', '/');
  });
});
