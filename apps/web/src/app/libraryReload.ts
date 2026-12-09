import { useSettings, useSpecialties } from './stores';
import { useLearning } from '@/features/learning/engine';
import { useToothOptions } from '@/features/specialties/widgets/teeth/mine.store';

/**
 * The library on the device's database changed behind the screens' backs (a restore from Google Drive, the library file from the account, a
 * change made in another tab): load it into the stores again, so every open screen shows it. Reading never counts as a change by the dentist,
 * so nothing is sent anywhere because of it.
 *
 * `settings: false` for a change that cannot have touched the settings (the account's library file and the other tabs' library changes carry templates
 * and learned words only).
 */
export function reloadLibraryStores(opts: { settings?: boolean } = {}): void {
  if (opts.settings !== false) void useSettings.getState().load();
  void useSpecialties.getState().load();
  void useLearning.getState().load();
  void useToothOptions.getState().load();
}
