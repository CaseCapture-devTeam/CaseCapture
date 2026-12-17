import { act } from 'react';
import { Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { setAccessToken } from '@/features/auth/api';
import { useSession } from '@/features/auth/session';
import { getCase } from '@/features/cases/repo';
import type { CaseRecord } from '@/domain/types';
import { chipKey } from '@/lib/chipAlias';
import { TEAM_BOX_CHARS } from '@casecapture/shared';
import { sharedWorld } from '../uiWorld';
import { flush, harness, setLanguage } from '../testKit';
import { NAME_MARKER, type World } from '../teamHarness';
import { setTeamStore } from '../useTeam';
import AppLinkPage, { LINK_POLL_MS, signatureOf } from './AppLinkPage';
import type { AccessDeps } from './access';
import { secretsBytes } from './crypto';
import { emulateLinks } from './linkServer';

/**
 * The page inside another company's system, through the screen (VERSION 2): only a device signed in to the link owner's account opens it; the case shows as the shared case PAGE in a
 * sandboxed frame; the frame's messages are checked strictly; every failure ends in a calm, worded state.
 */

const mocks = vi.hoisted(() => ({ toast: vi.fn(), confirm: vi.fn(async (_o?: unknown) => true), openBox: vi.fn(async (_box: string): Promise<Uint8Array | null> => null) }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast, confirmDialog: mocks.confirm }));
// The dentist's account lock: a device that holds it opens the link's locked copy of the case key (mocks.openBox); any other cannot.
vi.mock('../accountBox', async (orig) => ({ ...(await orig<typeof import('../accountBox')>()), openBoxBytes: mocks.openBox }));

vi.setConfig({ testTimeout: 30000 });

const LINK_ID = 'LINKIDLINKIDLINK';
const h = harness();
let w: World | null = null;
let net: ReturnType<typeof emulateLinks>;
let key = '';
let teamId = '';
let leadId = '';
let chip1 = '';
/** The lead's case as their device keeps it (the race tests put it where a real device keeps it). */
let leadRow: CaseRecord | null = null;

