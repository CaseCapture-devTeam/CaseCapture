import { useTranslation } from 'react-i18next';
import { Share, SquarePlus, WifiOff, Zap } from 'lucide-react';
import { Button } from '@/ui/primitives';
import { Dialog } from '@/ui/overlays';
import { useInstall } from './store';

/** The short "how to install the app" steps (the iPhone Share-menu steps, or the browser-menu steps). Opened by the side menu's install card and by the notification card. */
export function InstallStepsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation();
  const how = useInstall((s) => s.how);
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('install.title')}
      description={t('install.why')}
      size="sm"
      footer={
        <Button variant="primary" onClick={() => onOpenChange(false)}>
          {t('common.done')}
        </Button>
      }
    >
      <ul className="mb-4 flex flex-col gap-2 text-[13.5px] text-ink-2">
        <li className="flex items-center gap-2.5">
          <Zap className="size-4 shrink-0 text-accent-text" aria-hidden />
          {t('install.benefitFast')}
        </li>
        <li className="flex items-center gap-2.5">
          <WifiOff className="size-4 shrink-0 text-accent-text" aria-hidden />
          {t('install.benefitOffline')}
        </li>
      </ul>
      <ol className="flex flex-col gap-2.5 rounded-xl bg-surface-2 p-3.5 text-[14px] text-ink">
        {how === 'ios' ? (
          <>
            <li className="flex items-center gap-2.5">
              <Share className="size-4 shrink-0 text-ink-3" aria-hidden />
              {t('install.iosStep1')}
            </li>
            <li className="flex items-center gap-2.5">
              <SquarePlus className="size-4 shrink-0 text-ink-3" aria-hidden />
              {t('install.iosStep2')}
            </li>
          </>
        ) : (
          <>
            <li>{t('install.manualStep1')}</li>
            <li>{t('install.manualStep2')}</li>
          </>
        )}
      </ol>
    </Dialog>
  );
}
