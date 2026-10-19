import { beforeEach, describe, expect, it, vi } from 'vitest';

/** A fresh translator each time, the way the app starts (the test setup fills the shared one with the console's words, which would hide the difference). */
async function freshApp() {
  vi.resetModules();
  const mod = await import('./index');
  await mod.default.changeLanguage('en');
  return mod;
}

describe('the Owner Console words load when the console needs them', () => {
  beforeEach(() => localStorage.clear());

  it('are not in the first download: only the shared few are', async () => {
    const { default: i18n, consoleTextLoaded } = await freshApp();
    expect(consoleTextLoaded()).toBe(false);
    expect(i18n.exists('console.roles.owner')).toBe(true);
    expect(i18n.exists('console.mfa.loginTitle')).toBe(true);
    expect(i18n.exists('console.invite.title')).toBe(true);
    expect(i18n.exists('console.errors.rate_limited')).toBe(true);
    expect(i18n.exists('console.marketing.title')).toBe(false);
    expect(i18n.exists('console.nav.overview')).toBe(false);
  });

  it('ensureConsoleText brings in both languages, once', async () => {
    const { default: i18n, ensureConsoleText, consoleTextLoaded } = await freshApp();
    await ensureConsoleText();
    await ensureConsoleText();
    expect(consoleTextLoaded()).toBe(true);
    expect(i18n.t('console.title')).toBe('Owner Console');
    await i18n.changeLanguage('ar');
    expect(i18n.t('console.title')).toBe('لوحة تحكم المالك');
    // what was there before is the same text, not replaced by something else
    expect(i18n.t('console.roles.owner')).toBe('المالك');
  });

  it('a screen that asks for a console word before it is here gets the key at first and the word as soon as it arrives', async () => {
    const { default: i18n, consoleTextLoaded } = await freshApp();
    expect(i18n.t('console.title')).toBe('console.title');
    await vi.waitFor(() => expect(consoleTextLoaded()).toBe(true));
    expect(i18n.t('console.title')).toBe('Owner Console');
  });

  it('a missing word that is not the console\'s changes nothing and fetches nothing', async () => {
    const { default: i18n, consoleTextLoaded } = await freshApp();
    expect(i18n.t('nothing.here')).toBe('nothing.here');
    expect(i18n.t('nothing.here', { defaultValue: 'fallback' })).toBe('fallback');
    await new Promise((r) => setTimeout(r, 50));
    expect(consoleTextLoaded()).toBe(false);
  });
});