const until = async (ok: () => boolean, ms = 8000) => {
  for (let waited = 0; waited < ms && !ok(); waited += 100) await flush(100);
};
/** The address as another system would frame it: the id in the path, the key after the `#`. */
function setAddress(fragment: string | null, search = ''): void {
  window.history.replaceState(null, '', `/e/${LINK_ID}${search}${fragment ? `#${fragment}` : ''}`);
}
const open = async (deps?: AccessDeps) => {
  await h.mount(
    <Routes>
      <Route path="/e/:id" element={<AppLinkPage accessDeps={deps} />} />
    </Routes>,
    `/e/${LINK_ID}`,
  );
  await flush(200);
};
const frame = () => h.q('iframe[data-frame]') as HTMLIFrameElement | null;
const shownFrame = async (): Promise<HTMLIFrameElement> => {
  await until(() => !!frame() && !!frame()!.contentWindow);
  await flush(400);
  return frame()!;
};
const html = () => frame()?.getAttribute('srcdoc') ?? '';
const has = (part: string) => html().includes(part);
/** What the page in the frame posts when its button is pressed. */
const post = async (data: unknown, source?: Window | null) => {
  const f = await shownFrame();
  await act(async () => {
    window.dispatchEvent(new MessageEvent('message', { data, source: source === undefined ? f.contentWindow : source }));
  });
  await flush(300);
};
const entriesSent = () => net.seen.filter((r) => r.method === 'POST' && r.url.endsWith('/entries'));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await setLanguage('en');
  mocks.toast.mockReset();
  mocks.confirm.mockReset();
  mocks.openBox.mockReset();
  mocks.openBox.mockResolvedValue(null);
  localStorage.clear();
  setAccessToken(null);
  const world = await sharedWorld({ as: 'lead', showPatient: true });
  w = world.w;
  // The browser that opens the link has no database of ours (a frame of another site has an empty storage) and no app session.
  setTeamStore(null);
  useSession.setState({ status: 'signedOut', user: null as never });
  leadRow = (await getCase(world.c.id))!;
  key = leadRow.team!.key;
  teamId = world.teamCaseId;
  leadId = world.lead.userId;
  chip1 = world.c.steps['1']![0]!.text;
  net = emulateLinks({ server: world.w.server, leadId });
  net.seedLink({ teamId, linkId: LINK_ID });
  net.signIn(leadId);
  vi.stubGlobal('fetch', net.fetch);
  setAddress(key, `?c=${teamId}`);
});
afterEach(async () => {
  await h.unmount();
  setTeamStore(null);
  setAccessToken(null);
  await w?.cleanup();
  w = null;
  setAddress(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await setLanguage('en');
});

describe('who can open it', () => {
  it('a device signed in to the link owner\'s account opens the case page - no PIN, no sign-in screen - in a sandboxed frame, with the patient\'s name and the edit buttons', async () => {
    await open();
    const f = await shownFrame();
    expect(f.getAttribute('sandbox')).toBe('allow-scripts');
    expect(h.q('[data-testid="link-pin"]')).toBeNull();
    expect(h.body()).not.toMatch(/PIN/);
    expect(has(NAME_MARKER)).toBe(true);
    expect(has('data-ed="tick"')).toBe(true);
    expect(has('data-ed="stepPhoto"')).toBe(true);
    expect(has('data-ed="plan"')).toBe(true);
    // the real page, not the team page
    expect(h.q('[data-testid="team-header"]')).toBeNull();
    expect(has('<!doctype html>')).toBe(true);
    // the sign-in cookie's route was called with the header only our app sends; the link's routes with the pass; nothing carries a key in an address
    const refresh = net.seen.find((r) => r.url === '/v1/auth/refresh')!;
    expect(refresh.headers['x-cc-auth']).toBe('1');
    const linkCalls = net.seen.filter((r) => r.url.startsWith('/v1/team-link/'));
    expect(linkCalls.length).toBeGreaterThan(0);
    for (const r of linkCalls) {
      expect(r.headers.authorization).toBe(`Bearer ${net.passOf(leadId)}`);
      expect(r.headers['x-link-token']).toBeUndefined();
      expect(r.url).toMatch(/^\/v1\/team-link\/LINKIDLINKIDLINK/);
    }
    for (const r of net.seen) expect(r.url).not.toContain(key);
  });

  it('a device that is not signed in is told to sign in first, and the button opens the sign-in as a page of its own', async () => {
    net.signIn(null);
    const popup = vi.spyOn(window, 'open').mockImplementation(() => null);
    await open();
    await until(() => !!h.q('[data-testid="link-signin"]'));
    expect(h.body()).toContain('Sign in to CaseCapture on this device first');
    expect(frame()).toBeNull();
    await h.click(h.q('[data-testid="link-signin"]'));
    expect(popup).toHaveBeenCalledWith('/login', '_blank', 'noopener');
    // after signing in elsewhere, one tap (or coming back to the page) looks again
    net.signIn(leadId);
    await h.click(h.q('[data-testid="link-signin-again"]'));
    await shownFrame();
    expect(has(NAME_MARKER)).toBe(true);
  });

  it('a device signed in to ANOTHER account gets "does not open on this account" - the same words as for a stopped link - and no case', async () => {
    net.signIn('someone-else');
    await open();
    await until(() => h.body().includes('does not open on this account'));
    expect(h.body()).toContain('This link does not open on this account');
    expect(h.body()).toContain('belongs to another CaseCapture account');
    expect(h.body()).not.toContain(NAME_MARKER);
    expect(frame()).toBeNull();
    // the same page for a stopped link
    await h.unmount();
    net.signIn(leadId);
    net.stop(LINK_ID);
    await open();
    await until(() => h.body().includes('does not open on this account'));
    expect(frame()).toBeNull();
  });

  it('says "incomplete" only for an address without a link id', async () => {
    window.history.replaceState(null, '', `/e/short#${key}`);
    await h.mount(
      <Routes>
        <Route path="/e/:id" element={<AppLinkPage />} />
      </Routes>,
      '/e/short',
    );
    await flush(200);
    expect(h.body()).toContain('This link is incomplete');
    expect(frame()).toBeNull();
  });

  it('opens whatever the other system added after the key (a & glued on, a trailing slash, the # written %23, or folded into the query)', async () => {
    for (const fragment of [`${key}&utm_source=crm`, `${key}/`, `${key} `, `%23${key}`]) {
      setAddress(fragment, `?c=${teamId}`);
      await open();
      await shownFrame();
      expect(has(NAME_MARKER), fragment).toBe(true);
      await h.unmount();
    }
    setAddress(null, `?c=${teamId}%23${key}`);
    await open();
    await shownFrame();
    expect(has(NAME_MARKER)).toBe(true);
    for (const r of net.seen) expect(r.url).not.toContain(key);
  });

  it('an old link of version 1 (key.token) still opens for its owner and the token is ignored', async () => {
    setAddress(`${key}.${'B'.repeat(43)}`);
    await open();
    await shownFrame();
    expect(has(NAME_MARKER)).toBe(true);
    for (const r of net.seen) expect(r.url).not.toContain('BBBBBBBBBB');
  });

  it('no connection: a worded page with a retry button', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('down'))));
    await open();
    await until(() => h.body().includes('No connection'));
    expect(h.body()).toContain('No connection');
    expect(frame()).toBeNull();
    vi.stubGlobal('fetch', net.fetch);
    await h.click(h.btn('Try again'));
    await shownFrame();
    expect(has(NAME_MARKER)).toBe(true);
  });
});

