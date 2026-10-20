import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The loading screen of the link pages is a script inside index.html (it must draw before any bundle arrives). Here the real text of that script is run in
 * jsdom, at different addresses, so the page and the test can never drift apart.
 */
const html = readFileSync(join(__dirname, '..', '..', 'index.html'), 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);
const LOADER = scripts[1]!;

type Loader = { set: (pct?: number, step?: string, creeping?: boolean) => void; done: () => void; fail: () => void };
const api = () => (window as unknown as { __ccLoader?: Loader }).__ccLoader;
const box = () => document.getElementById('cc-boot');
const pct = () => Number(box()?.querySelector('.ccb-pct span')?.textContent);
const step = () => box()?.querySelector('.ccb-step')?.textContent ?? '';
const q = (s: string) => box()?.querySelector(s) ?? null;

function openAt(path: string, lang?: string): void {
  window.history.pushState({}, '', path);
  if (lang) Object.defineProperty(window.navigator, 'language', { value: lang, configurable: true });
  // the script is the page's own text, run the way the browser runs it: a plain script at the top of the body
  new Function(LOADER)();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-19T10:00:00Z'));
  Object.defineProperty(window.navigator, 'language', { value: 'en-US', configurable: true });
  localStorage.clear();
});
afterEach(() => {
  api()?.fail();
  box()?.remove();
  delete (window as unknown as { __ccLoader?: Loader }).__ccLoader;
  document.head.querySelectorAll('link[rel=modulepreload]').forEach((l) => l.remove());
  vi.restoreAllMocks();
  vi.useRealTimers();
  window.history.pushState({}, '', '/');
});

describe('the inline loading screen: where it shows', () => {
  it('index.html carries exactly two inline scripts: the theme one and the loader', () => {
    expect(scripts).toHaveLength(2);
    expect(scripts[0]).toContain('cc.theme');
    expect(LOADER).toContain('__ccLoader');
  });

  it.each(['/s/AbCdEfGh', '/p/AbCdEfGhIjKlMnOp', '/j/inv123', '/e/abc'])('shows on %s', (path) => {
    openAt(path);
    expect(box()).not.toBeNull();
    expect(api()).toBeDefined();
    expect(box()!.getAttribute('data-kind')).toBe(path[1]);
  });

  it.each(['/', '/cases', '/cases/abc', '/settings/sync', '/subscription', '/portfolio', '/dr/maya', '/how-it-works', '/login', '/s', '/s/', '/pricing/x', '/admin/users'])('does nothing on %s', (path) => {
    openAt(path);
    expect(box()).toBeNull();
    expect(api()).toBeUndefined();
  });

  it('puts the screen at the very start of the body, with the right words for the page', () => {
    document.body.innerHTML = '<div id="root"></div>';
    openAt('/p/AbCdEfGhIjKlMnOp');
    expect(document.body.firstElementChild).toBe(box());
    expect(q('.ccb-title')?.textContent).toBe('Opening your treatment page');
    expect(q('.ccb-ring')?.getAttribute('role')).toBe('progressbar');
    expect(q('img.ccb-logo')?.getAttribute('src')).toBe('/favicon.svg');
    document.body.innerHTML = '';
  });
});

