import { afterEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { LINK_LANG_KEY, appLang, applyLinkLang, langFromSearch, rememberLinkLang, restoreAppLang, savedLinkLang, wantedLinkLang } from './linkLang';

/** Which language a link page opens in: the address, then the visitor's last choice in this browser, then English; and never the dentist's own app language. */

afterEach(async () => {
  localStorage.clear();
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
});

describe('the language of a link page', () => {
  it('is English when nothing says otherwise, whatever the app or the browser speak', () => {
    expect(wantedLinkLang('')).toBe('en');
    localStorage.setItem('cc.lang', 'ar');
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('ar-EG');
    expect(wantedLinkLang('')).toBe('en');
    expect(appLang()).toBe('ar'); // (that is the app's own language, not the link page's)
  });

  it('follows the visitor\'s last choice in this browser, under its own key', () => {
    expect(savedLinkLang()).toBeNull();
    rememberLinkLang('ar');
    expect(localStorage.getItem(LINK_LANG_KEY)).toBe('ar');
    expect(localStorage.getItem('cc.lang')).toBeNull();
    expect(wantedLinkLang('')).toBe('ar');
    rememberLinkLang('en');
    expect(wantedLinkLang('')).toBe('en');
  });

  it('lets the address win (?lang=), and ignores anything else in it', () => {
    rememberLinkLang('ar');
    expect(wantedLinkLang('?lang=en')).toBe('en');
    expect(wantedLinkLang('?c=1&lang=ar')).toBe('ar');
    expect(langFromSearch('?lang=fr')).toBeNull();
    expect(langFromSearch('?lang=')).toBeNull();
    expect(langFromSearch('')).toBeNull();
    expect(wantedLinkLang('?lang=fr')).toBe('ar'); // not a language we have: the remembered choice
  });

  it('survives a browser that blocks its storage', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(savedLinkLang()).toBeNull();
    expect(() => rememberLinkLang('ar')).not.toThrow();
    expect(wantedLinkLang('')).toBe('en');
    expect(wantedLinkLang('?lang=ar')).toBe('ar');
  });

  it('puts the app\'s words and the direction in the language, and puts them back', async () => {
    localStorage.setItem('cc.lang', 'en');
    await applyLinkLang('ar');
    expect(i18n.language).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');
    expect(document.documentElement.lang).toBe('ar');
    restoreAppLang();
    await vi.waitFor(() => expect(i18n.language).toBe('en'));
    expect(document.documentElement.dir).toBe('ltr');
  });
});
