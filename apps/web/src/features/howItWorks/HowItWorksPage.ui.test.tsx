import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { DEFAULT_SETTINGS, useSettings } from '@/app/stores';
import { useSession } from '@/features/auth/session';
import { useNewCase } from '@/features/cases/newCase';
import HowItWorksPage from './HowItWorksPage';

// Real timers for waiting on animations (the story's own clock runs on the fake ones).
const realSetTimeout = globalThis.setTimeout;
let root: Root | null = null;
let host: HTMLElement | null = null;
let reduced = false;
const realMatchMedia = window.matchMedia;
const realFetch = globalThis.fetch;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  reduced = false;
  window.matchMedia = ((q: string) => ({
    matches: reduced && q.includes('prefers-reduced-motion'),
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
  useSession.setState({ status: 'signedOut', user: null });
  useSettings.setState({ ...DEFAULT_SETTINGS, loaded: true, patch: (p) => useSettings.setState(p) });
  useNewCase.setState({ open: false });
});
afterEach(async () => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  vi.useRealTimers();
  window.matchMedia = realMatchMedia;
  globalThis.fetch = realFetch;
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
});

function Where() {
  const loc = useLocation();
  return <output data-testid="where">{loc.pathname}</output>;
}

function mount(url = '/how-it-works', standalone = true) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <MemoryRouter initialEntries={[url]}>
        <Where />
        <Routes>
          <Route path="/how-it-works" element={<HowItWorksPage standalone={standalone} />} />
          <Route path="*" element={<p>elsewhere</p>} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  return host;
}

const live = () => host!.querySelector('[data-testid="story-live"]')!.textContent ?? '';
const btn = (label: string | RegExp) =>
  [...host!.querySelectorAll('button')].find((b) => (typeof label === 'string' ? b.getAttribute('aria-label') === label || b.textContent === label : label.test(b.getAttribute('aria-label') ?? b.textContent ?? '')));
const click = (el: Element | undefined) => act(() => (el as HTMLElement).click());
const tick = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));
/** Let n scenes play out (one at a time: the clock for the next scene is only set once the screen has caught up). */
async function scenes(n: number) {
  for (let i = 0; i < n; i++) await tick(4000);
}
const current = () => host!.querySelector('[aria-current="step"]')?.getAttribute('data-segment') ?? null;
const key = (k: string, target: EventTarget = document.body) => act(() => void target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })));
/** Wait (real time) until the headline on screen is the one we expect: the old text fades out first. */
async function headline(text: string) {
  for (let i = 0; i < 60; i++) {
    if (host!.querySelector('h2')?.textContent === text) return;
    await act(async () => new Promise<void>((r) => realSetTimeout(r, 25)));
  }
  throw new Error(`headline never became "${text}": "${host!.querySelector('h2')?.textContent}"`);
}