describe('the inline loading screen: what each page gets', () => {
  it('the shared case has the glowing sign-up link (a normal link that knows the case) and rotating benefit lines', () => {
    openAt('/s/AbCdEfGh');
    const cta = q('.ccb-cta a') as HTMLAnchorElement;
    expect(cta.textContent).toBe('Make cases like this, free');
    expect(cta.getAttribute('href')).toBe('/register?src=share&sh=AbCdEfGh');
    expect(q('.ccb-benefit')?.textContent).toBe('Photos and notes become a presentation in minutes');
    vi.advanceTimersByTime(2600 + 300);
    expect(q('.ccb-benefit')?.textContent).toBe('A progress page your patients love');
    vi.advanceTimersByTime(2900);
    expect(q('.ccb-benefit')?.textContent).toBe('English and Arabic, on any device');
    vi.advanceTimersByTime(2900);
    expect(q('.ccb-benefit')?.textContent).toBe('Free to start: 3 cases on us');
    vi.advanceTimersByTime(2900);
    expect(q('.ccb-benefit')?.textContent).toBe('Photos and notes become a presentation in minutes');
  });

  it.each([
    ['/p/AbCdEfGhIjKlMnOp', 'Opening your treatment page'],
    ['/j/inv123', 'Opening your invitation'],
    ['/e/abc', 'Opening the page'],
  ])('%s has no sign-up link and no benefit lines', (path, title) => {
    openAt(path);
    expect(q('.ccb-title')?.textContent).toBe(title);
    expect(q('.ccb-cta')).toBeNull();
    expect(q('.ccb-benefit')).toBeNull();
    expect(box()!.querySelectorAll('a')).toHaveLength(0);
  });

  it('a link id with odd characters never lands in the sign-up address as code', () => {
    openAt('/s/ab%22%3E%3Cx');
    expect((q('.ccb-cta a') as HTMLAnchorElement).getAttribute('href')).toBe('/register?src=share&sh=ab223E3Cx');
  });

  it('shows in Arabic, right to left, when the phone speaks Arabic; the saved choice of the app wins', () => {
    openAt('/s/AbCdEfGh', 'ar-EG');
    expect(box()!.getAttribute('dir')).toBe('rtl');
    expect(box()!.getAttribute('lang')).toBe('ar');
    expect(q('.ccb-title')?.textContent).toBe('جارٍ فتح الحالة المشاركة');
    expect(q('.ccb-cta a')?.textContent).toBe('اصنع حالات مثل هذه، مجانًا');
    expect(q('.ccb-benefit')?.textContent).toContain('عرض تقديمي');
    expect(step()).toBe('جارٍ الاتصال…');
    api()!.fail();
    delete (window as unknown as { __ccLoader?: Loader }).__ccLoader;
    localStorage.setItem('cc.lang', 'en');
    openAt('/s/AbCdEfGh', 'ar-EG');
    expect(box()!.getAttribute('dir')).toBe('ltr');
    expect(q('.ccb-title')?.textContent).toBe('Opening the shared case');
  });

  it('keeps the slow-network, retry and tip words in Arabic too', () => {
    openAt('/p/AbCdEfGhIjKlMnOp', 'ar');
    expect(q('.ccb-slow')?.textContent).toBe('الشبكة بطيئة: ما زلنا نعمل. أبقِ هذه الصفحة مفتوحة.');
    expect(q('.ccb-retry button')?.textContent).toBe('حاول مرة أخرى');
    expect(q('.ccb-retry p')?.textContent).toContain('الواي فاي');
  });
});

