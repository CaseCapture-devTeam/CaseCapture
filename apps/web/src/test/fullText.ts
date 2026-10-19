import en from '@/i18n/en';
import ar from '@/i18n/ar';
import { consoleAr, consoleEn } from '@/i18n/console';

/**
 * The whole translation trees, with the Owner Console's words in them. In the app those words load when the console opens (i18n/consoleText.ts), so `en` and
 * `ar` alone carry only the few shared ones; tests that read the trees directly (not through the translator) use these.
 */
export const enFull = { ...en, console: consoleEn };
export const arFull = { ...ar, console: consoleAr };