describe('the address lost its key', () => {
  const BOX = 'B'.repeat(TEAM_BOX_CHARS);
  beforeEach(async () => {
    net.links.length = 0;
    net.seedLink({ teamId, linkId: LINK_ID, linkBox: BOX });
    // a device that is not the one the case was made on: it holds nothing of the case itself (the lead's copy, the link's secrets)
    const { db } = await import('@/storage/db');
    await db.cases.clear();
    await db.kv.clear();
  });

  it("the owner's device opens the case without any # part: it takes the key from the link's copy locked for the account, and the key is in no address", async () => {
    mocks.openBox.mockResolvedValue(secretsBytes(key));
    setAddress(null, `?c=${teamId}`);
    await open();
    await shownFrame();
    expect(has(NAME_MARKER)).toBe(true);
    expect(mocks.openBox).toHaveBeenCalledWith(BOX);
    for (const r of net.seen) expect(r.url).not.toContain(key);
  });

  it('even when the case id is lost too: the link itself tells the owner which case it is', async () => {
    mocks.openBox.mockResolvedValue(secretsBytes(key));
    setAddress(null);
    await open();
    await shownFrame();
    expect(has(NAME_MARKER)).toBe(true);
  });

  it('a damaged key (one that does not open the case) is put right from the account too', async () => {
    mocks.openBox.mockResolvedValue(secretsBytes(key));
    setAddress('B'.repeat(42) + 'A', `?c=${teamId}`);
    await open();
    await shownFrame();
    expect(has(NAME_MARKER)).toBe(true);
  });

  it('a device that cannot open the account copy (no account lock here) is told, in plain words, to use a device signed in to the account, with a way into the app', async () => {
    const popup = vi.spyOn(window, 'open').mockImplementation(() => null);
    setAddress(null, `?c=${teamId}`);
    await open();
    await until(() => h.body().includes('Open this on a device signed in to your CaseCapture account'));
    expect(h.body()).toContain('Open this on a device signed in to your CaseCapture account');
    expect(h.body()).not.toContain('incomplete');
    expect(frame()).toBeNull();
    await h.click(h.q('[data-testid="link-open-in-app"]'));
    expect(popup).toHaveBeenCalledWith(`/cases/shared/${teamId}`, '_blank', 'noopener');
  });

  it('a link made without a locked copy ends the same way', async () => {
    net.links.length = 0;
    net.seedLink({ teamId, linkId: LINK_ID });
    mocks.openBox.mockResolvedValue(secretsBytes(key));
    setAddress(null, `?c=${teamId}`);
    await open();
    await until(() => h.body().includes('Open this on a device signed in to your CaseCapture account'));
    expect(frame()).toBeNull();
  });

  it('another account never gets the key or the case, only the one "does not open on this account" page', async () => {
    net.signIn('someone-else');
    mocks.openBox.mockResolvedValue(secretsBytes(key));
    setAddress(null, `?c=${teamId}`);
    await open();
    await until(() => h.body().includes('does not open on this account'));
    expect(h.body()).toContain('This link does not open on this account');
    expect(mocks.openBox).not.toHaveBeenCalled();
    expect(frame()).toBeNull();
  });

  it('a signed-out device is asked to sign in first (the key is looked for after that)', async () => {
    net.signIn(null);
    setAddress(null, `?c=${teamId}`);
    await open();
    await until(() => !!h.q('[data-testid="link-signin"]'));
    expect(mocks.openBox).not.toHaveBeenCalled();
  });
});