describe('the inline loading screen: the progress', () => {
  it('starts at 0 with "Connecting…" and creeps while the app files arrive, but never past 45 before the app takes over', () => {
    openAt('/s/AbCdEfGh');
    expect(pct()).toBe(0);
    expect(step()).toBe('Connecting…');
    vi.advanceTimersByTime(3000);
    expect(pct()).toBeGreaterThan(0);
    expect(step()).toBe('Getting the app ready…');
    vi.advanceTimersByTime(120_000);
    expect(pct()).toBeLessThanOrEqual(45);
    expect(pct()).toBeGreaterThan(30);
  });

  it('counts the files of the app that really arrived when the page names them (Resource Timing)', () => {
    for (let i = 0; i < 10; i += 1) {
      const l = document.createElement('link');
      l.rel = 'modulepreload';
      l.href = `/assets/f${i}.js`;
      document.head.appendChild(l);
    }
    const arrived = new Set<number>();
    vi.spyOn(performance, 'getEntriesByType').mockImplementation(() => [...arrived].map((i) => ({ name: new URL(`/assets/f${i}.js`, window.location.href).href, responseEnd: 5 })) as unknown as PerformanceEntryList);
    openAt('/s/AbCdEfGh');
    vi.advanceTimersByTime(2000);
    const none = pct();
    expect(none).toBeLessThanOrEqual(3);
    for (let i = 0; i < 5; i += 1) arrived.add(i);
    vi.advanceTimersByTime(3000);
    expect(pct()).toBeGreaterThanOrEqual(21);
    expect(pct()).toBeLessThanOrEqual(23);
    for (let i = 5; i < 10; i += 1) arrived.add(i);
    vi.advanceTimersByTime(4000);
    expect(pct()).toBe(44);
  });

  it('follows the app once it calls set(): the percentage, the step, and never backwards', () => {
    openAt('/s/AbCdEfGh');
    api()!.set(45, 'app');
    vi.advanceTimersByTime(4000);
    expect(pct()).toBe(45);
    api()!.set(70, 'download');
    expect(step()).toBe('Downloading the case (locked)…');
    vi.advanceTimersByTime(4000);
    expect(pct()).toBe(70);
    api()!.set(50, 'download');
    vi.advanceTimersByTime(4000);
    expect(pct()).toBe(70);
    api()!.set(90, 'unlock');
    vi.advanceTimersByTime(4000);
    expect(pct()).toBe(90);
    expect(step()).toBe('Unlocking on this phone…');
    // the ring follows the percentage
    const arc = q('.ccb-p') as SVGElement;
    expect(Number(arc.style.strokeDashoffset)).toBeCloseTo(2 * Math.PI * 68 * 0.1, 0);
    expect(q('.ccb-ring')?.getAttribute('aria-valuenow')).toBe('90');
  });

  it('calls a number past 99 only done(): set(100) stays at 99', () => {
    openAt('/s/AbCdEfGh');
    api()!.set(100);
    vi.advanceTimersByTime(8000);
    expect(pct()).toBe(99);
  });

  it('the download step speaks of the page for a patient', () => {
    openAt('/p/AbCdEfGhIjKlMnOp');
    api()!.set(50, 'download');
    expect(step()).toBe('Downloading your page (locked)…');
  });

  it('done() shows 100, fades the screen out (opacity only) and removes it after the fade', () => {
    openAt('/s/AbCdEfGh');
    api()!.set(95, 'unlock');
    api()!.done();
    expect(pct()).toBe(100);
    expect(box()!.classList.contains('ccb-out')).toBe(true);
    expect(box()).not.toBeNull();
    vi.advanceTimersByTime(300);
    expect(box()).toBeNull();
    // later calls and timers do nothing
    expect(() => {
      api()!.set(10);
      api()!.done();
      api()!.fail();
      vi.advanceTimersByTime(60_000);
    }).not.toThrow();
  });

  it('fail() takes the screen away at once so the page can show its own message', () => {
    openAt('/p/AbCdEfGhIjKlMnOp');
    api()!.set(45, 'app');
    api()!.fail();
    expect(box()).toBeNull();
  });
});

describe('the inline loading screen: slow networks', () => {
  it('says nothing for the first 6 seconds, then "Slow network: still working. Keep this page open."', () => {
    openAt('/s/AbCdEfGh');
    vi.advanceTimersByTime(5800);
    expect((q('.ccb-slow') as HTMLElement).hidden).toBe(true);
    vi.advanceTimersByTime(400);
    expect((q('.ccb-slow') as HTMLElement).hidden).toBe(false);
    expect(q('.ccb-slow')?.textContent).toBe('Slow network: still working. Keep this page open.');
  });

  it('after 20 seconds with no progress offers Try again (a reload) and the Wi-Fi tip; progress hides it again', () => {
    openAt('/s/AbCdEfGh');
    api()!.set(60, 'download');
    expect((q('.ccb-retry') as HTMLElement).hidden).toBe(true);
    vi.advanceTimersByTime(19_000);
    expect((q('.ccb-retry') as HTMLElement).hidden).toBe(true);
    vi.advanceTimersByTime(2000);
    const retry = q('.ccb-retry') as HTMLElement;
    expect(retry.hidden).toBe(false);
    expect(retry.querySelector('button')?.textContent).toBe('Try again');
    expect(retry.querySelector('p')?.textContent).toBe('Tip: switch between Wi-Fi and mobile data');
    api()!.set(75, 'download');
    vi.advanceTimersByTime(500);
    expect(retry.hidden).toBe(true);
  });

  it('a creep (the app keeps the ring alive while a wait has no known end) is not progress: Try again still comes after 20 seconds', () => {
    openAt('/s/AbCdEfGh');
    api()!.set(45, 'download');
    for (let s = 0; s < 40; s += 1) {
      api()!.set(45 + s * 0.9, 'download', true);
      vi.advanceTimersByTime(1000);
    }
    expect(pct()).toBeGreaterThan(70); // the ring moved all the time
    expect((q('.ccb-retry') as HTMLElement).hidden).toBe(false);
    api()!.set(90, 'unlock'); // something real arrived
    vi.advanceTimersByTime(300);
    expect((q('.ccb-retry') as HTMLElement).hidden).toBe(true);
  });

  it('keeps asking for nothing while real progress keeps coming', () => {
    openAt('/s/AbCdEfGh');
    for (let p = 45; p < 85; p += 2) {
      api()!.set(p, 'download');
      vi.advanceTimersByTime(1500);
    }
    expect((q('.ccb-retry') as HTMLElement).hidden).toBe(true);
  });
});

