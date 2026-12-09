import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), visit: vi.fn(), beacon: vi.fn(), importKey: vi.fn(), decrypt: vi.fn(), follow: vi.fn(), unfollow: vi.fn(), toast: vi.fn() }));
vi.mock('./api', async (orig) => ({
  ...(await orig<typeof import('./api')>()),
  fetchPublicShare: mocks.fetch,
  postShareVisit: mocks.visit,
  sendShareBeacon: mocks.beacon,
  followShareLink: mocks.follow,
  unfollowShareLink: mocks.unfollow,
}));
vi.mock('./crypto', async (orig) => ({ ...(await orig<typeof import('./crypto')>()), hasWebCrypto: () => true, importKey: mocks.importKey, decryptHtml: mocks.decrypt }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast }));

import SharePage from './SharePage';
import { FollowBridge } from './FollowBridge';
import { ShareFollowError } from './api';
import { FOLLOW_STASH_KEY, readFollowStash } from './followStash';
import { loadFollow } from './follow';

vi.setConfig({ testTimeout: 20000 });

const ID = 'AbCdEfGhIjKlMnOp';
const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const PAGE = '<!doctype html><html><head><meta charset="utf-8"><meta name="cc-doctor" content="Dr. Sara Hassan"><meta name="cc-title" content="Orthodontics · Crowding"></head><body><h1>Case</h1></body></html>';

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId = '';
let n = 0;

function Where() {
  const loc = useLocation();
  return <p data-where>{loc.pathname + loc.search}</p>;
}
async function render(path = `/s/${ID}#${KEY}`, extra: React.ReactNode = null) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[path]}>
        {extra}
        <Routes>
          <Route path="/s/:id" element={<SharePage />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await act(async () => void (await new Promise((r) => setTimeout(r, 80))));
}
const settle = (ms = 60) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const btn = () => host!.querySelector<HTMLButtonElement>('[data-share-follow]');
const click = async (el: Element | null) => {
  await act(async () => void el!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })));
  await settle();
};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  sessionStorage.clear();
  localStorage.clear();
  for (const m of Object.values(mocks)) m.mockReset();
  mocks.fetch.mockImplementation(async () => new Uint8Array([1, 2, 3]));
  mocks.importKey.mockImplementation(async () => ({}) as CryptoKey);
  mocks.decrypt.mockImplementation(async () => PAGE);
  mocks.visit.mockResolvedValue(undefined);
  mocks.follow.mockResolvedValue(1);
  mocks.unfollow.mockResolvedValue(undefined);
  userId = `follow-ui-${++n}`;
  await openUserDb(userId);
  useSession.setState({ status: 'signedOut', user: null, licence: null });
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  closeUserDb();
  await deleteUserDb(userId);
});

