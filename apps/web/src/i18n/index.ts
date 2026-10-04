import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './en';
import ar from './ar';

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
});
applyDir(i18n.language as Lang);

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
}

export default i18n;