describe('the inline loading screen: touch targets and motion', () => {
  it('the button and the sign-up link are at least 44 px tall, and the animations are written for "less motion" too (softer, slower, never removed)', () => {
    expect(html).toMatch(/\.ccb-retry button\{[^}]*height:44px/);
    expect(html).toMatch(/\.ccb-cta a\{[^}]*min-height:44px/);
    const media = html.match(/@media \(prefers-reduced-motion:reduce\)\{([\s\S]*?)\n {6}\}/);
    expect(media).not.toBeNull();
    expect(media![1]).toContain('animation-duration:5.1s');
    expect(media![1]).toContain('animation-duration:4.2s');
    expect(media![1]).not.toMatch(/animation:\s*none|animation-name:\s*none/);
  });
});

describe('the inline loading screen: the update screen ("Updating to the latest version…") the app asks for on any page', () => {
  type Start = (kind: string) => boolean;
  const start = () => (window as unknown as { __ccLoaderStart?: Start }).__ccLoaderStart;
  const arm = (path: string, lang?: string) => {
    window.history.pushState({}, '', path);
    if (lang) Object.defineProperty(window.navigator, 'language', { value: lang, configurable: true });
    new Function(LOADER)();
  };
  afterEach(() => {
    delete (window as unknown as { __ccLoaderStart?: Start }).__ccLoaderStart;
  });

  it.each(['/', '/cases', '/cases/abc', '/settings/sync', '/admin/users'])('is available on %s but draws nothing until the app asks', (path) => {
    arm(path);
    expect(typeof start()).toBe('function');
    expect(box()).toBeNull();
    expect(api()).toBeUndefined();
  });

  it('draws the ring and logo with the step "Updating to the latest version…" and no sign-up link', () => {
    arm('/cases/abc');
    expect(start()!('u')).toBe(true);
    expect(box()!.getAttribute('data-kind')).toBe('u');
    expect(q('.ccb-title')?.textContent).toBe('Updating CaseCapture');
    expect(step()).toBe('Updating to the latest version…');
    expect(q('img.ccb-logo')?.getAttribute('src')).toBe('/favicon.svg');
    expect(q('.ccb-ring')?.getAttribute('role')).toBe('progressbar');
    expect(q('.ccb-cta')).toBeNull();
    expect(box()!.querySelectorAll('a')).toHaveLength(0);
    expect(document.body.firstElementChild).toBe(box());
  });

  it('the app owns the ring from the first moment: the step never turns into "Connecting…" or "Getting the app ready…"', () => {
    arm('/cases/abc');
    start()!('u');
    vi.advanceTimersByTime(5000);
    expect(step()).toBe('Updating to the latest version…');
    expect(pct()).toBeGreaterThan(0);
    api()!.set(60, 'update', true);
    vi.advanceTimersByTime(2000);
    expect(pct()).toBeGreaterThanOrEqual(55);
    expect(step()).toBe('Updating to the latest version…');
  });

  it('asking twice makes one screen; only the update kind can be asked for; "fail" takes it away and it can be drawn again later', () => {
    arm('/cases/abc');
    expect(start()!('s')).toBe(false);
    expect(box()).toBeNull();
    expect(start()!('u')).toBe(true);
    expect(start()!('u')).toBe(false);
    expect(document.querySelectorAll('#cc-boot')).toHaveLength(1);
    api()!.fail();
    expect(box()).toBeNull();
    expect(start()!('u')).toBe(true);
    expect(box()).not.toBeNull();
  });

  it('is in Arabic, right to left, when the phone speaks Arabic', () => {
    arm('/cases/abc', 'ar-EG');
    start()!('u');
    expect(box()!.getAttribute('dir')).toBe('rtl');
    expect(q('.ccb-title')?.textContent).toBe('جارٍ تحديث CaseCapture');
    expect(step()).toBe('جارٍ التحديث إلى أحدث إصدار…');
  });

  it('after 6 seconds it says to keep the page open, and after 20 seconds without news it offers "Try again"', () => {
    arm('/cases/abc');
    start()!('u');
    expect((q('.ccb-slow') as HTMLElement).hidden).toBe(true);
    vi.advanceTimersByTime(6500);
    expect((q('.ccb-slow') as HTMLElement).hidden).toBe(false);
    vi.advanceTimersByTime(15_000);
    expect((q('.ccb-retry') as HTMLElement).hidden).toBe(false);
  });

  it('on a link page the normal loading screen still shows by itself, and the update screen cannot be drawn over it', () => {
    arm('/s/AbCdEfGh');
    expect(box()!.getAttribute('data-kind')).toBe('s');
    expect(start()!('u')).toBe(false);
    expect(box()!.getAttribute('data-kind')).toBe('s');
  });
});