describe('How it works: the story', () => {
  it('opens on scene 1 with a headline, one supporting line, five progress segments and a page title', () => {
    mount();
    expect(host!.querySelector('h1')!.textContent).toBe('How it works');
    expect(host!.querySelector('h2')!.textContent).toBe('Snap your case photos');
    expect(host!.textContent).toContain('Take them the way you always do, with your phone or your camera.');
    expect(host!.querySelectorAll('[data-segment]')).toHaveLength(5);
    expect(current()).toBe('1');
    expect(document.title).toBe('How it works · CaseCapture');
    // The picture is decorative; each scene is announced politely instead.
    expect(host!.querySelector('[data-testid="story-stage"]')!.getAttribute('aria-hidden')).toBe('true');
    const status = host!.querySelector('[data-testid="story-live"]')!;
    expect(status.getAttribute('role')).toBe('status');
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(live()).toBe('Scene 1 of 5: Snap your case photos. Take them the way you always do, with your phone or your camera.');
  });

  it('plays by itself, about 4 s per scene, and ends on the call to action after the fifth', async () => {
    mount();
    await tick(3900);
    expect(current()).toBe('1');
    await tick(200);
    expect(current()).toBe('2');
    expect(live()).toContain('Scene 2 of 5: Drop them in, they sort themselves.');
    await scenes(3);
    expect(current()).toBe('5');
    await tick(4000);
    expect(current()).toBeNull();
    expect(live()).toContain('Ready when you are');
    // It stops there: nothing moves on its own any more.
    await tick(20_000);
    expect(live()).toContain('Ready when you are');
  });

  it('pause keeps the time left in the scene and play carries on from there', async () => {
    mount();
    await tick(3000);
    click(btn('Pause'));
    expect(btn('Play')).toBeDefined();
    await tick(30_000);
    expect(current()).toBe('1');
    click(btn('Play'));
    await tick(900);
    expect(current()).toBe('1');
    await tick(200);
    expect(current()).toBe('2');
  });

  it('pauses while the tab is hidden and resumes when it is back (only if it was playing)', async () => {
    mount();
    const setVisibility = (state: 'hidden' | 'visible') => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
      act(() => void document.dispatchEvent(new Event('visibilitychange')));
    };
    await tick(1000);
    setVisibility('hidden');
    await tick(60_000);
    expect(current()).toBe('1');
    setVisibility('visible');
    await tick(3100);
    expect(current()).toBe('2');
    // Paused by the dentist, then hidden and shown: it stays paused.
    click(btn('Pause'));
    setVisibility('hidden');
    setVisibility('visible');
    await tick(30_000);
    expect(current()).toBe('2');
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  });

  it('previous, next and the segments move around; the scene text follows', async () => {
    mount();
    click(btn('Pause'));
    expect(btn('Previous scene')!.hasAttribute('disabled')).toBe(true);
    click(btn('Next scene'));
    expect(current()).toBe('2');
    click(btn('Next scene'));
    expect(current()).toBe('3');
    await headline('Tick a few chips');
    click(btn('Previous scene'));
    expect(current()).toBe('2');
    click(btn(/^Go to scene 4:/));
    expect(current()).toBe('4');
    expect(live()).toContain('One tap: PowerPoint, PDF and a web page');
    // Going by hand while paused stays paused.
    await tick(20_000);
    expect(current()).toBe('4');
  });

  it('arrow keys work, and are mirrored in Arabic', async () => {
    mount();
    click(btn('Pause'));
    key('ArrowRight');
    expect(current()).toBe('2');
    key('ArrowLeft');
    expect(current()).toBe('1');
    act(() => root!.unmount());
    host!.remove();

    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    mount();
    click(btn('إيقاف مؤقت'));
    key('ArrowLeft');
    expect(current()).toBe('2');
    key('ArrowRight');
    expect(current()).toBe('1');
  });

  it('keys typed into a field or a dialog are left alone', () => {
    mount();
    click(btn('Pause'));
    const input = document.createElement('input');
    host!.appendChild(input);
    key('ArrowRight', input);
    expect(current()).toBe('1');
  });

  it('a swipe steps through the scenes, towards the start of the line goes forward', () => {
    mount();
    click(btn('Pause'));
    const section = host!.querySelector('section')!;
    const swipe = (dx: number) => {
      act(() => void section.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 200, clientY: 100 })));
      act(() => void section.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 200 + dx, clientY: 104 })));
    };
    swipe(-90);
    expect(current()).toBe('2');
    swipe(90);
    expect(current()).toBe('1');
    swipe(-10);
    expect(current()).toBe('1');
  });

  it('"Skip to the end" jumps to the call to action; "Watch again" replays from scene 1', async () => {
    mount();
    click(btn(/Skip to the end/));
    expect(current()).toBeNull();
    expect(btn('Next scene')!.hasAttribute('disabled')).toBe(true);
    click(btn('Watch again'));
    expect(current()).toBe('1');
    expect(btn('Pause')).toBeDefined();
    await tick(4100);
    expect(current()).toBe('2');
  });

  it('?scene=N opens at that scene, and ?loop=1 plays on forever with no buttons and no call to action', async () => {
    mount('/how-it-works?scene=3&loop=1');
    expect(current()).toBe('3');
    expect(host!.querySelector('[data-testid="how-it-works"]')!.getAttribute('data-mode')).toBe('loop');
    // Clean for recording: no header, no controls, a visually hidden title; the progress stays.
    expect(host!.querySelector('header')).toBeNull();
    expect(btn('Next scene')).toBeUndefined();
    expect(btn('Pause')).toBeUndefined();
    expect(host!.querySelector('h1')!.className).toContain('sr-only');
    expect(host!.querySelectorAll('[data-segment]')).toHaveLength(5);
    await scenes(3);
    expect(current()).toBe('1');
    await scenes(7);
    expect(current()).not.toBeNull();
    expect(host!.querySelector('a[href="/register"]')).toBeNull();
  });
});

describe('How it works: the ending', () => {
  const finish = () => click(btn(/Skip to the end/));

  it('signed out: "Create a free account" and "Log in"', async () => {
    mount();
    finish();
    await headline('Ready when you are');
    const reg = host!.querySelector<HTMLAnchorElement>('a[href="/register"]')!;
    expect(reg.textContent).toBe('Create a free account');
    // The header has a Log in link too, so the one in the ending is the second.
    expect([...host!.querySelectorAll('a[href="/login"]')].some((a) => a.textContent === 'Log in')).toBe(true);
    expect(host!.textContent).toContain('Free to start.');
    expect(btn('Start your first case')).toBeUndefined();
  });

  it('signed in: "Start your first case" opens the New case dialog; no sign-up links', async () => {
    useSession.setState({ status: 'signedIn', user: { id: 'u1', name: 'Dr A', email: 'a@x.com', role: 'dentist' } as never });
    mount('/how-it-works', false);
    finish();
    await headline('Ready when you are');
    expect(host!.querySelector('a[href="/register"]')).toBeNull();
    expect(host!.querySelector('header')).toBeNull();
    expect(host!.querySelector('[data-testid="how-it-works"]')!.getAttribute('data-mode')).toBe('app');
    expect(useNewCase.getState().open).toBe(false);
    click(btn('Start your first case'));
    expect(useNewCase.getState().open).toBe(true);
    expect(host!.querySelector('a[href="/"]')!.textContent).toBe('Back to Home');
  });

  it('the ending takes focus (so a keyboard user lands on the next thing to do)', async () => {
    mount();
    finish();
    await headline('Ready when you are');
    expect(document.activeElement).toBe(host!.querySelector('h2'));
  });
});

