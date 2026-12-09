import { useSession } from '@/features/auth/session';
import { useAppConfig, useGlobalFeatures } from '@/features/appconfig/store';
import { combineFeatures } from '@/features/appconfig/features';
import type { GlobalFeatures, LicenceClaims } from '@casecapture/shared';

/**
 * The Drive backup exists for a dentist only when ALL of these hold: their plan includes it (licence card), the owner's global
 * switch is on, and this server has a Google client id. Otherwise nothing about it is shown anywhere.
 */
export function driveAvailable(i: { licence: Pick<LicenceClaims, 'features'> | null | undefined; global: GlobalFeatures; clientId: string | null | undefined }): boolean {
  return i.licence?.features.driveBackup === true && i.global.driveBackup && !!i.clientId;
}

export function useDriveAvailable(): boolean {
  const licence = useSession((s) => s.licence);
  const global = useGlobalFeatures();
  const clientId = useAppConfig((s) => s.config?.driveClientId);
  return driveAvailable({ licence, global, clientId });
}

/** The same, read outside React (the lifecycle). */
export function driveAvailableNow(): boolean {
  const { licence } = useSession.getState();
  const global = combineFeatures(licence?.globalFeatures, useAppConfig.getState().config?.globalFeatures);
  return driveAvailable({ licence, global, clientId: useAppConfig.getState().config?.driveClientId });
}
