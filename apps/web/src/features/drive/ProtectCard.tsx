import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CloudUpload, X } from 'lucide-react';
import { Button, Card, IconButton } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { useDrive } from './store';

/** Home: a small, dismissible nudge to connect Google Drive. The parent decides when to show it (see `shouldShowProtect`). */
export function ProtectCard({ onDismiss }: { onDismiss: () => void }) {
  const { t } = useTranslation();
  const connect = useDrive((s) => s.connect);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      await connect();
    } catch {
      toast(t('drive.connectFailed'), { tone: 'error' });
      setBusy(false);
    }
  };
  return (
    <Card as="section" className="p-4 sm:p-5" aria-labelledby="protect-title" data-protect-card>
      <div className="flex items-start gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-text">
          <CloudUpload className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="protect-title" className="text-[16px] font-bold text-ink">
            {t('drive.protect.title')}
          </h2>
          <p className="mt-0.5 max-w-[62ch] text-[13.5px] leading-relaxed text-ink-3">{t('drive.protect.body')}</p>
          <Button variant="primary" className="mt-3" loading={busy} onClick={() => void go()}>
            {t('drive.protect.action')}
          </Button>
        </div>
        <IconButton label={t('drive.protect.hide')} onClick={onDismiss} className="-mt-1 -me-1 shrink-0">
          <X className="size-[18px]" aria-hidden />
        </IconButton>
      </div>
    </Card>
  );
}
