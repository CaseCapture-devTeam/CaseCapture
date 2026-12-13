import { useTranslation } from 'react-i18next';
import { RefreshCw } from 'lucide-react';
import { useSettings } from '@/app/stores';
import { Button, Segmented } from '@/ui/primitives';
import { isSyncMode, type DriveSyncMode } from './fastCheck';
import { SyncResultLine, useDriveSyncNow } from './SyncNow';

/**
 * Settings > Data, inside the Google Drive card (only when connected): how closely this device follows the dentist's other
 * device, and the "Sync now" button. The choice is saved with the dentist's other settings.
 */
export function DriveDevices() {
  const { t } = useTranslation();
  const stored = useSettings((s) => s.driveSyncMode);
  const mode: DriveSyncMode = isSyncMode(stored) ? stored : 'standard';
  const sync = useDriveSyncNow();
  return (
    <div className="flex flex-col gap-2.5 border-t border-line pt-3" data-drive-devices>
      <div role="group" aria-labelledby="drive-mode-title" className="flex flex-col gap-2">
        <div id="drive-mode-title" className="text-[14px] font-semibold text-ink">
          {t('drive.sync.modeTitle')}
        </div>
        <Segmented
          size="lg"
          value={mode}
          onChange={(v) => useSettings.getState().patch({ driveSyncMode: v })}
          options={[
            { value: 'standard', label: t('drive.sync.modeStandard') },
            { value: 'faster', label: t('drive.sync.modeFaster') },
          ]}
          className="self-start"
        />
        <p className="text-[12.5px] leading-snug text-ink-3">{t('drive.sync.modeHint')}</p>
        <p className="text-[12.5px] leading-snug text-ink-3" data-drive-mode-hint={mode}>
          {t(mode === 'faster' ? 'drive.sync.fasterHint' : 'drive.sync.standardHint')}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <Button
          variant="secondary"
          icon={<RefreshCw className="size-4" aria-hidden />}
          loading={sync.running}
          disabled={!sync.online || sync.running}
          onClick={() => void sync.run()}
          data-drive-sync-now
        >
          {sync.failed ? t('drive.sync.retry') : t('drive.sync.now')}
        </Button>
        <SyncResultLine result={sync.result} className="min-w-0 flex-1" />
      </div>
    </div>
  );
}
