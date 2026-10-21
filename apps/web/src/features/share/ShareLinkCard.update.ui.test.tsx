import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShareDto } from '@casecapture/shared';
import i18n from '@/i18n';
import { ShareLinkCard } from './ShareLinkCard';
import { useAutoTrouble } from '@/features/pages/trouble';
import { useAutoStatus } from '@/features/pages/autoStatus';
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

  it('a Pro link whose page has no identity card yet says so quietly and offers the update, even when the case did not change', async () => {
    const onUpdate = vi.fn();
    await render(<ShareLinkCard share={local} dto={dto()} lang="en" onRemove={() => undefined} update={{ stale: false, card: true, busy: false, onUpdate }} />);
    const panel = host!.querySelector('[data-testid="share-update"]')!;
    expect(host!.querySelector('[data-testid="share-update-card"]')!.textContent).toContain('Update the shared copy to show your Pro identity card.');
    expect(panel.textContent).not.toContain('up to date');
    expect(panel.textContent).toContain('The link stays the same.');
    await act(async () => void host!.querySelector<HTMLElement>('[data-testid="share-update-button"]')!.click());
    expect(onUpdate).toHaveBeenCalledTimes(1);
    await act(async () => root!.unmount());
    host!.remove();
    // Arabic, and no card line once the case itself is behind (that line wins: the update brings both)
    await i18n.changeLanguage('ar');
    await render(<ShareLinkCard share={local} dto={dto()} lang="ar" onRemove={() => undefined} update={{ stale: false, card: true, busy: false, onUpdate }} />);
    expect(host!.querySelector('[data-testid="share-update-card"]')!.textContent).toContain('حدّث النسخة المشاركة لتظهر بطاقة هويتك كعضو Pro.');
    await act(async () => root!.unmount());
    host!.remove();
    await i18n.changeLanguage('en');
    await render(<ShareLinkCard share={local} dto={dto()} lang="en" onRemove={() => undefined} update={{ stale: true, card: true, busy: false, onUpdate }} />);
    expect(host!.querySelector('[data-testid="share-update-card"]')).toBeNull();
    expect(host!.querySelector('[data-testid="share-update"]')!.textContent).toContain('The case changed after you shared it.');
  });

  it('"Keep this page up to date by itself": on, with the time it was last updated; tapping it asks to switch it off; the stale line says it goes out by itself', async () => {
    const onChange = vi.fn();
    const at = new Date(2026, 9, 18, 10, 42).getTime();
    await render(<ShareLinkCard share={{ ...local, sharedAt: at }} dto={dto()} lang="en" onRemove={() => undefined} update={{ stale: true, busy: false, onUpdate: () => undefined, auto: { on: true, onChange } }} />);
    const sw = host!.querySelector<HTMLElement>('#share-auto-AbCdEfGhIjKlMnOp')!;
    expect(sw.getAttribute('aria-checked')).toBe('true');
    expect(host!.querySelector('[data-testid="share-auto-status"]')!.textContent).toMatch(/^Updates by itself · last updated /);
    expect(host!.querySelector('[data-testid="share-update"]')!.textContent).toContain('goes out by itself in a moment');
    expect(host!.querySelector('[data-testid="share-update"]')!.textContent).not.toContain('minute');
    // while the updater counts down, the card says so (the truth of the moment, never a guess)
    await act(async () => useAutoStatus.getState().setDue('c', Date.now() + 9_000));
    expect(host!.querySelector('[data-testid="share-update-live"]')!.textContent).toMatch(/^Sending in [89] s… Or tap Update the shared copy to send it now\.$/);
    expect(host!.querySelector('[data-testid="share-auto-status"]')!.textContent).toMatch(/^Updates by itself · sending in [89] s…$/);
    await act(async () => useAutoStatus.getState().clear());
    // the instant update stays
    expect(host!.querySelector('[data-testid="share-update-button"]')).not.toBeNull();
    await act(async () => void sw.click());
    expect(onChange).toHaveBeenCalledWith(false);
  });

  it('off: says so and gives the old line; a failed automatic update says that a tap is needed', async () => {
    await render(<ShareLinkCard share={local} dto={dto()} lang="en" onRemove={() => undefined} update={{ stale: true, busy: false, onUpdate: () => undefined, auto: { on: false, onChange: () => undefined } }} />);
    expect(host!.querySelector('[data-testid="share-auto-status"]')!.textContent).toContain('Off. Tap Update the shared copy');
    expect(host!.querySelector('[data-testid="share-update"]')!.textContent).toContain('The case changed after you shared it. The link');
    await act(async () => root!.unmount());
    host!.remove();
    await render(<ShareLinkCard share={local} dto={dto()} lang="en" onRemove={() => undefined} update={{ stale: true, busy: false, onUpdate: () => undefined, auto: { on: true, onChange: () => undefined } }} />);
    expect(host!.querySelector('[data-testid="share-auto-trouble"]')).toBeNull();
    useAutoTrouble.getState().set('share', 'c', true);
    await act(async () => undefined);
    expect(host!.querySelector('[data-testid="share-auto-trouble"]')!.textContent).toContain('could not update by itself');
    useAutoTrouble.getState().clear();
  });

  it('in Arabic the switch and its lines are Arabic', async () => {
    await i18n.changeLanguage('ar');
    await render(<ShareLinkCard share={local} dto={dto()} lang="ar" onRemove={() => undefined} update={{ stale: false, busy: false, onUpdate: () => undefined, auto: { on: true, onChange: () => undefined } }} />);
    expect(host!.textContent).toContain('حدّث هذه الصفحة تلقائيًا');
    expect(host!.querySelector('[data-testid="share-auto-status"]')!.textContent).toContain('تتحدّث تلقائيًا');
  });

  it('the link just made has no update panel', async () => {
    await render(<ShareLinkCard share={local} dto={dto()} lang="en" onRemove={() => undefined} />);
    expect(host!.querySelector('[data-testid="share-update"]')).toBeNull();
  });
});
