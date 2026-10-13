import { db } from '@/storage/db';
import { describeBrowser, runsInstalled, storageFacts } from '@/features/drive/diag/deviceInfo';
import { swNow } from '@/features/drive/diag/swWatch';
import { usePhotoHealth } from '@/features/photos/health/store';
import type { DeviceFacts } from './syncDetails';

/** What kind of device this is, for the "Sync details" screen and its copy: safe words only (see `diag/deviceInfo.ts`). Never throws; what cannot be read is null. */
export async function readDeviceFacts(): Promise<DeviceFacts> {
  const count = (table: { count(): Promise<number> }): Promise<number | null> => table.count().catch(() => null);
  const [storage, cases, photos, sw] = await Promise.all([storageFacts(), count(db.cases), count(db.photos), swNow()]);
  const health = usePhotoHealth.getState();
  return {
    browser: describeBrowser(typeof navigator === 'undefined' ? '' : navigator.userAgent),
    installed: runsInstalled(),
    storage,
    cases,
    photos,
    pictures: { state: health.state, lastCheckAt: health.lastCheckAt, healed: health.healed },
    sw,
  };
}
