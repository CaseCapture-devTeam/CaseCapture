import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { useSession } from '@/features/auth/session';
import { closeUserDb, db, deleteUserDb, openUserDb } from '@/storage/db';
import { clearInviteStash, stashInvite } from '../keys';
import { TeamInviteAccept } from './accept';

const accept = vi.hoisted(() => vi.fn());
vi.mock('./acceptCore', () => ({ acceptStashedInvite: accept }));
const toasts = vi.hoisted(() => [] as string[]);
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: (m: string) => void toasts.push(m) }));

const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const TEAM = 'CCCCCCCCCCCCCCCC';
const flush = (ms = 20) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

let root: Root;
let host: HTMLElement;
let userId = '';
let n = 0;
let here = '';

function Where() {
  const l = useLocation();
  here = l.pathname;
  return null;
}

async function mount(path = '/cases') {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <TeamInviteAccept />
        <Routes>
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await flush();
}

beforeEach(async () => {
  userId = `accept-ui-${++n}`;
  await openUserDb(userId);
  clearInviteStash();
  toasts.length = 0;
  accept.mockReset();
  useSession.setState({ status: 'signedIn', user: { id: userId, name: 'Dr. X' } as never });
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  closeUserDb();
  await deleteUserDb(userId);
  window.history.replaceState(null, '', '/');
  useSession.setState({ status: 'signedOut', user: null });
});

describe('<TeamInviteAccept />', () => {
  it('accepts a stashed invitation after sign-in and opens the shared case', async () => {
    accept.mockResolvedValue({ kind: 'joined', teamCaseId: TEAM, role: 'viewer', already: false });
    stashInvite('AAAAAAAAAAAAAAAA', KEY);
    await mount();
    expect(accept).toHaveBeenCalledTimes(1);
    expect(here).toBe(`/cases/shared/${TEAM}`);
  });

  it('does nothing without a stash, and nothing when signed out', async () => {
    await mount();
    expect(accept).not.toHaveBeenCalled();
    await act(async () => root.unmount());
    host.remove();
    useSession.setState({ status: 'signedOut', user: null });
    stashInvite('AAAAAAAAAAAAAAAA', KEY);
    await mount();
    expect(accept).not.toHaveBeenCalled();
    expect(here).toBe('/cases');
  });

  it('says why when the invitation cannot be used, and stays where it is', async () => {
    accept.mockResolvedValue({ kind: 'failed', why: 'gone' });
    stashInvite('AAAAAAAAAAAAAAAA', KEY);
    await mount();
    expect(toasts).toHaveLength(1);
    expect(here).toBe('/cases');
  });

  it('an unlock link stores the key on this device and takes it out of the address bar', async () => {
    window.history.replaceState(null, '', `/cases/shared/${TEAM}#k=${KEY}`);
    await mount(`/cases/shared/${TEAM}`);
    expect((await db.kv.get(`team.key.${TEAM}`))?.value).toBe(KEY);
    expect(window.location.hash).toBe('');
    expect(window.location.pathname).toBe(`/cases/shared/${TEAM}`);
  });

  it('an address with no key, or a broken one, stores nothing', async () => {
    window.history.replaceState(null, '', `/cases/shared/${TEAM}#k=broken`);
    await mount(`/cases/shared/${TEAM}`);
    expect(await db.kv.get(`team.key.${TEAM}`)).toBeUndefined();
  });
});
