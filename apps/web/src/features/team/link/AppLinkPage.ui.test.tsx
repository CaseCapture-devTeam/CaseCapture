import { act } from 'react';
import { Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEAM_LINK_MAX_WRONG_PINS } from '@casecapture/shared';
import i18n from '@/i18n';
import { getCase } from '@/features/cases/repo';
import { useSession } from '@/features/auth/session';
import { sharedWorld } from '../uiWorld';
import { flush, harness, setLanguage } from '../testKit';
import { NAME_MARKER, type World } from '../teamHarness';
import { setTeamStore } from '../useTeam';
import AppLinkPage from './AppLinkPage';
import { newEditToken, pinProof } from './crypto';
import { emulateLinks } from './linkServer';

/**
 * The page inside another company's system, through the screen: the PIN once per browser, wrong PINs counted and locked, a stopped link, the case page with the patient's name, the language
 * of the address, and what leaves the browser (no cookie, no sign-in, the key and the PIN nowhere in an address).
 */

const mocks = vi.hoisted(() => ({ toast: vi.fn(), confirm: vi.fn(async (_o?: unknown) => true) }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast, confirmDialog: mocks.confirm }));

vi.setConfig({ testTimeout: 30000 });

const LINK_ID = 'LINKIDLINKIDLINK';
const PIN = '4821';
const h = harness();
let w: World | null = null;
let net: ReturnType<typeof emulateLinks>;
let key = '';
let token = '';
let proof = '';

const page = (
  <Routes>
    <Route path="/e/:id" element={<AppLinkPage />} />
  </Routes>
);
const until = async (ok: () => boolean, ms = 6000) => {
  for (let waited = 0; waited < ms && !ok(); waited += 100) await flush(100);
};
/** The address as another system would frame it: the id in the path, the key and the token after the `#`. */
function setAddress(fragment: string | null, search = ''): void {
  window.history.replaceState(null, '', `/e/${LINK_ID}${search}${fragment ? `#${fragment}` : ''}`);
}
const typePin = async (pin: string) => {
  await h.type(h.q('[data-testid="link-pin-input"]'), pin);
  await h.click(h.q('[data-testid="link-pin-go"]'));
  await until(() => !h.q('[data-testid="link-pin"]') || !!h.q('[data-testid="link-pin-error"]') || !h.q('[role="status"][aria-busy]'));
  await flush(200);
};
const open = async () => {
  await h.mount(page, `/e/${LINK_ID}`);
  await flush(300);
};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await setLanguage('en');
  mocks.toast.mockReset();
  mocks.confirm.mockReset();
  localStorage.clear();
  const world = await sharedWorld({ as: 'lead', showPatient: true });
  w = world.w;
  // The browser that opens the link is NOT signed in (a frame of another site has no sign-in).
  setTeamStore(null);
  useSession.setState({ status: 'signedOut', user: null as never });
  key = (await getCase(world.c.id))!.team!.key;
  token = newEditToken();
  proof = await pinProof(token, PIN, LINK_ID);
  net = emulateLinks({ server: world.w.server, leadId: world.lead.userId });
  await net.seedLink({ teamId: world.teamCaseId, linkId: LINK_ID, token, proof });
  vi.stubGlobal('fetch', net.fetch);
  setAddress(`${key}.${token}`);
});
afterEach(async () => {
  await h.unmount();
  setTeamStore(null);
  await w?.cleanup();
  w = null;
  setAddress(null);
  await setLanguage('en');
});

