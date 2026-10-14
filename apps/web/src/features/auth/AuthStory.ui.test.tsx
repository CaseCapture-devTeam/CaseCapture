import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { DEFAULT_GLOBAL_FEATURES } from '@casecapture/shared';

vi.mock('./session', () => ({
  useSession: (sel: (s: unknown) => unknown) => sel({ login: async () => ({ kind: 'done' }), register: async () => ({ ok: true }), notice: null, clearNotice: () => undefined }),
}));
vi.mock('./lastIdentifier', () => ({ loadLastIdentifier: async () => null }));
vi.mock('./MfaStep', () => ({ MfaStep: () => null }));

import LoginPage from './LoginPage';
import RegisterPage from './RegisterPage';
import ForgotPage from './ForgotPage';
import { useAppConfig } from '@/features/appconfig/store';

let root: Root | null = null;
let host: HTMLElement | null = null;
let wide = false;
const realMatchMedia = window.matchMedia;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  wide = false;
  window.matchMedia = ((q: string) => ({
    matches: wide && q.includes('min-width: 64rem'),
    media: q,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    onchange: null,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
  useAppConfig.setState({ config: { support: { whatsapp: '', email: '', helpEn: '', helpAr: '' }, registrationOpen: true } as never });
});
afterEach(async () => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  window.matchMedia = realMatchMedia;
  useAppConfig.setState({ config: null });
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
});

function mount(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<MemoryRouter initialEntries={['/login']}>{node}</MemoryRouter>));
  return host;
}
const q = (sel: string) => host!.querySelector<HTMLElement>(sel);
/** Wait (real time) for the lazily loaded story to arrive. */
async function storyArrives(variant: 'panel' | 'strip') {
  for (let i = 0; i < 120; i++) {
    if (q(`[data-testid="story-embed"][data-variant="${variant}"]`)) return;
    await act(async () => new Promise<void>((r) => setTimeout(r, 25)));
  }
  throw new Error('the story never arrived');
}
const before = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe('the story on the sign-in screens', () => {
  it('phones and tablets: the form is there at once, the empty strip holds the space, then the story arrives above the card', async () => {
    mount(<LoginPage />);
    // Straight away: the form works, the story has not loaded, but its box is already reserved.
    expect(q('input[name="username"]')).not.toBeNull();
    expect(q('[data-testid="story-embed"]')).toBeNull();
    expect(q('[data-testid="story-embed-skeleton"]')).not.toBeNull();
    expect(q('aside')!.querySelector('[data-testid="story-embed"],[data-testid="story-embed-skeleton"]')).toBeNull();

    await storyArrives('strip');
    expect(q('[data-testid="story-embed-skeleton"]')).toBeNull();
    const strip = q('[data-testid="story-embed"]')!;
    // It comes AFTER the form for the keyboard and screen readers, and is drawn above the card.
    expect(before(q('form')!, strip)).toBe(true);
    expect(q('[data-testid="story-strip-slot"]')!.className).toContain('order-first');
    // Auto-playing loop: tiny progress segments and a pause button, no other controls; it links to the full story.
    expect(strip.querySelectorAll('[data-testid="story-embed-progress"] > span')).toHaveLength(27);
    expect(q('[data-testid="story-embed-pause"]')!.getAttribute('aria-label')).toBe('Pause');
    expect(q('[data-testid="story-embed-title"]')!.textContent).toBe('Drop your photos in, they sort themselves');
    const link = q('[data-testid="story-embed-textlink"]') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('/how-it-works');
    expect(link.textContent).toContain('See how it works');
    // The picture is a shortcut to the same place, not a second tab stop.
    expect(q('[data-testid="story-embed-link"]')!.getAttribute('tabindex')).toBe('-1');
    // The pause button works.
    act(() => q('[data-testid="story-embed-pause"]')!.click());
    expect(q('[data-testid="story-embed-pause"]')!.getAttribute('aria-label')).toBe('Play');
  });

  it('a signed-out visitor never gets the team scenes (22 and 26), even when the owner has Team cases on in the public config (it needs the licence card too)', async () => {
    useAppConfig.setState({ config: { support: { whatsapp: '', email: '', helpEn: '', helpAr: '' }, registrationOpen: true, globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, teams: true } } as never });
    mount(<LoginPage />);
    await storyArrives('strip');
    expect(q('[data-testid="story-embed"]')!.querySelectorAll('[data-testid="story-embed-progress"] > span')).toHaveLength(27);
  });

  it('wide screens: the story plays inside the brand panel, the picture opens the full page, and the form still comes first', async () => {
    wide = true;
    mount(<LoginPage />);
    expect(q('input[name="username"]')).not.toBeNull();
    expect(q('[data-testid="story-embed"]')).toBeNull();
    await storyArrives('panel');
    const aside = q('aside')!;
    expect(aside.contains(q('[data-testid="story-embed"]'))).toBe(true);
    expect(q('[data-testid="story-strip-slot"]')).toBeNull();
    expect(aside.className).toContain('lg:order-first');
    expect(before(q('form')!, aside)).toBe(true);
    expect(q('[data-testid="story-embed-label"]')!.textContent).toBe('Step 1 · Photos');
    expect(q('[data-testid="story-embed-link"]')!.getAttribute('href')).toBe('/how-it-works');
    expect(q('[data-testid="story-embed-link"]')!.getAttribute('tabindex')).toBeNull();
  });

  it('the register page has it too', async () => {
    mount(<RegisterPage />);
    expect(q('form')).not.toBeNull();
    await storyArrives('strip');
    expect(before(q('form')!, q('[data-testid="story-embed"]')!)).toBe(true);
  });

  it('the other sign-in pages (forgot password) do not show it', async () => {
    mount(<ForgotPage />);
    await act(async () => new Promise<void>((r) => setTimeout(r, 400)));
    expect(q('[data-testid="story-embed"]')).toBeNull();
    expect(q('[data-testid="story-embed-skeleton"]')).toBeNull();
    expect(q('[data-testid="story-strip-slot"]')).toBeNull();
  });

  it('is in natural Arabic, right to left', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    mount(<LoginPage />);
    await storyArrives('strip');
    expect(q('[data-testid="story-embed-title"]')!.textContent).toBe('أسقط صورك وسترتّب نفسها');
    expect(q('[data-testid="story-embed-textlink"]')!.textContent).toContain('شاهد كيف يعمل');
    expect(q('[data-testid="story-embed-pause"]')!.getAttribute('aria-label')).toBe('إيقاف مؤقت');
    expect(q('[data-testid="story-embed"]')!.getAttribute('aria-label')).toBe('كيف يعمل كيس كابتشر');
  });
});
