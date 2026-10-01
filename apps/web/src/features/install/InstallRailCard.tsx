import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, MonitorSmartphone, Share, SquarePlus, WifiOff, Zap } from 'lucide-react';
import { Button, cx } from '@/ui/primitives';
import { Dialog, toast } from '@/ui/overlays';
import { useInstall } from './store';

/**
 * The "Install the app" invitation in the side menu. Expanded: a small card that says why (opens faster, works
 * offline). Compact rail: one icon button with a dot. It disappears once the app is installed.
 */
export function InstallRailCard({ compact }: { compact: boolean }) {
  const { t } = useTranslation();
  const installed = useInstall((s) => s.installed);
  const how = useInstall((s) => s.how);
  const install = useInstall((s) => s.install);
  const [steps, setSteps] = useState(false);

  if (installed) return null;

  const start = async () => {
    if (how !== 'prompt') return setSteps(true);
    if (await install()) toast(t('install.done'), { tone: 'ok' });
  };

  return (
    <>
      {compact ? (
        <button
          type="button"
          onClick={() => void start()}
          title={t('install.title')}
          aria-label={t('install.title')}
          className="relative mx-auto grid size-11 place-items-center rounded-xl bg-white/10 text-white transition-[background-color] duration-150 hover:bg-white/20"
        >
          <Download className="size-5" aria-hidden />
          <span className="absolute end-2 top-2 size-2 rounded-full bg-reward" aria-hidden />
        </button>
      ) : (
        <div className="mb-1 rounded-2xl border border-white/15 bg-white/[0.07] p-3">
          <div className="flex items-start gap-2.5">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-reward text-on-reward">
              <MonitorSmartphone className="size-5" aria-hidden />
            </span>
            <div className="min-w-0">
              <p className="text-[13.5px] font-bold leading-tight text-white">{t('install.title')}</p>
              <p className="mt-0.5 text-[12px] leading-snug text-rail-text">{t('install.hint')}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void start()}
            className={cx(
              'mt-2.5 flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-white text-[13.5px] font-bold text-rail',
              'transition-[background-color,transform] duration-150 hover:bg-white/90 active:scale-[0.98]',
            )}
          >
            <Download className="size-4" aria-hidden />
            {t('install.cta')}
          </button>
        </div>
      )}

      <Dialog
        open={steps}
        onOpenChange={setSteps}
        title={t('install.title')}
        description={t('install.why')}
        size="sm"
        footer={
          <Button variant="primary" onClick={() => setSteps(false)}>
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
    </>
  );
}
