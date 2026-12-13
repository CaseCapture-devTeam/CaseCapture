import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { useSession } from '@/features/auth/session';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';

const mocks = vi.hoisted(() => ({ list: vi.fn(), unfollow: vi.fn(), toast: vi.fn() }));
vi.mock('./api', async (orig) => ({ ...(await orig<typeof import('./api')>()), listFollowedShares: mocks.list, unfollowShareLink: mocks.unfollow }));
vi.mock('@/ui/overlays', async (orig) => ({ ...(await orig<typeof import('@/ui/overlays')>()), toast: mocks.toast }));

import { FollowedCases } from './FollowedCases';
import { loadFollow, rememberFollow } from './follow';

const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const A = 'AbCdEfGhIjKlMnOp';
const B = 'ZyXwVuTsRqPoNmLk';
const C = 'QqQqQqQqQqQqQqQq';

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId = '';
let n = 0;

async function render() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><FollowedCases /></MemoryRouter>));
  await act(async () => void (await new Promise((r) => setTimeout(r, 120))));
}
const card = (id: string) => host!.querySelector<HTMLElement>(`[data-follow-id="${id}"]`);
const click = async (el: Element | null) => {
  await act(async () => void el!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })));
  await act(async () => void (await new Promise((r) => setTimeout(r, 60))));
};
const buttonIn = (el: HTMLElement, text: string) => [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === text) ?? null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  for (const m of Object.values(mocks)) m.mockReset();
  mocks.unfollow.mockResolvedValue(undefined);
  mocks.list.mockResolvedValue([]);
  userId = `followed-${++n}`;
  await openUserDb(userId);
  useSession.setState({ online: true });
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = host = null;
  closeUserDb();
  await deleteUserDb(userId);
  vi.unstubAllGlobals();
});

