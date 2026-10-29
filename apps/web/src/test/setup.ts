import 'fake-indexeddb/auto';

// jsdom has no matchMedia; the theme store reads it as soon as it is imported.
if (typeof window !== 'undefined' && typeof window.matchMedia !== 'function') {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

// The Owner Console's words are fetched on demand in the app (i18n/consoleText.ts); the tests have them from the start, like the rest of the words.
// (Tests that run without a browser page have no translator to fill.)
if (typeof document !== 'undefined') {
  const [{ default: i18n }, { consoleEn, consoleAr }] = await Promise.all([import('@/i18n'), import('@/i18n/console')]);
  i18n.addResourceBundle('en', 'translation', { console: consoleEn }, true, true);
  i18n.addResourceBundle('ar', 'translation', { console: consoleAr }, true, true);
}

// The language a link page remembers for its visitor (features/linkLang) must not leak from one test into the next.
if (typeof document !== 'undefined') {
  const { afterEach, vi } = await import('vitest');
  afterEach(() => {
    try {
      localStorage.clear();
      sessionStorage.clear();
    } catch {
      /* no storage in this test */
    }
  });
  afterEach(async () => {
    try {
      const { default: i18n, applyDir } = await import('@/i18n');
      await i18n.changeLanguage('en');
      applyDir('en');
    } catch {
      /* i18n not available */
    }
  });
  afterEach(() => {
    vi.useRealTimers();
  });
}
