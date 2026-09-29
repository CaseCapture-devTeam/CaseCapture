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

export function setLang(lang: Lang) {
  try {
    localStorage.setItem('cc.lang', lang);
  } catch {
    /* ignore */
  }
  void i18n.changeLanguage(lang);
  applyDir(lang);
}

export default i18n;
