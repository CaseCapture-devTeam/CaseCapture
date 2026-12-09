import { useTranslation } from 'react-i18next';
import { Switch } from '@/ui/primitives';
import { usePush, type PushState } from './store';

const HINT: Record<PushState, string> = {
  unsupported: 'push.settings.unsupported',
  'needs-install': 'push.settings.needsInstall',
  blocked: 'push.settings.blocked',
  on: 'push.settings.on',
  off: 'push.settings.off',
  working: 'push.settings.working',
};

/**
 * Settings > "Notifications on this phone": the switch for THIS device (a phone and a laptop of the same dentist are switched separately; it is not a synced
 * preference). The line under it says what is true: it cannot work here, the app must be on the Home Screen first, the browser blocks it, or what it does.
 * Shown to every dentist (notifications are on by default for everybody; this is where a phone is switched off).
 */
export function PushSettingsRow() {
  const { t } = useTranslation();
  const state = usePush((s) => s.state);
  const turnOn = usePush((s) => s.turnOn);
  const turnOff = usePush((s) => s.turnOff);
  const canChange = state === 'on' || state === 'off';
  return (
    <div className="flex flex-col gap-1.5" data-testid="settings-push" data-state={state}>
      <Switch id="profile-push" checked={state === 'on'} disabled={!canChange} onChange={(v) => void (v ? turnOn() : turnOff())} label={t('push.settings.label')} />
      <p className="text-[12.5px] leading-snug text-ink-3" data-testid="settings-push-hint">
        {t(HINT[state])}
      </p>
      <p className="text-[12.5px] leading-snug text-ink-3">{t('push.privacy')}</p>
    </div>
  );
}
