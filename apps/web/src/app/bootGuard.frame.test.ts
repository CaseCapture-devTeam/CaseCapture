import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The blank-page guard (public/boot-guard.js) on a page inside a frame. On a slow phone, inside another company's app, the app can need more than 12 seconds to start; the old guard then
 * dropped the offline worker and the cached files, loaded the page again, and the second time showed "could not start" - a blank or error box. A framed page must never be reloaded or
 * emptied by the guard: it waits longer and, when it really cannot start, says so in plain words with buttons the person presses.
 */

const SOURCE = readFileSync(resolve(__dirname, '../../public/boot-guard.js'), 'utf8');
let getRegistrations: ReturnType<typeof vi.fn>;

function frameIs(framed: boolean) {
  Object.defineProperty(window, 'top', { configurable: true, get: () => (framed ? ({} as Window) : window) });
}
/** Run the guard the way a page does (a plain script, once). */
function runGuard() {
  (0, eval)(SOURCE);
}

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '<div id="root"></div>';
  window.sessionStorage.clear();
  getRegistrations = vi.fn(async () => []);
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { getRegistrations } });
});
afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(window, 'top');
  Reflect.deleteProperty(navigator, 'serviceWorker');
  document.body.innerHTML = '';
});

describe('the blank-page guard', () => {
  it('on a page of its own, an app that has not started after 12 s is dropped from the cache and loaded again (as it always was)', async () => {
    frameIs(false);
    runGuard();
    await vi.advanceTimersByTimeAsync(12_100);
    expect(getRegistrations).toHaveBeenCalled();
    expect(window.sessionStorage.getItem('cc.bootGuard')).toBe('tried');
  });

  it('inside a frame it never drops the worker or the cache and never reloads: not at 12 s, not at 40 s', async () => {
    frameIs(true);
    runGuard();
    await vi.advanceTimersByTimeAsync(12_100);
    expect(getRegistrations).not.toHaveBeenCalled();
    expect(document.getElementById('root')!.childNodes.length).toBe(0); // (still waiting - a slow phone may well get there)
    await vi.advanceTimersByTimeAsync(30_000);
    expect(getRegistrations).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem('cc.bootGuard')).toBeNull();
  });

  it('inside a frame that really cannot start it ends in a worded message with two buttons - never a blank box', async () => {
    frameIs(true);
    runGuard();
    await vi.advanceTimersByTimeAsync(40_100);
    const root = document.getElementById('root')!;
    expect(root.querySelector('[role="alert"]')).not.toBeNull();
    expect(root.textContent).toContain('has not started here yet');
    expect(root.querySelector('#cc-bg-retry')!.textContent).toBe('Try again');
    expect(root.querySelector('a[target="_blank"]')!.textContent).toBe('Open in a tab of its own');
  });

  it('the framed message is in Arabic for an Arabic browser, and takes the loading screen away', async () => {
    frameIs(true);
    Object.defineProperty(navigator, 'language', { configurable: true, value: 'ar-EG' });
    const fail = vi.fn();
    (window as unknown as { __ccLoader?: { fail: () => void } }).__ccLoader = { fail };
    try {
      runGuard();
      await vi.advanceTimersByTimeAsync(40_100);
      const root = document.getElementById('root')!;
      expect(root.querySelector('[dir="rtl"]')).not.toBeNull();
      expect(root.textContent).toContain('لم يبدأ هنا بعد');
      expect(root.querySelector('#cc-bg-retry')!.textContent).toBe('حاول مرة أخرى');
      expect(fail).toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(navigator, 'language');
      delete (window as unknown as { __ccLoader?: unknown }).__ccLoader;
    }
  });

  it('a page that did start is left alone, framed or not', async () => {
    frameIs(true);
    runGuard();
    document.getElementById('root')!.innerHTML = '<p>the app</p>';
    await vi.advanceTimersByTimeAsync(60_000);
    expect(document.getElementById('root')!.innerHTML).toBe('<p>the app</p>');
    expect(getRegistrations).not.toHaveBeenCalled();
  });

  it('a failing heavy-engine file does not drop the offline copy, because heavy engines are fetched on demand and are not needed to start', async () => {
    frameIs(false);
    runGuard();
    document.getElementById('root')!.innerHTML = '<p>the app</p>';
    const script = document.createElement('script');
    script.src = '/assets/heavy/buildCaseHtml-abc123.js';
    document.body.appendChild(script);
    script.dispatchEvent(new Event('error', { bubbles: true }));
    await vi.advanceTimersByTimeAsync(12_100);
    expect(getRegistrations).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem('cc.bootGuard')).not.toBe('tried');
  });
});

describe('the blank-page guard on a link page (the key lives after the #)', () => {
  /** Run the guard with a made-up `location` (the real one cannot be replaced in a test) and say which way it went back to the page. */
  async function reloadFrom(where: { pathname: string; search: string; hash: string }) {
    frameIs(false);
    const location = { ...where, reload: vi.fn(), replace: vi.fn() };
    new Function('location', SOURCE)(location);
    await vi.advanceTimersByTimeAsync(12_100);
    await vi.advanceTimersByTimeAsync(10);
    return location;
  }

  it('reloads the page when its address has a #, so the key is not lost (loading the address without it would drop the key; with it, the browser would only jump to the fragment)', async () => {
    const l = await reloadFrom({ pathname: '/e/ABCDEFGHIJKLMNOP', search: '?c=1234567890123456', hash: '#KEYKEYKEY' });
    expect(l.reload).toHaveBeenCalledTimes(1);
    expect(l.replace).not.toHaveBeenCalled();
  });

  it('a page with no # is loaded again the way it always was', async () => {
    const l = await reloadFrom({ pathname: '/cases', search: '?x=1', hash: '' });
    expect(l.replace).toHaveBeenCalledWith('/cases?x=1');
    expect(l.reload).not.toHaveBeenCalled();
  });
});