describe('the inline loading screen: a page that comes back from an update reload', () => {
  /** The page's own build (the cc-build tag) and the note the update left on this device (app/appUpdate.ts, TARGET_KEY). */
  function pageIs(build: string, note: Record<string, unknown> | null) {
    document.querySelector('meta[name="cc-build"]')?.remove();
    const meta = document.createElement('meta');
    meta.name = 'cc-build';
    meta.content = build;
    document.head.append(meta);
    if (note) localStorage.setItem('cc.updateTarget', JSON.stringify({ target: 'b2', from: 'b1', at: Date.now(), attempts: 1, hard: false, next: 0, verify: true, ...note }));
  }
  afterEach(() => document.querySelector('meta[name="cc-build"]')?.remove());

  it('still the build the update started from: the "Updating…" ring is back at once, while the app checks it', () => {
    pageIs('b1', {});
    openAt('/cases');
    expect(box()?.getAttribute('data-kind')).toBe('u');
    expect(step()).toBe('Updating to the latest version…');
  });

  it.each([
    ['the new build came', 'b2', {}],
    ['a newer build still came', 'b3', {}],
    ['nothing is to be checked', 'b1', { verify: false }],
  ])('no ring when %s', (_why, build, note) => {
    pageIs(build, note);
    openAt('/cases');
    expect(box()).toBeNull();
  });

  it('no ring without a note, with a damaged note, on a portfolio page or inside a frame', () => {
    pageIs('b1', null);
    openAt('/cases');
    expect(box()).toBeNull();
    localStorage.setItem('cc.updateTarget', '{oops');
    openAt('/cases');
    expect(box()).toBeNull();
    pageIs('b1', {});
    openAt('/dr/maya');
    expect(box()).toBeNull();
    const top = Object.getOwnPropertyDescriptor(window, 'top');
    Object.defineProperty(window, 'top', { configurable: true, get: () => ({}) });
    try {
      openAt('/cases');
      expect(box()).toBeNull();
    } finally {
      if (top) Object.defineProperty(window, 'top', top);
    }
  });

  it('"Could not update now. We will try again." in English and Arabic, without the percentage', () => {
    pageIs('b1', {});
    openAt('/cases');
    api()!.set(0, 'later');
    expect(step()).toBe('Could not update now. We will try again.');
    expect(box()!.hasAttribute('data-later')).toBe(true);
    api()!.fail();
    localStorage.setItem('cc.lang', 'ar');
    pageIs('b1', {});
    openAt('/cases');
    api()!.set(0, 'later');
    expect(step()).toBe('تعذّر التحديث الآن. سنحاول مرة أخرى.');
    expect(box()!.getAttribute('dir')).toBe('rtl');
  });
});