describe('the link page', () => {
  it('asks for the PIN once: the case opens with the patient\'s name, a contributor\'s rights, no tour, no leave button and no way out of the frame', async () => {
    await open();
    expect(h.q('[data-testid="link-pin"]')).not.toBeNull();
    expect(h.body()).toContain('Type the PIN');
    await typePin(PIN);
    await until(() => !!h.q('[data-testid="team-header"]'));
    expect(h.q('[data-testid="team-header"]')).not.toBeNull();
    expect(h.body()).toContain(NAME_MARKER);
    expect(h.body()).toContain('Can edit');
    expect(h.q('[data-testid="leave-case"]')).toBeNull();
    expect(h.q('[data-testid="manage-sharing"]')).toBeNull();
    expect(h.q('[data-testid="team-help"]')).toBeNull();
    expect(h.q('[data-testid="link-frame"]')).not.toBeNull();
    // no link out of the frame: nothing in it goes back to the signed-in app's list
    expect(h.all('a').some((a) => (a.getAttribute('href') ?? '').startsWith('/cases'))).toBe(false);
    // plan edits go in by themselves here: the words say "change", not "suggest"
    await h.click(h.q('#team-tab-track'));
    await until(() => h.all('li[data-step]').length > 0);
    expect(h.body()).toContain('Change the plan');
    expect(h.body()).not.toContain('Suggest a change');
    // the browser keeps the PIN's PROOF (not the PIN) for next time
    const kept = localStorage.getItem(`cc.link.${LINK_ID}`);
    expect(kept).toBe(proof);
    expect(kept).not.toContain(PIN);
  });

  it('is not asked again in the same browser; a kept proof that is no longer good brings the PIN question back', async () => {
    localStorage.setItem(`cc.link.${LINK_ID}`, proof);
    await open();
    await until(() => !!h.q('[data-testid="team-header"]'));
    expect(h.q('[data-testid="link-pin"]')).toBeNull();
    expect(h.q('[data-testid="team-header"]')).not.toBeNull();
    await h.unmount();
    localStorage.setItem(`cc.link.${LINK_ID}`, 'A'.repeat(43));
    await open();
    await until(() => !!h.q('[data-testid="link-pin"]'));
    expect(h.q('[data-testid="link-pin"]')).not.toBeNull();
    expect(h.q('[data-testid="link-pin-error"]')!.textContent).toBe('That PIN is not right. 4 tries left.');
    expect(localStorage.getItem(`cc.link.${LINK_ID}`)).toBeNull();
  });

  it('counts wrong PINs ("N tries left") and the fifth locks the link, even for the right PIN', async () => {
    await open();
    for (let tries = 1; tries < TEAM_LINK_MAX_WRONG_PINS; tries++) {
      await typePin('0000');
      expect(h.q('[data-testid="link-pin-error"]')!.textContent).toBe(`That PIN is not right. ${TEAM_LINK_MAX_WRONG_PINS - tries} ${TEAM_LINK_MAX_WRONG_PINS - tries === 1 ? 'try' : 'tries'} left.`);
    }
    await typePin('0000');
    expect(h.body()).toContain('This link is locked');
    expect(h.q('[data-testid="link-pin"]')).toBeNull();
    // opening it again with the right PIN: still locked
    await h.unmount();
    await open();
    await typePin(PIN);
    expect(h.body()).toContain('This link is locked');
    expect(h.q('[data-testid="team-header"]')).toBeNull();
  });

  it('says "no longer active" for a stopped link and "incomplete" for an address without its secrets', async () => {
    net.stop(LINK_ID);
    localStorage.setItem(`cc.link.${LINK_ID}`, proof);
    await open();
    await until(() => h.body().includes('no longer active'));
    expect(h.body()).toContain('This link is no longer active');
    await h.unmount();
    setAddress(null);
    await open();
    expect(h.body()).toContain('This link is incomplete');
    await h.unmount();
    setAddress('short.token');
    await open();
    expect(h.body()).toContain('This link is incomplete');
  });

  it('a link stopped while the page is open ends the page at the next look', async () => {
    localStorage.setItem(`cc.link.${LINK_ID}`, proof);
    await open();
    await until(() => !!h.q('[data-testid="team-header"]'));
    net.stop(LINK_ID);
    // ticking a step asks the server, which now says the link is gone
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    const { nudgeTeam } = await import('../cache');
    await act(async () => nudgeTeam());
    await until(() => h.body().includes('no longer active'));
    expect(h.body()).toContain('This link is no longer active');
  });

  it('shows in Arabic when the address says so, with the right-to-left direction', async () => {
    setAddress(`${key}.${token}`, '?lang=ar');
    await open();
    await until(() => document.documentElement.lang === 'ar' || i18n.language === 'ar');
    await flush(300);
    expect(document.documentElement.dir).toBe('rtl');
    // only this page reads the address's language: nothing is saved as the browser's choice
    expect(localStorage.getItem('cc.lang')).toBeNull();
    expect(h.body()).toContain('اكتب رمز PIN');
    expect(h.body()).not.toContain('Type the PIN');
    await i18n.changeLanguage('ar');
    await typePin('0000');
    expect(h.q('[data-testid="link-pin-error"]')!.textContent).toBe('هذا الرمز غير صحيح. تبقّت 4 محاولات.');
  });

  it('with no storage at all and no cookies the page still opens (the PIN is asked each time) and every request is made without credentials', async () => {
    const real = Object.getOwnPropertyDescriptor(window, 'localStorage')!;
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get: () => {
        throw new DOMException('blocked', 'SecurityError');
      },
    });
    try {
      await open();
      await typePin(PIN);
      await until(() => !!h.q('[data-testid="team-header"]'));
      expect(h.q('[data-testid="team-header"]')).not.toBeNull();
    } finally {
      Object.defineProperty(window, 'localStorage', real);
    }
    expect(net.seen.length).toBeGreaterThan(0);
    for (const r of net.seen) {
      expect(r.credentials).toBe('omit');
      expect(r.headers.authorization).toBeUndefined();
      expect(r.headers.cookie).toBeUndefined();
      expect(r.headers['x-link-token']).toBe(token);
    }
  });

  it('never puts the case key, the token or the PIN in an address, and sends the token and the proof only in headers', async () => {
    await open();
    await typePin(PIN);
    await until(() => !!h.q('[data-testid="team-header"]'));
    for (const r of net.seen) {
      for (const secret of [key, token, PIN, proof]) expect(r.url).not.toContain(secret);
      expect(r.url).toMatch(/^\/v1\/public\/team-link\/LINKIDLINKIDLINK/);
    }
    expect(net.seen.some((r) => r.headers['x-link-pin'] === proof)).toBe(true);
  });
});

