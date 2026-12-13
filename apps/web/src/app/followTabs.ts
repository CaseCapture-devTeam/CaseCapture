import { settingsSaved, useSettings, useTheme } from './stores';
import { startCrossTab } from './crossTab';
import { reloadLibraryStores } from './libraryReload';
import { followStoredLang } from '@/i18n';
import { refreshAccountPrefs } from '@/features/prefs/accountPref';
import { reloadMirrorMeta, withoutEcho } from '@/features/prefs/sync';

/**
 * The other tabs of this dentist on this computer: what one of them says changed is read again here, from the shared place (the on-device
 * database or local storage), and is NEVER counted as a change by the dentist, so it is not sent to the account a second time and not
 * announced to the tabs again.
 *  - settings: our own waiting writes finish first (so they are not overwritten by an older copy), the settings are loaded again, the screens
 *    that show an account preference read it again, and the notes about what was agreed with the account are read again (a stale copy of them
 *    would later be saved over the other tab's);
 *  - theme / lang: read again and applied without a change time;
 *  - library: templates and learned words are loaded into the stores again.
 * Returns the stop function.
 */
export function followOtherTabs(userId: string): () => void {
  return startCrossTab(userId, {
    settings: async () => {
      await settingsSaved();
      await withoutEcho(() => useSettings.getState().load());
      refreshAccountPrefs();
      await reloadMirrorMeta();
    },
    theme: () => useTheme.getState().readStored(),
    lang: () => withoutEcho(() => followStoredLang()),
    library: () => reloadLibraryStores({ settings: false }),
  });
}