describe('How it works: remembering that it was seen', () => {
  beforeEach(() => useSession.setState({ status: 'signedIn', user: { id: 'u1', name: 'Dr A', email: 'a@x.com', role: 'dentist' } as never }));

  it('finishing the story sets the onboarded flag', async () => {
    mount('/how-it-works', false);
    expect(useSettings.getState().onboarded).toBe(false);
    await scenes(5);
    expect(useSettings.getState().onboarded).toBe(true);
  });

  it('skipping sets it too; in the welcome visit "Skip" goes straight to Home', () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() =>
      root!.render(
        <MemoryRouter initialEntries={[{ pathname: '/how-it-works', state: { welcome: true } }]}>
          <Where />
          <Routes>
            <Route path="/how-it-works" element={<HowItWorksPage />} />
            <Route path="*" element={<p>elsewhere</p>} />
          </Routes>
        </MemoryRouter>,
      ),
    );
    click(btn('Skip'));
    expect(useSettings.getState().onboarded).toBe(true);
    expect(host.querySelector('[data-testid="where"]')!.textContent).toBe('/');
  });

  it('reading part of it (leaving early) does not set the flag', async () => {
    mount('/how-it-works', false);
    await scenes(2);
    expect(useSettings.getState().onboarded).toBe(false);
  });

  it('nothing is saved for a visitor who is not signed in', async () => {
    useSession.setState({ status: 'signedOut', user: null });
    mount();
    await scenes(5);
    expect(useSettings.getState().onboarded).toBe(false);
  });
});

describe('How it works: reduced motion', () => {
  beforeEach(() => {
    reduced = true;
  });

  it('never moves on its own and offers no play button; the buttons still work', async () => {
    mount();
    expect(btn('Pause')).toBeUndefined();
    expect(btn('Play')).toBeUndefined();
    await tick(60_000);
    expect(current()).toBe('1');
    // The progress is a still bar (no running animation).
    expect(host!.querySelector('.story-fill')).toBeNull();
    click(btn('Next scene'));
    expect(current()).toBe('2');
    key('ArrowRight');
    expect(current()).toBe('3');
  });

  it('even a looping link does not play', async () => {
    mount('/how-it-works?loop=1');
    await tick(60_000);
    expect(current()).toBe('1');
  });
});

describe('How it works: Arabic and no network', () => {
  it('shows natural Arabic copy for the five scenes and the ending, right to left', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    mount();
    expect(host!.querySelector('h1')!.textContent).toBe('كيف يعمل');
    expect(host!.querySelector('h2')!.textContent).toBe('التقط صور حالتك');
    expect(document.title).toBe('كيف يعمل · كيس كابتشر');
    expect(live()).toBe('المشهد 1 من 5: التقط صور حالتك. صوّرها كما تعوّدت، بهاتفك أو بكاميرتك.');
    const en = i18n.getResourceBundle('en', 'translation').howItWorks as Record<string, string>;
    const ar = i18n.getResourceBundle('ar', 'translation').howItWorks as Record<string, string>;
    expect(Object.keys(ar).sort()).toEqual(Object.keys(en).sort());
    for (const k of Object.keys(en)) {
      if (['filePdf', 'opg'].includes(k)) continue;
      expect(ar[k], k).not.toBe(en[k]);
      expect(ar[k]!.trim(), k).not.toBe('');
    }
    expect(host!.querySelector('[role="group"]')!.getAttribute('aria-label')).toBe('تقدّم القصة');
  });

  it('the page and the whole story make no network calls', async () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as never;
    const xhr = vi.spyOn(XMLHttpRequest.prototype, 'open');
    mount();
    await scenes(6);
    click(btn('Watch again'));
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(xhr).not.toHaveBeenCalled();
    xhr.mockRestore();
  });

  it('controls are at least 44px targets (the buttons carry the size-11 class) and named for screen readers', () => {
    mount();
    for (const b of host!.querySelectorAll('button')) {
      expect(b.getAttribute('aria-label') ?? b.textContent, b.outerHTML).toBeTruthy();
    }
    for (const label of ['Previous scene', 'Pause', 'Next scene']) expect(btn(label)!.className).toContain('!size-11');
    for (const seg of host!.querySelectorAll('[data-segment]')) expect(seg.className).toContain('h-11');
  });
});