describe('the loading screen of the link pages (index.html) on this address', () => {
  const loader = { set: vi.fn(), done: vi.fn(), fail: vi.fn() };
  beforeEach(() => {
    loader.set.mockReset();
    loader.done.mockReset();
    loader.fail.mockReset();
    (window as unknown as { __ccLoader?: typeof loader }).__ccLoader = loader;
  });
  afterEach(() => {
    delete (window as unknown as { __ccLoader?: typeof loader }).__ccLoader;
  });

  it('follows the page: the app is ready, then it goes away once the PIN question or the case is on screen', async () => {
    await open();
    await until(() => loader.done.mock.calls.length > 0);
    expect(loader.set).toHaveBeenCalledWith(45, 'app');
    expect(loader.done).toHaveBeenCalledTimes(1);
    expect(loader.fail).not.toHaveBeenCalled();
    await typePin(PIN);
    await until(() => !!h.q('[data-testid="team-header"]'));
    await until(() => loader.done.mock.calls.length > 1);
    expect(loader.done.mock.calls.length).toBeGreaterThan(1);
  });

  it('goes away at once for a calm message (a link that is gone or incomplete)', async () => {
    net.stop(LINK_ID);
    localStorage.setItem(`cc.link.${LINK_ID}`, proof);
    await open();
    await until(() => loader.fail.mock.calls.length > 0);
    expect(loader.fail).toHaveBeenCalled();
    expect(h.body()).toContain('no longer active');
  });
});