describe('"Follow this case" on the shared page', () => {
  it('is there once the case is shown, with its own name, and not while the link is dead', async () => {
    mocks.fetch.mockResolvedValue('gone');
    await render();
    expect(btn()).toBeNull();
    await act(async () => root!.unmount());
    host!.remove();
    mocks.fetch.mockImplementation(async () => new Uint8Array([1]));
    await render();
    expect(btn()!.textContent).toBe('Follow'); // the dock's short word; the whole sentence is its name for screen readers and its tooltip
    expect(btn()!.getAttribute('aria-label')).toBe('Follow this case');
  });

  it('signed out: keeps the link (id, key, title, doctor) on this browser for a day and goes to sign-up; nothing is sent to the server', async () => {
    await render();
    await click(btn());
    expect(host!.querySelector('[data-where]')!.textContent).toBe(`/register?src=share&sh=${ID}&follow=${ID}`);
    expect(readFollowStash()).toMatchObject({ shareId: ID, key: KEY, title: 'Orthodontics · Crowding', doctor: 'Dr. Sara Hassan' });
    expect(mocks.follow).not.toHaveBeenCalled();
    // the key is in the stash only, never in the address that was navigated to
    expect(host!.querySelector('[data-where]')!.textContent).not.toContain(KEY);
  });

  it('signed in: follows at once, keeps the key on this device and shows "Following"; tapping again unfollows', async () => {
    useSession.setState({ status: 'signedIn', user: { id: userId } as never });
    await render();
    await click(btn());
    expect(mocks.follow).toHaveBeenCalledWith(ID);
    expect(btn()!.textContent).toBe('Following');
    expect(btn()!.getAttribute('aria-pressed')).toBe('true');
    expect(await loadFollow(ID)).toMatchObject({ key: KEY, title: 'Orthodontics · Crowding', doctor: 'Dr. Sara Hassan' });
    await click(btn());
    expect(mocks.unfollow).toHaveBeenCalledWith(ID);
    expect(btn()!.textContent).toBe('Follow');
    expect(await loadFollow(ID)).toBeNull();
  });

  it('a dentist who already follows it sees "Following" straight away', async () => {
    useSession.setState({ status: 'signedIn', user: { id: userId } as never });
    const { rememberFollow } = await import('./follow');
    await rememberFollow({ shareId: ID, key: KEY, title: 'T', doctor: '' });
    await render();
    expect(btn()!.textContent).toBe('Following');
  });

  it("says why when it cannot follow (the case's followers are full), and hides for the dentist's own case", async () => {
    useSession.setState({ status: 'signedIn', user: { id: userId } as never });
    mocks.follow.mockRejectedValueOnce(new ShareFollowError('followers_full'));
    await render();
    await click(btn());
    expect(host!.querySelector('[data-share-follow-error]')!.textContent).toBe('This case already has the most followers allowed.');
    mocks.follow.mockRejectedValueOnce(new ShareFollowError('own'));
    await click(btn());
    expect(btn()).toBeNull();
  });

  it('English even when this browser once chose Arabic', async () => {
    localStorage.setItem('cc.linkLang', 'ar'); // an old saved choice: no longer applies to the shared case
    await render();
    expect(btn()!.textContent).not.toBe('تابع');
    expect(btn()!.getAttribute('aria-label')).toBe('Follow this case');
  });

  it('an old page built only in Arabic: the words are Arabic and the button keeps its 44 px height', async () => {
    mocks.decrypt.mockImplementation(async () => PAGE.replace('<html', '<html lang="ar" dir="rtl"'));
    await render();
    expect(btn()!.textContent).toBe('تابع');
    expect(btn()!.getAttribute('aria-label')).toBe('تابع هذه الحالة');
    expect(btn()!.className).toContain('h-11');
    await i18n.changeLanguage('en');
  });
});

describe('the key survives sign-up (FollowBridge)', () => {
  const stash = (at = Date.now()) => localStorage.setItem(FOLLOW_STASH_KEY, JSON.stringify({ shareId: ID, key: KEY, title: 'Orthodontics · Crowding', doctor: 'Dr. Sara Hassan', at }));

  it('once signed in, makes the follow, keeps the key on the device, clears the stash and says so', async () => {
    stash();
    useSession.setState({ status: 'signedIn', user: { id: userId } as never });
    await render('/somewhere', <FollowBridge />);
    await settle(150);
    expect(mocks.follow).toHaveBeenCalledWith(ID);
    expect(await loadFollow(ID)).toMatchObject({ key: KEY, title: 'Orthodontics · Crowding' });
    expect(readFollowStash()).toBeNull();
    expect(mocks.toast).toHaveBeenCalledWith('You follow this case now. Find it under Followed cases.', { tone: 'ok' });
  });

  it('does nothing while signed out, and drops a stash older than a day', async () => {
    stash();
    await render('/somewhere', <FollowBridge />);
    await settle(100);
    expect(mocks.follow).not.toHaveBeenCalled();
    expect(readFollowStash()).not.toBeNull();
    await act(async () => root!.unmount());
    host!.remove();
    stash(Date.now() - 25 * 3_600_000);
    useSession.setState({ status: 'signedIn', user: { id: userId } as never });
    await render('/somewhere', <FollowBridge />);
    await settle(100);
    expect(mocks.follow).not.toHaveBeenCalled();
    expect(readFollowStash()).toBeNull();
  });

  it('a case that has ended is said so and the stash is cleared; trouble with the connection keeps it for the next start', async () => {
    stash();
    useSession.setState({ status: 'signedIn', user: { id: userId } as never });
    mocks.follow.mockRejectedValueOnce(new ShareFollowError('gone'));
    await render('/somewhere', <FollowBridge />);
    await settle(150);
    expect(mocks.toast).toHaveBeenCalledWith('This case is no longer shared.', { tone: 'error' });
    expect(readFollowStash()).toBeNull();
    await act(async () => root!.unmount());
    host!.remove();
    mocks.toast.mockReset();
    stash();
    mocks.follow.mockRejectedValueOnce(new Error('offline'));
    await render('/somewhere', <FollowBridge />);
    await settle(150);
    expect(readFollowStash()).not.toBeNull();
    expect(mocks.toast).not.toHaveBeenCalled();
  });
});
