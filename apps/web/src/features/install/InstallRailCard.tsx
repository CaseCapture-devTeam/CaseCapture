import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, MonitorSmartphone } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { InstallStepsDialog } from './InstallStepsDialog';
import { useInstall } from './store';

/**
 * The "Install the app" invitation in the side menu. Expanded: a small card that says why (opens faster, works
 * offline). Compact rail: one icon button with a dot. It disappears once the app is installed.
 */
export function InstallRailCard({ compact, slim = false }: { compact: boolean; slim?: boolean }) {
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
      {slim && !compact ? (
        // PROTOTYPE (menu look b/c): one quiet line like the others, the gold dot says it is new
        <button
          type="button"
          onClick={() => void start()}
          data-testid="install-slim"
          className="flex h-11 w-full items-center gap-3 rounded-xl px-3 text-start text-[14px] font-medium text-rail-text transition-[background-color,color] duration-150 hover:bg-rail-active/70 hover:text-white"
        >
          <span className="relative">
            <Download className="size-5" aria-hidden />
            <span className="absolute -end-1 -top-1 size-2 rounded-full bg-reward" aria-hidden />
          </span>
          <span className="min-w-0 truncate">{t('install.title')}</span>
        </button>
      ) : compact ? (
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

      <InstallStepsDialog open={steps} onOpenChange={setSteps} />
    </>
  );
}
