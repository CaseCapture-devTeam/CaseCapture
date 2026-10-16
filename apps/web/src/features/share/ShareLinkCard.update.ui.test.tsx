import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShareDto } from '@casecapture/shared';
import i18n from '@/i18n';
import { ShareLinkCard } from './ShareLinkCard';
import type { ShareLocal } from './store';

const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const local: ShareLocal = { shareId: 'AbCdEfGhIjKlMnOp', caseId: 'c', key: KEY, hidePatient: true, scope: 'highlights', createdAt: 1, diesAt: Date.now() + 86_400_000 };
const dto = (over: Partial<ShareDto> = {}): ShareDto => ({ id: local.shareId, createdAt: 1, firstOpenedAt: 2, diesAt: Date.now() + 7 * 86_400_000, size: 1, openCount: 12, lastOpenedAt: 3, caseRef: null, keyBox: null, scope: null, hidePatient: null, ...over });

let root: Root | null = null;
let host: HTMLElement | null = null;
async function render(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(node));
}
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
});

describe('the link card: followers and updating the shared copy', () => {
  it('says how many dentists follow the link next to how often it was opened', async () => {
    await render(<ShareLinkCard share={local} dto={dto({ followers: 3 })} lang="en" onRemove={() => undefined} />);
    expect(host!.querySelector('[data-testid="share-opened"]')!.textContent).toContain('Opened 12 times · 3 dentists follow it');
    await act(async () => root!.unmount());
    host!.remove();
    await render(<ShareLinkCard share={local} dto={dto({ followers: 0 })} lang="en" onRemove={() => undefined} />);
    expect(host!.querySelector('[data-testid="share-opened"]')!.textContent).not.toContain('follow');
  });

  it('Arabic followers use the Arabic plural words', async () => {
    await i18n.changeLanguage('ar');
    await render(<ShareLinkCard share={local} dto={dto({ followers: 3 })} lang="ar" onRemove={() => undefined} />);
    expect(host!.querySelector('[data-testid="share-opened"]')!.textContent).toContain('3 أطباء يتابعونه');
  });

  it('a copy that is behind offers the update with the link staying the same; an up-to-date one only says so', async () => {
    const onUpdate = vi.fn();
    await render(<ShareLinkCard share={local} dto={dto()} lang="en" onRemove={() => undefined} update={{ stale: true, busy: false, onUpdate }} />);
    const panel = host!.querySelector('[data-testid="share-update"]')!;
    expect(panel.textContent).toContain('The case changed after you shared it.');
    expect(panel.textContent).toContain('The link stays the same.');
    await act(async () => void host!.querySelector<HTMLElement>('[data-testid="share-update-button"]')!.click());
    expect(onUpdate).toHaveBeenCalledTimes(1);
    await act(async () => root!.unmount());
    host!.remove();
    await render(<ShareLinkCard share={local} dto={dto()} lang="en" onRemove={() => undefined} update={{ stale: false, busy: false, onUpdate }} />);
    expect(host!.querySelector('[data-testid="share-update"]')!.textContent).toContain('The shared copy is up to date.');
    expect(host!.querySelector('[data-testid="share-update-button"]')).toBeNull();
  });

  it('the link just made has no update panel', async () => {
    await render(<ShareLinkCard share={local} dto={dto()} lang="en" onRemove={() => undefined} />);
    expect(host!.querySelector('[data-testid="share-update"]')).toBeNull();
  });
});
