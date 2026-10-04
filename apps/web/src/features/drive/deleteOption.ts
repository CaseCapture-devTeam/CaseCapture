import i18n from '@/i18n';
import { useDrive, isConnectedStatus } from './store';
import { driveAvailableNow } from './available';

/**
 * The extra choice on "delete forever" while Google Drive is connected: also move the patient's folder in Drive to the bin (Google
 * keeps it for 30 days). OFF by default, because the folder holds the dentist's exported files and anything they added by hand.
 * Undefined when Drive is not connected (no question is asked).
 */
export function driveDeleteOption(): { label: string } | undefined {
  if (!driveAvailableNow() || !isConnectedStatus(useDrive.getState().status)) return undefined;
  return { label: i18n.t('drive.deleteFolderOption') };
}
