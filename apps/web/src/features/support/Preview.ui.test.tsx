import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';
import i18n from '@/i18n';
import { PicturePreview, type Draft } from './Preview';

let root: Root | null = null;
let host: HTMLElement | null = null;
const shrunk = (name: string) => ({ blob: new Blob([name], { type: 'image/jpeg' }), width: 800, height: 600 });

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  URL.createObjectURL = vi.fn(() => 'blob:test');
  URL.revokeObjectURL = vi.fn();
  (Element.prototype as unknown as { scrollTo: () => void }).scrollTo = () => undefined;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
});

function mount(draft: Draft, props: Partial<Parameters<typeof PicturePreview>[0]> = {}) {
  const handlers = { onSend: vi.fn(), onRetake: vi.fn(), onCancel: vi.fn() };
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<PicturePreview draft={draft} online {...handlers} {...props} />));
  return handlers;
}
const button = (label: RegExp) => Array.from(host!.querySelectorAll('button')).find((b) => label.test(b.textContent ?? '') || label.test(b.getAttribute('aria-label') ?? ''))!;

describe('PicturePreview', () => {
  it('a capture starts with patient data hidden and sends the hidden copy; switching it off sends the real screen', () => {
    const masked = shrunk('masked');
    const real = shrunk('real');
    const h = mount({ kind: 'capture', masked, unmasked: real, maskSkipped: false });
    const toggle = host!.querySelector<HTMLElement>('[role="switch"]')!;
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(host!.textContent).toContain('Patient privacy: hidden by default.');

    act(() => button(/Send picture/).click());
    expect(h.onSend).toHaveBeenLastCalledWith(masked, '');

    act(() => toggle.click());
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    const note = host!.querySelector('textarea')!;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      setter.call(note, 'Button does nothing');
      note.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => button(/Send picture/).click());
    expect(h.onSend).toHaveBeenLastCalledWith(real, 'Button does nothing');
  });

  it('cannot send the real screen before it is ready', () => {
    mount({ kind: 'capture', masked: shrunk('masked'), unmasked: null, maskSkipped: false });
    act(() => host!.querySelector<HTMLElement>('[role="switch"]')!.click());
    expect(button(/Send picture/).disabled).toBe(true);
  });

  it('when masking was skipped the switch is off and locked, a warning shows, and the picture can be sent at once', () => {
    const pic = shrunk('whole');
    const h = mount({ kind: 'capture', masked: pic, unmasked: pic, maskSkipped: true });
    const toggle = host!.querySelector<HTMLButtonElement>('[role="switch"]')!;
    expect(toggle.disabled).toBe(true);
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(host!.textContent).toContain('We couldn’t hide patient details automatically in this picture');
    act(() => toggle.click());
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    act(() => button(/Send picture/).click());
    expect(h.onSend).toHaveBeenLastCalledWith(pic, '');
  });

  it('an attached picture has no switch, only the reminder, and Retake and Cancel call back', () => {
    const h = mount({ kind: 'attached', picture: shrunk('photo') });
    expect(host!.querySelector('[role="switch"]')).toBeNull();
    expect(host!.textContent).toContain('Make sure no patient names or photos are visible.');
    act(() => button(/Retake/).click());
    act(() => button(/Cancel/).click());
    expect(h.onRetake).toHaveBeenCalledTimes(1);
    expect(h.onCancel).toHaveBeenCalledTimes(1);
  });

  it('shows the friendly fallback when the capture failed, with nothing to send', () => {
    mount({ kind: 'error', source: 'capture', reason: 'capture' });
    expect(host!.textContent).toContain('You can attach a picture instead.');
    expect(button(/Send picture/).disabled).toBe(true);
  });

  it('cannot send while offline', () => {
    mount({ kind: 'attached', picture: shrunk('photo') }, { online: false });
    expect(button(/Send picture/).disabled).toBe(true);
  });
});

describe('pictures in the conversation', () => {
  it('staff see the picture and a context line; the dentist sees the picture without it', async () => {
    const { Conversation } = await import('./parts');
    const message = {
      id: 1,
      sender: 'user' as const,
      authorName: null,
      body: '',
      kind: 'text' as const,
      options: null,
      botKey: null,
      clientId: 'c1',
      createdAt: new Date(2026, 8, 30, 12, 0).toISOString(),
      attachment: { id: 'att-1', mime: 'image/jpeg' as const, width: 800, height: 600, size: 1000 },
      meta: { path: '/cases/item/patient', appVersion: '2.0.0', lang: 'en' as const, theme: 'dark' as const, viewport: '390x844', online: true, plan: 'trial' },
    };
    const images = { load: vi.fn(), cache: new Map([['att-1', 'blob:cached']]) };
    for (const viewer of ['staff', 'user'] as const) {
      host = document.createElement('div');
      document.body.appendChild(host);
      root = createRoot(host);
      act(() => root!.render(<Conversation messages={[message]} viewer={viewer} images={images} />));
      expect(host.querySelector('img')?.getAttribute('src')).toBe('blob:cached');
      expect(host.textContent?.includes('/cases/item/patient')).toBe(viewer === 'staff');
      expect(images.load).not.toHaveBeenCalled();
      act(() => root?.unmount());
      host.remove();
      root = host = null;
    }
  });
});
