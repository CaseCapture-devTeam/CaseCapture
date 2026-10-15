import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';
import i18n from '@/i18n';

const api = vi.hoisted(() => ({ poll: vi.fn(), send: vi.fn(), quick: vi.fn() }));
vi.mock('./api', () => ({ supportApi: api }));

import { SupportHost } from './SupportHost';
import { applySupportSummary, resetSupport, useSupport } from './store';
import { useSession } from '@/features/auth/session';

let root: Root | null = null;
let host: HTMLElement | null = null;
let where = '';
function Where() {
  const l = useLocation();
  where = l.pathname + l.search + l.hash;
  return null;
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (Element.prototype as unknown as { scrollTo: () => void }).scrollTo = () => undefined;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  resetSupport();
  vi.clearAllMocks();
  api.poll.mockResolvedValue({ messages: [], thread: { status: 'open' }, unread: 0, hours: null, whatsapp: null, enabled: true });
  useSession.setState({ status: 'signedIn', user: { id: 'u1' } as never });
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  resetSupport();
  useSession.setState({ status: 'signedOut', user: null });
});

async function mountAt(path: string) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter initialEntries={[path]}>
        <Where />
        <SupportHost />
      </MemoryRouter>,
    ),
  );
  await act(async () => new Promise((r) => setTimeout(r, 30)));
}

describe('the notification of a support reply opens the chat (/?support=1)', () => {
  it('opens the support chat and tidies the address so a reload does not open it again', async () => {
    await mountAt('/?support=1');
    expect(useSupport.getState().open).toBe(true);
    expect(where).toBe('/');
  });

  it('keeps every other part of the address (another page, other query words, the hash)', async () => {
    await mountAt('/subscription?tab=plan&support=1#top');
    expect(useSupport.getState().open).toBe(true);
    expect(where).toBe('/subscription?tab=plan#top');
  });

  it('does nothing for an ordinary address, and nothing when the chat is switched off', async () => {
    await mountAt('/');
    expect(useSupport.getState().open).toBe(false);
    expect(where).toBe('/');
    act(() => root?.unmount());
    host?.remove();
    resetSupport();
    // the pulse said the chat is switched off for this account
    applySupportSummary('u1', { unread: 0, enabled: false, whatsapp: null });
    await mountAt('/?support=1');
    expect(useSupport.getState().open).toBe(false);
    expect(where).toBe('/');
  });

  it('only "1" opens it', async () => {
    await mountAt('/?support=yes');
    expect(useSupport.getState().open).toBe(false);
    expect(where).toBe('/?support=yes');
  });
});

describe('the round support button', () => {
  it('is on Home but not on the "How it works" story, where it covered the Skip button on a phone', async () => {
    await mountAt('/');
    await act(async () => new Promise((r) => setTimeout(r, 30)));
    expect(document.querySelector('[data-support-bubble]')).not.toBeNull();
    act(() => root?.unmount());
    host?.remove();
    await mountAt('/how-it-works?part=1');
    expect(document.querySelector('[data-support-bubble]')).toBeNull();
  });
});
