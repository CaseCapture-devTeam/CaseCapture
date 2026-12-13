import { useTranslation } from 'react-i18next';
import { useSettings } from '@/app/stores';
import { Switch } from '@/ui/primitives';

/**
 * Settings > "Sound for notifications": whether the app plays a short chime when a phone notification arrives while CaseCapture is OPEN and in front. It is a synced
 * preference (`notifySound`, on by default), so a second device starts with the same choice. It cannot change the phone's own notification sound, which is what plays
 * when the app is closed; the hint says so.
 */
export function NotifySoundRow() {
  const { t } = useTranslation();
  const on = useSettings((s) => s.notifySound);
  return (
    <div className="flex flex-col gap-1.5" data-testid="settings-notify-sound">
      <Switch id="profile-notify-sound" checked={on} onChange={(v) => useSettings.getState().patch({ notifySound: v })} label={t('push.sound.label')} />
      <p className="text-[12.5px] leading-snug text-ink-3">{t('push.sound.hint')}</p>
    </div>
  );
}