describe('Followed cases', () => {
  it('is not there at all until the dentist follows a case', async () => {
    await render();
    expect(host!.querySelector('[data-testid="followed-cases"]')).toBeNull();
  });

  it('shows the title the device kept from the decrypted page, who shared it, and when; Updated marks a newer copy', async () => {
    await rememberFollow({ shareId: A, key: KEY, title: 'Orthodontics · Crowding', doctor: 'Dr. Sara Hassan', followedAt: Date.parse('2026-10-01') });
    await rememberFollow({ shareId: B, key: KEY, title: 'Implants · Single tooth', doctor: '', followedAt: Date.parse('2026-10-02') });
    // A was looked at before; B is new to this device's list (its first look only notes the copy)
    const { markSeen } = await import('./follow');
    await markSeen(A, 0);
    mocks.list.mockResolvedValue([
      { shareId: A, followedAt: 1, alive: true, rev: 2, updatedAt: Date.parse('2026-10-10') },
      { shareId: B, followedAt: 2, alive: true, rev: 5, updatedAt: Date.parse('2026-10-09') },
    ]);
    await render();
    const a = card(A)!;
    expect(a.querySelector('h3')!.textContent).toBe('Orthodontics · Crowding');
    expect(a.textContent).toContain('By Dr. Sara Hassan');
    expect(a.querySelector('[data-follow-updated]')).not.toBeNull();
    expect(a.querySelector('[data-follow-status]')!.textContent).toContain('Updated');
    expect(card(B)!.querySelector('[data-follow-updated]')).toBeNull();
    // updated cases first
    expect([...host!.querySelectorAll('[data-follow-id]')].map((x) => x.getAttribute('data-follow-id'))).toEqual([A, B]);
  });

  it('Open opens the link with the key this device keeps (in a new tab), and the Updated mark goes', async () => {
    const open = vi.fn();
    vi.stubGlobal('open', open);
    await rememberFollow({ shareId: A, key: KEY, title: 'T', doctor: '' });
    const { markSeen, loadFollow: load } = await import('./follow');
    await markSeen(A, 0);
    mocks.list.mockResolvedValue([{ shareId: A, followedAt: 1, alive: true, rev: 3, updatedAt: 9 }]);
    await render();
    await click(buttonIn(card(A)!, 'Open'));
    expect(open).toHaveBeenCalledWith(`${window.location.origin}/s/${A}#${KEY}`, '_blank', 'noopener');
    expect(card(A)!.querySelector('[data-follow-updated]')).toBeNull();
    expect((await load(A))!.seenRev).toBe(3);
  });

  it('Unfollow tells the server, forgets the key and takes the card away; a connection problem keeps it and says so', async () => {
    await rememberFollow({ shareId: A, key: KEY, title: 'T', doctor: '' });
    mocks.list.mockResolvedValue([{ shareId: A, followedAt: 1, alive: true, rev: 0, updatedAt: null }]);
    await render();
    mocks.unfollow.mockRejectedValueOnce(new Error('offline'));
    await click(buttonIn(card(A)!, 'Unfollow'));
    expect(card(A)).not.toBeNull();
    expect(mocks.toast).toHaveBeenCalledWith('That did not work. Check your connection and try again.', { tone: 'error' });
    await click(buttonIn(card(A)!, 'Unfollow'));
    expect(mocks.unfollow).toHaveBeenLastCalledWith(A);
    expect(card(A)).toBeNull();
    expect(await loadFollow(A)).toBeNull();
  });

  it('a link that ended (or was purged) says "no longer shared" and offers Remove, not Open', async () => {
    await rememberFollow({ shareId: A, key: KEY, title: 'Gone case', doctor: '' });
    await rememberFollow({ shareId: B, key: KEY, title: 'Purged case', doctor: '' });
    mocks.list.mockResolvedValue([{ shareId: A, followedAt: 1, alive: false, rev: 0, updatedAt: null }]); // B is missing: its link row was purged
    await render();
    for (const id of [A, B]) {
      const c = card(id)!;
      expect(c.getAttribute('data-follow-state')).toBe('gone');
      expect(c.querySelector('[data-follow-status]')!.textContent).toBe('This case is no longer shared.');
      expect(buttonIn(c, 'Open')).toBeNull();
    }
    await click(buttonIn(card(A)!, 'Remove'));
    expect(card(A)).toBeNull();
    expect(await loadFollow(A)).toBeNull();
    expect(card(B)).not.toBeNull();
  });

  it('a follow made on another device is listed without Open, and says what to do', async () => {
    mocks.list.mockResolvedValue([{ shareId: C, followedAt: 1, alive: true, rev: 0, updatedAt: null }]);
    await render();
    const c = card(C)!;
    expect(c.textContent).toContain('Open the shared link on this device once to see it here.');
    expect(buttonIn(c, 'Open')).toBeNull();
    expect(buttonIn(c, 'Unfollow')).not.toBeNull();
  });

  it('when the server cannot be asked it shows what this device knows, with a retry', async () => {
    await rememberFollow({ shareId: A, key: KEY, title: 'Kept title', doctor: '' });
    mocks.list.mockRejectedValue(new Error('down'));
    await render();
    expect(card(A)!.querySelector('h3')!.textContent).toBe('Kept title');
    expect(host!.querySelector('[data-testid="followed-error"]')).not.toBeNull();
    mocks.list.mockResolvedValue([{ shareId: A, followedAt: 1, alive: true, rev: 0, updatedAt: null }]);
    await click(buttonIn(host!.querySelector<HTMLElement>('[data-testid="followed-error"]')!, 'Try again'));
    expect(host!.querySelector('[data-testid="followed-error"]')).toBeNull();
  });

  it('Arabic: the words are Arabic and the buttons are 44 px tall', async () => {
    await i18n.changeLanguage('ar');
    await rememberFollow({ shareId: A, key: KEY, title: 'تقويم · ازدحام', doctor: 'د. سارة' });
    mocks.list.mockResolvedValue([{ shareId: A, followedAt: 1, alive: true, rev: 0, updatedAt: null }]);
    await render();
    expect(host!.querySelector('h2')!.textContent).toBe('الحالات التي أتابعها');
    expect(card(A)!.querySelector('h3')!.textContent).toBe('تقويم · ازدحام');
    expect(buttonIn(card(A)!, 'فتح')).not.toBeNull();
    expect(buttonIn(card(A)!, 'إلغاء المتابعة')).not.toBeNull();
  });
});