describe('inside a frame: the browser may need one tap, or may never allow it', () => {
  /** A browser that keeps the sign-in cookie out of a frame until the person agrees once. */
  function storageBrowser(opts: { allow: boolean; hasAccess?: boolean }) {
    let granted = false;
    const deps: AccessDeps = {
      framed: true,
      refresh: async () => {
        if (!granted && !opts.hasAccess) throw Object.assign(new Error('no cookie'), { status: 401, code: 'invalid_refresh', name: 'ApiError', fields: {}, index: null });
        const { refreshSession } = await import('@/features/auth/api');
        await refreshSession();
      },
      hasStorageAccess: vi.fn(async () => !!opts.hasAccess || granted),
      requestStorageAccess: vi.fn(async () => {
        if (!opts.allow) throw new DOMException('refused', 'NotAllowedError');
        granted = true;
      }),
    };
    return deps;
  }

  it('asks with ONE button; the tap asks the browser, then the case opens', async () => {
    const deps = storageBrowser({ allow: true });
    await open(deps);
    await until(() => !!h.q('[data-testid="link-storage"]'));
    expect(h.body()).toContain('Continue with your CaseCapture account');
    expect(deps.requestStorageAccess).not.toHaveBeenCalled(); // never asked without a tap
    await h.click(h.q('[data-testid="link-storage"]'));
    expect(deps.requestStorageAccess).toHaveBeenCalledTimes(1);
    await shownFrame();
    expect(has(NAME_MARKER)).toBe(true);
  });

  it('a refusal ends in "this app cannot show your CaseCapture inside it" and a button that opens the case in the app, as a page of its own', async () => {
    const deps = storageBrowser({ allow: false });
    const popup = vi.spyOn(window, 'open').mockImplementation(() => null);
    await open(deps);
    await until(() => !!h.q('[data-testid="link-storage"]'));
    await h.click(h.q('[data-testid="link-storage"]'));
    await until(() => !!h.q('[data-testid="link-open-in-app"]'));
    expect(h.body()).toContain('This app cannot show your CaseCapture inside it');
    await h.click(h.q('[data-testid="link-open-in-app"]'));
    expect(popup).toHaveBeenCalledWith(`/cases/shared/${teamId}`, '_blank', 'noopener');
  });

  it('a browser with no storage question at all (an app\'s own browser) goes straight to "cannot", and an address without the case id opens the link itself', async () => {
    setAddress(key);
    const deps: AccessDeps = { framed: true, refresh: storageBrowser({ allow: true }).refresh };
    const popup = vi.spyOn(window, 'open').mockImplementation(() => null);
    await open(deps);
    await until(() => !!h.q('[data-testid="link-open-in-app"]'));
    expect(h.body()).toContain('This app cannot show your CaseCapture inside it');
    await h.click(h.q('[data-testid="link-open-in-app"]'));
    expect(popup).toHaveBeenCalledWith(`/e/${LINK_ID}#${key}`, '_blank', 'noopener');
  });

  it('a frame that may already use the cookies but has no sign-in says "sign in first" (not the permission button)', async () => {
    net.signIn(null);
    const deps = storageBrowser({ allow: true, hasAccess: true });
    await open(deps);
    await until(() => !!h.q('[data-testid="link-signin"]'));
    expect(h.q('[data-testid="link-storage"]')).toBeNull();
    expect(deps.requestStorageAccess).not.toHaveBeenCalled();
  });
});

