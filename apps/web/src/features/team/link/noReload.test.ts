import { afterEach, describe, expect, it } from 'vitest';
import { PLACE_KEY, cannotSelfReload, isLinkPage, rememberPlace, takeRememberedPlace } from '@/app/appUpdate';

/**
 * A link page keeps its key only after the `#` of its address, so nothing inside the page may reload it by itself or rebuild its address without that part: the updater never reloads a link page
 * (and, when it does remember where a page was, it remembers the `#` too); the blank-page guard keeps the `#` (public/boot-guard.js, tested in app/bootGuard.frame.test.ts).
 */

const KEY = 'A'.repeat(43);
const ADDRESSES = [`/e/LINKIDLINKIDLINK?c=CASEIDCASEIDCASE#${KEY}`, `/s/AbCdEfGhIjKlMnOp#${KEY}`, `/dr/dr-sara/crowding#${KEY}`, `/p/AbCdEfGhIjKlMnOp#${KEY}`];

afterEach(() => {
  window.history.replaceState(null, '', '/');
  sessionStorage.clear();
});

describe('a link page is never reloaded by the app, and what is remembered about it keeps the key', () => {
  for (const address of ADDRESSES) {
    it(address.replace(KEY, '<key>'), () => {
      window.history.replaceState(null, '', address);
      expect(isLinkPage(window.location.pathname)).toBe(true);
      expect(cannotSelfReload()).toBe(true);
      rememberPlace();
      expect(JSON.parse(sessionStorage.getItem(PLACE_KEY)!).path).toBe(address);
      expect(takeRememberedPlace()?.path).toBe(address);
    });
  }

  it('an ordinary page of the app can be reloaded (as it always could)', () => {
    window.history.replaceState(null, '', '/cases');
    expect(isLinkPage(window.location.pathname)).toBe(false);
    expect(cannotSelfReload()).toBe(false);
  });
});
