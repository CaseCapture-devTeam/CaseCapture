import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { useEditor } from '@/app/stores';
import { NewerCopyBar } from './NewerCopyBar';
import { DRIVE_IDLE, useDrive } from './store';

vi.mock('@/app/keyboardSafe', () => ({ useKeyboardOpen: () => keyboard.open }));
const keyboard = vi.hoisted(() => ({ open: false }));

let root: Root | null = null;
let host: HTMLElement | null = null;
const update = vi.fn(async (_id: string) => true);
const WAIT = { timeout: 3000 };

const bar = () => host!.querySelector('[data-newer-copy-bar]');
const buttons = () => [...(bar()?.querySelectorAll('button') ?? [])];
const button = (label: string) => buttons().find((b) => b.textContent?.includes(label));

function setup(over: Partial<ReturnType<typeof useDrive.getState>> = {}, openId: string | null = 'c1') {
  useEditor.setState({ c: openId ? ({ id: openId } as never) : null });
  useDrive.setState({ ...DRIVE_IDLE, ready: true, status: 'idle', updateOpenCase: update, ...over });
}
async function render(delayMs = 0) {
  host = document.createElement('div');
  host.className = 'relative';
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<NewerCopyBar delayMs={delayMs} />));
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  keyboard.open = false;
  update.mockClear();
  update.mockImplementation(async () => true);
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = host = null;
  document.documentElement.dir = 'ltr';
  useEditor.setState({ c: null });
  useDrive.setState({ ...DRIVE_IDLE });
});

describe('the "newer version" bar inside an open case', () => {
  it('shows nothing when no newer copy is held, or when the held one is another case', async () => {
    setup({ restoreHeld: 0, restoreHeldIds: [] });
    await render();
    expect(bar()).toBeNull();
    await act(async () => root!.unmount());
    host!.remove();
    setup({ restoreHeld: 1, restoreHeldIds: ['other'] });
    await render();
    expect(bar()).toBeNull();
  });

  it('safe case: says a newer version is on the other device, with Update now and no Later', async () => {
    setup({ restoreHeld: 1, restoreHeldIds: ['c1'], restoreHeldConflict: [] });
    await render();
    expect(bar()!.textContent).toContain('A newer version of this case is on your other device.');
    expect(button('Update now')).toBeDefined();
    expect(button('Later')).toBeUndefined();
  });

  it('both-changed case: says what happens to this device\'s changes, with Update now and a quiet Later', async () => {
    setup({ restoreHeld: 1, restoreHeldIds: ['c1'], restoreHeldConflict: ['c1'] });
    await render();
    expect(bar()!.textContent).toContain('This case was also changed on your other device. Update now to use that version; what you changed here is kept as an older version.');
    expect(button('Update now')).toBeDefined();
    expect(button('Later')).toBeDefined();
  });

  it('is a polite status that floats (it takes no room in the page), with big buttons and an icon', async () => {
    setup({ restoreHeld: 1, restoreHeldIds: ['c1'], restoreHeldConflict: ['c1'] });
    await render();
    const status = bar()!.querySelector('[role="status"]')!;
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(bar()!.className).toContain('absolute');
    expect(bar()!.className).toContain('pointer-events-none');
    expect(status.className).toContain('pointer-events-auto');
    for (const b of buttons()) expect(b.className).toContain('min-h-11');
    expect(bar()!.querySelector('svg')).not.toBeNull();
    // Tokens, not raw colours.
    expect(bar()!.innerHTML).not.toMatch(/#[0-9a-f]{3,6}|rgb\(/i);
  });

  it('"Update now" asks the lifecycle to update this case, shows it is busy, and the bar goes when the copy has come in', async () => {
    let finish!: () => void;
    update.mockImplementation(() => new Promise<boolean>((r) => (finish = () => r(true))));
    setup({ restoreHeld: 1, restoreHeldIds: ['c1'] });
    await render();
    await act(async () => void button('Update now')!.click());
    expect(update).toHaveBeenCalledWith('c1');
    expect(button('Updating…')).toBeDefined();
    expect(button('Updating…')!.getAttribute('aria-busy')).toBe('true');
    // A second tap while it runs does nothing.
    await act(async () => void button('Updating…')!.click());
    expect(update).toHaveBeenCalledTimes(1);
    await act(async () => {
      finish();
      useDrive.setState({ restoreHeld: 0, restoreHeldIds: [] });
    });
    await vi.waitFor(() => expect(bar()).toBeNull(), WAIT);
  });

  it('"Later" hides the bar for this case until a look at Drive finds it waiting again', async () => {
    setup({ restoreHeld: 1, restoreHeldIds: ['c1'], restoreHeldConflict: ['c1'], lastRestoreAt: 1000 });
    await render();
    await act(async () => void button('Later')!.click());
    await vi.waitFor(() => expect(bar()).toBeNull(), WAIT);
    // Something else changes in the store without a look: still hidden.
    await act(async () => useDrive.setState({ pendingCount: 3 }));
    expect(bar()).toBeNull();
    // The next look finds it again: the bar is back.
    await act(async () => useDrive.setState({ lastRestoreAt: 2000 }));
    await vi.waitFor(() => expect(bar()).not.toBeNull(), WAIT);
  });

  it('waits a moment before showing (a case that updates by itself right after opening never flashes a bar)', async () => {
    setup({ restoreHeld: 1, restoreHeldIds: ['c1'] });
    await render(150);
    expect(bar()).toBeNull();
    await vi.waitFor(() => expect(bar()).not.toBeNull(), WAIT);
    // It came in meanwhile: gone, and a later one waits again.
    await act(async () => useDrive.setState({ restoreHeld: 0, restoreHeldIds: [] }));
    await vi.waitFor(() => expect(bar()).toBeNull(), WAIT);
    await act(async () => useDrive.setState({ restoreHeld: 1, restoreHeldIds: ['c1'] }));
    expect(bar()).toBeNull();
    await vi.waitFor(() => expect(bar()).not.toBeNull(), WAIT);
  });

  it('stays out of the way of the keyboard', async () => {
    keyboard.open = true;
    setup({ restoreHeld: 1, restoreHeldIds: ['c1'] });
    await render();
    expect(bar()).toBeNull();
  });

  it('Arabic, right to left', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    setup({ restoreHeld: 1, restoreHeldIds: ['c1'], restoreHeldConflict: ['c1'] });
    await render();
    expect(bar()!.textContent).toContain('تم تعديل هذه الحالة أيضًا على جهازك الآخر');
    expect(button('حدّث الآن')).toBeDefined();
    expect(button('لاحقًا')).toBeDefined();
    // Logical spacing only (no left/right).
    expect(bar()!.innerHTML).not.toMatch(/\b(?:ml|mr|pl|pr|left|right)-/);
    await act(async () => useDrive.setState({ restoreHeldConflict: [] }));
    expect(bar()!.textContent).toContain('توجد نسخة أحدث من هذه الحالة على جهازك الآخر.');
  });
});