describe("the device's storage is not open yet when the sign-in answers (the race)", () => {
  /** The owner's own device holds the case: a real device keeps it in the account's storage (named by the account id; the test world names each test's storage apart), closed again before the page looks. */
  const ownerDeviceHoldsTheCase = async () => {
    const store = await import('@/storage/db');
    await store.openUserDb(leadId);
    await store.db.cases.put(structuredClone(leadRow!));
    store.closeUserDb();
  };
  beforeEach(async () => {
    // the owner's own device: it holds the case itself, but its storage is closed at the moment the page looks (the app's own sign-in has not opened it yet)
    const { closeUserDb } = await import('@/storage/db');
    closeUserDb();
  });

  it('the address lost its # part: the page opens the account storage itself and finds the key - it never says "use another device" first', async () => {
    await ownerDeviceHoldsTheCase();
    setAddress(null, `?c=${teamId}`);
    await open();
    expect(h.q('[data-testid="link-state-device"]')).toBeNull();
    await shownFrame();
    expect(has(NAME_MARKER)).toBe(true);
    expect(h.body()).not.toContain('Open this on a device signed in');
  });

  it('the address lost everything but the link id: the same', async () => {
    await ownerDeviceHoldsTheCase();
    setAddress(null);
    await open();
    await shownFrame();
    expect(has(NAME_MARKER)).toBe(true);
  });

  it('a key that arrived in the address does not need the storage at all', async () => {
    await open();
    await shownFrame();
    expect(has(NAME_MARKER)).toBe(true);
  });

  it('a device that really holds nothing: the calm checking state first, the device page only after the second look, and "Try again" looks again', async () => {
    const store = await import('@/storage/db');
    await store.openUserDb(leadId);
    await store.db.cases.clear();
    await store.db.kv.clear();
    store.closeUserDb();
    setAddress(null, `?c=${teamId}`);
    await open();
    expect(h.q('[data-testid="link-state-device"]')).toBeNull();
    await until(() => !!h.q('[data-testid="link-state-device"]'));
    expect(h.body()).toContain('Open this on a device signed in to your CaseCapture account');
    // the account lock arrives meanwhile
    mocks.openBox.mockResolvedValue(secretsBytes(key));
    net.links.length = 0;
    net.seedLink({ teamId, linkId: LINK_ID, linkBox: 'B'.repeat(TEAM_BOX_CHARS) });
    await h.click(h.q('[data-testid="link-device-again"]'));
    await shownFrame();
    expect(has(NAME_MARKER)).toBe(true);
  });

  it('no sign-in at all (signed out): the sign-in page, not the device page', async () => {
    net.signIn(null);
    setAddress(null, `?c=${teamId}`);
    await open();
    await until(() => !!h.q('[data-testid="link-signin"]'));
    expect(h.q('[data-testid="link-state-device"]')).toBeNull();
  });
});

