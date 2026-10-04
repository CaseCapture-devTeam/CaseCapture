import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_GLOBAL_FEATURES, type LicenceClaims } from '@casecapture/shared';
import i18n from '@/i18n';
import { useAppConfig } from '@/features/appconfig/store';
import { useSession } from '@/features/auth/session';
import { driveDeleteOption } from './deleteOption';
import { DRIVE_IDLE, useDrive, type DriveStatus } from './store';

function setup(status: DriveStatus, available = true) {
  useSession.setState({ licence: { features: { formats: ['pptx'], watermark: false, branding: true, driveBackup: available, templates: true } } as unknown as LicenceClaims, online: true });
  useAppConfig.setState({ config: { driveClientId: 'client-1', globalFeatures: { ...DEFAULT_GLOBAL_FEATURES, driveBackup: true } } as never });
  useDrive.setState({ ...DRIVE_IDLE, ready: true, status });
}
afterEach(async () => {
  useDrive.setState({ ...DRIVE_IDLE });
  await i18n.changeLanguage('en');
});

describe('the Drive choice on "delete forever"', () => {
  it('is offered only while Drive is connected (and available to this dentist), in plain words: singular for one patient, plural with the count for several; English and Arabic', async () => {
    for (const status of ['idle', 'backing_up', 'paused_offline', 'error'] as const) {
      setup(status);
      expect(driveDeleteOption()?.label).toBe("Also move this patient's folder in Google Drive to the bin (Google keeps it for 30 days)");
    }
    setup('idle');
    expect(driveDeleteOption(12)?.label).toBe("Also move these 12 patients' folders in Google Drive to the bin (Google keeps them for 30 days)");
    expect(driveDeleteOption(2)?.label).toContain('2 patients');
    await i18n.changeLanguage('ar');
    expect(driveDeleteOption(1)?.label).toContain('هذا المريض');
    expect(driveDeleteOption(2)?.label).toContain('مجلدَي');
    expect(driveDeleteOption(7)?.label).toContain('7');
    expect(driveDeleteOption(12)?.label).toContain('12');
    expect(driveDeleteOption(100)?.label).toContain('100');
  });

  it('is not offered when Drive is disconnected, needs reconnecting, or is not available at all', () => {
    for (const status of ['disconnected', 'error_auth', 'off'] as const) {
      setup(status);
      expect(driveDeleteOption()).toBeUndefined();
    }
    setup('idle', false);
    expect(driveDeleteOption()).toBeUndefined();
  });
});
