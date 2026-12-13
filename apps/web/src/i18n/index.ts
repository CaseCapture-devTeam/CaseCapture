import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './en';
import ar from './ar';
import { postAccount } from '@/app/crossTab';
import { loadConsoleText } from './consoleText';

export type Lang = 'en' | 'ar';

function initialLang(): Lang {
  try {
    const saved = localStorage.getItem('cc.lang');
    if (saved === 'ar' || saved === 'en') return saved;
  } catch {
    /* storage blocked */
  }
  return navigator.language?.toLowerCase().startsWith('ar') ? 'ar' : 'en';
}

export function applyDir(lang: Lang) {
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
}

void i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, ar: { translation: ar } },
  lng: initialLang(),
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
  returnNull: false,
  // The console's words are not in the first download (consoleText.ts). If a screen asks for one before they are here, they are fetched at once, and
  // because a bundle was added the screens that showed the bare key draw again with the words.
  parseMissingKeyHandler: (key, defaultValue) => {
    if (key.startsWith('console.')) void loadConsoleText(i18n).catch(() => undefined);
    return defaultValue ?? key; // what the translator shows for a missing key anyway
  },
  react: { bindI18nStore: 'added' },
});
applyDir(i18n.language as Lang);

/** Brings in the Owner Console's words (a no-op once they are here). The console's gate waits for it before drawing anything. */
export const ensureConsoleText = (): Promise<void> => loadConsoleText(i18n);
/** True once the console's words are in the translator (the console's own title is one of them; the few shared ones are always there). */
export const consoleTextLoaded = (): boolean => i18n.exists('console.title');

/** When (ms) the dentist last chose a language on this device. Missing = never chose (the language came from the browser). */
export const LANG_AT_KEY = 'cc.langAt';
export function langChosenAt(): number | null {
  try {
    const n = Number(localStorage.getItem(LANG_AT_KEY));
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

/** `fromAccount`: the language came from the dentist's account on the server, not from a choice made here (no change time is stamped). */
export function setLang(lang: Lang, opts: { fromAccount?: boolean } = {}) {
  try {
    localStorage.setItem('cc.lang', lang);
    if (!opts.fromAccount) localStorage.setItem(LANG_AT_KEY, String(Date.now()));
  } catch {
    /* ignore */
  }
  void i18n.changeLanguage(lang);
  applyDir(lang);
  // The other tabs of this dentist follow (they read the saved language themselves).
  postAccount('lang');
}

/**
 * Another tab changed the language: read it again from the shared place and switch, WITHOUT stamping a change time (this tab did not choose it,
 * so nothing is sent to the account from here). Resolves once the switch is done.
 */
export async function followStoredLang(): Promise<void> {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem('cc.lang');
  } catch {
    /* storage blocked */
  }
  if ((saved !== 'ar' && saved !== 'en') || saved === i18n.language) return;
  await i18n.changeLanguage(saved);
  applyDir(saved);
}

export default i18n;
