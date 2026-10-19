import type { i18n as I18n } from 'i18next';

/**
 * The words of the Owner Console (about 150 KB packed, in 19 files) are not part of the first download: only a few of them (role names, two-step login, staff
 * invitation, a few errors: ./console/public.ts) are. The rest is fetched the first time the console opens, or the first time any screen asks for one of its
 * keys (index.ts watches for that), and is then added to the running translator.
 */
let loading: Promise<void> | null = null;

export function loadConsoleText(i18n: I18n): Promise<void> {
  loading ??= import('./console')
    .then(({ consoleEn, consoleAr }) => {
      i18n.addResourceBundle('en', 'translation', { console: consoleEn }, true, true);
      i18n.addResourceBundle('ar', 'translation', { console: consoleAr }, true, true);
    })
    .catch((e) => {
      loading = null; // a failed download may be tried again
      throw e;
    });
  return loading;
}
