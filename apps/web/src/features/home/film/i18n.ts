/**
 * Puts the words of the home page film into the app's translations as `home.film.*` when the film's file loads (not from the main entry), so the first load of
 * every other page does not carry them. The words themselves are in `words.ts` (plain data; the translation test reads them there).
 */
import i18n from '@/i18n';
import { FILM_WORDS } from './words';

let added = false;
/** Put the film's words into the app's translations (once). Safe to call from several places. */
export function registerFilmWords(): void {
  if (added) return;
  added = true;
  i18n.addResourceBundle('en', 'translation', { home: { film: FILM_WORDS.en } }, true, true);
  i18n.addResourceBundle('ar', 'translation', { home: { film: FILM_WORDS.ar } }, true, true);
}