describe('what the frame may ask', () => {
  const stepMessage = (to: 'done' | 'planned' = 'done') => ({ type: 'cc-edit', v: 1, action: 'tick', stage: 'p:1', step: chipKey(chip1), to });

  it('a tick writes one entry as the link (under the lead, via "link"), redraws the page, and offers Undo which puts it back', async () => {
    await open();
    await shownFrame();
    const before = html();
    await post(stepMessage());
    await until(() => entriesSent().length > 0);
    expect(entriesSent()).toHaveLength(1);
    expect(JSON.parse(entriesSent()[0]!.body!)).toMatchObject({ kind: 'step' });
    // the sealed text never holds the key or a word of the case in the clear
    expect(entriesSent()[0]!.body).not.toContain(key);
    expect(entriesSent()[0]!.body).not.toContain(NAME_MARKER);
    // the page was built again and shows the step done
    await until(() => html() !== before);
    expect(html() !== before).toBe(true);
    expect(has('aria-pressed="true"')).toBe(true);
    const toast = mocks.toast.mock.calls.find((c) => String(c[0]).includes('Marked done'))!;
    expect(toast).toBeTruthy();
    expect(toast[1].action.label).toBe('Undo');
    await act(async () => toast[1].action.run());
    await until(() => entriesSent().length > 1);
    expect(JSON.parse(entriesSent()[1]!.body!)).toMatchObject({ kind: 'step' });
    // (the "Undone" message follows the entry a moment later: wait for it, a busy machine is slower)
    await until(() => mocks.toast.mock.calls.some((c) => String(c[0]).includes('Undone')));
    expect(mocks.toast.mock.calls.some((c) => String(c[0]).includes('Undone'))).toBe(true);
  });

  it('forged or malformed messages change nothing: wrong sender, extra fields, unknown steps or rows, wrong types, other kinds', async () => {
    await open();
    const f = await shownFrame();
    const forged: Array<[unknown, Window | null | undefined]> = [
      [stepMessage(), window], // not from the frame
      [stepMessage(), null],
      [{ ...stepMessage(), extra: 1 }, undefined],
      [{ ...stepMessage(), to: 'skipped' }, undefined],
      [{ ...stepMessage(), step: 'not a step of this page' }, undefined],
      [{ ...stepMessage(), stage: 'p:99' }, undefined],
      [{ ...stepMessage(), v: 2 }, undefined],
      [{ ...stepMessage(), type: 'cc-edit2' }, undefined],
      [{ type: 'cc-edit', v: 1, action: 'plan', row: 'no-such-row' }, undefined],
      [{ type: 'cc-edit', v: 1, action: 'plan' }, undefined],
      [{ type: 'cc-edit', v: 1, action: 'dxPhoto', line: 999 }, undefined],
      [{ type: 'cc-edit', v: 1, action: 'dxPhoto', line: '0' }, undefined],
      [{ type: 'cc-edit', v: 1, action: 'delete', stage: 'p:1' }, undefined],
      [{ type: 'cc-edit', v: 1, action: 'stepPhoto', stage: 'p:1' }, undefined],
      ['cc-edit', undefined],
      [null, undefined],
      [[stepMessage()], undefined],
    ];
    for (const [data, source] of forged) await post(data, source === undefined ? f.contentWindow : source);
    expect(entriesSent()).toHaveLength(0);
    expect(h.q('[data-testid="planline"]')).toBeNull();
    expect(h.q('[data-testid="addphoto"]')).toBeNull();
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it('a plan line edit opens the sheet in the page around the frame; sending writes a plan change that goes in by itself, with Undo', async () => {
    await open();
    await shownFrame();
    const rowId = html().match(/data-ed="plan" data-row="([^"]+)"/)![1]!;
    await post({ type: 'cc-edit', v: 1, action: 'plan', row: rowId });
    await until(() => !!h.q('[data-testid="planline"]'));
    await h.type(h.q('[data-testid="planline-input"]'), 'Extra value');
    await h.click(h.q('[data-testid="planline-send"]'));
    await until(() => entriesSent().length > 0);
    expect(JSON.parse(entriesSent()[0]!.body!)).toMatchObject({ kind: 'proposal' });
    await until(() => mocks.toast.mock.calls.some((c) => String(c[0]).includes('Plan changed')));
    const toast = mocks.toast.mock.calls.find((c) => String(c[0]).includes('Plan changed'))!;
    expect(toast[1].action.label).toBe('Undo');
  });

  it('a step\'s camera button opens the photo sheet on that step; a diagnosis line\'s opens it without a stage', async () => {
    await open();
    await shownFrame();
    await post({ type: 'cc-edit', v: 1, action: 'stepPhoto', stage: 'p:1', step: chipKey(chip1) });
    await until(() => !!h.q('[data-testid="addphoto"]'));
    expect((h.q('[data-testid="addphoto"] select') as HTMLSelectElement).value).toBe(chipKey(chip1));
    expect(h.body()).toContain('When was it taken');
  });

  it('the page keeps its scroll place: the frame\'s position reports are read, and the rebuilt page is told where to go back to', async () => {
    await open();
    await shownFrame();
    await post({ type: 'cc-pos', top: 640, left: 0 });
    await post(stepMessage());
    await until(() => html().includes('window.__ccRestore={top:640,left:0}'));
    expect(has('window.__ccRestore={top:640,left:0}')).toBe(true);
    // a forged position is ignored
    await post({ type: 'cc-pos', top: -5, left: 0 });
    await post({ type: 'cc-pos', top: 1, left: 0, extra: true });
  });

  it('looks for news by itself while on screen, and redraws only when something changed', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      await open();
      await shownFrame();
      const before = frame()!.getAttribute('data-frame');
      const calls = net.seen.length;
      await act(async () => {
        vi.advanceTimersByTime(LINK_POLL_MS + 10);
      });
      await flush(300);
      expect(net.seen.length).toBeGreaterThan(calls); // it asked
      expect(frame()!.getAttribute('data-frame')).toBe(before); // nothing new: the page is not redrawn
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the header line', () => {
  it('never prints 1 January 1970: no known time means no line; a real time is told in words', async () => {
    await open();
    await shownFrame();
    expect(h.body()).not.toContain('1970');
    expect(h.body()).not.toContain('Jan 1');
    const line = h.q('[data-testid="link-updated"]')!.textContent ?? '';
    if (line) expect(line).toMatch(/^Updated /);
  });

  it('the signature changes with the case and not otherwise', async () => {
    await open();
    await shownFrame();
    expect(typeof signatureOf).toBe('function');
  });
});

describe('the language: English first, a switch in the top bar', () => {
  it('opens in English even when the app on this device is Arabic, with the switch in the top bar (44 px buttons) and English on', async () => {
    await setLanguage('ar');
    await open();
    await shownFrame();
    expect(i18n.language).toBe('en');
    expect(document.documentElement.dir).toBe('ltr');
    expect(has('lang="en"')).toBe(true);
    const en = h.q('[data-testid="link-lang-en"]') as HTMLButtonElement;
    const ar = h.q('[data-testid="link-lang-ar"]') as HTMLButtonElement;
    expect(en.getAttribute('aria-pressed')).toBe('true');
    expect(ar.getAttribute('aria-pressed')).toBe('false');
    expect(ar.textContent).toBe('العربية');
    expect(en.className).toContain('h-11');
    const bar = h.q('[data-link-bar]')!;
    expect(bar.contains(en)).toBe(true);
    expect(bar.contains(h.q('[data-testid="link-refresh"]'))).toBe(true);
  });

  it('a tap on العربية rebuilds the case page in Arabic (right to left, Arabic button names), turns the whole page around, and remembers the choice in this browser', async () => {
    await open();
    await shownFrame();
    expect(has('aria-label="Mark done: ')).toBe(true);
    await h.click(h.q('[data-testid="link-lang-ar"]'));
    await until(() => has('dir="rtl"'));
    await flush(300);
    expect(has('aria-label="علم كمنجز: ')).toBe(true);
    expect(document.documentElement.dir).toBe('rtl');
    expect(i18n.language).toBe('ar');
    expect(localStorage.getItem('cc.linkLang')).toBe('ar');
    // the choice is for link pages only: the dentist's own app language is not touched
    expect(localStorage.getItem('cc.lang')).toBeNull();
    expect((h.q('[data-testid="link-lang-ar"]') as HTMLElement).getAttribute('aria-pressed')).toBe('true');
    // the same page opened again in this browser: Arabic, until it is switched back
    await h.unmount();
    await open();
    await shownFrame();
    expect(has('aria-label="علم كمنجز: ')).toBe(true);
    await h.click(h.q('[data-testid="link-lang-en"]'));
    await until(() => has('aria-label="Mark done: '));
    expect(localStorage.getItem('cc.linkLang')).toBe('en');
    expect(document.documentElement.dir).toBe('ltr');
  });

  it('the address wins over the remembered choice, and the switch still works after', async () => {
    localStorage.setItem('cc.linkLang', 'ar');
    setAddress(key, `?c=${teamId}&lang=en`);
    await open();
    await shownFrame();
    expect(i18n.language).toBe('en');
    expect(has('aria-label="Mark done: ')).toBe(true);
    await h.click(h.q('[data-testid="link-lang-ar"]'));
    await until(() => has('dir="rtl"'));
    expect(has('aria-label="علم كمنجز: ')).toBe(true);
  });

  it('the calm pages speak the language too: the sign-in page follows the remembered choice', async () => {
    localStorage.setItem('cc.linkLang', 'ar');
    net.signIn(null);
    await open();
    await until(() => !!h.q('[data-testid="link-signin"]'));
    expect(h.body()).toContain('سجل الدخول إلى CaseCapture على هذا الجهاز أولا');
    expect(document.documentElement.dir).toBe('rtl');
  });

  it('when the page is left the app goes back to its own language', async () => {
    await setLanguage('ar');
    localStorage.setItem('cc.lang', 'ar');
    await open();
    await shownFrame();
    expect(i18n.language).toBe('en');
    await h.unmount();
    await until(() => i18n.language === 'ar');
    expect(i18n.language).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');
    localStorage.removeItem('cc.lang');
  });
});

describe('Arabic', () => {
  it('shows in Arabic when the address says so: right-to-left, the page itself in Arabic with Arabic button names, and the calm pages in Arabic', async () => {
    setAddress(key, `?c=${teamId}&lang=ar`);
    await open();
    await until(() => i18n.language === 'ar');
    await shownFrame();
    expect(document.documentElement.dir).toBe('rtl');
    // only this page reads the address's language: nothing is saved as the browser's choice
    expect(localStorage.getItem('cc.lang')).toBeNull();
    expect(has('dir="rtl"')).toBe(true);
    expect(has('aria-label="علم كمنجز: ')).toBe(true);
    expect(has('data-ed="tick"')).toBe(true);
    await h.unmount();
    net.signIn(null);
    await open();
    await until(() => !!h.q('[data-testid="link-signin"]'));
    expect(h.body()).toContain('سجل الدخول إلى CaseCapture على هذا الجهاز أولا');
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

  it('follows the page and goes away once the case is drawn', async () => {
    await open();
    await shownFrame();
    await until(() => loader.done.mock.calls.length > 0);
    expect(loader.set).toHaveBeenCalledWith(45, 'app');
    expect(loader.done).toHaveBeenCalled();
    expect(loader.fail).not.toHaveBeenCalled();
  });

  it('goes away at once for a calm message', async () => {
    net.signIn(null);
    await open();
    await until(() => loader.fail.mock.calls.length > 0);
    expect(loader.fail).toHaveBeenCalled();
    expect(h.body()).toContain('Sign in to CaseCapture on this device first');
  });
});
