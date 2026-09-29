import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HardDrive, Trash2 } from 'lucide-react';
import { Button, cx } from '@/ui/primitives';
import { Dialog, toast } from '@/ui/overlays';
import { useSession } from './session';

/** "Log out" with the one question that matters on a shared computer: keep this device's cases, or erase them. */
export function LogoutDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation();
  const logout = useSession((s) => s.logout);
  const [step, setStep] = useState<'choose' | 'confirmErase'>('choose');
  const [busy, setBusy] = useState<'keep' | 'erase' | null>(null);

  useEffect(() => {
    if (open) setStep('choose');
  }, [open]);

  const run = async (erase: boolean) => {
    setBusy(erase ? 'erase' : 'keep');
    try {
      await logout({ erase });
      // The session flips to signedOut and the route guard moves to the login screen.
    } catch (err) {
      console.error(err);
      toast(t('account.loggedOutFailed'), { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      title={step === 'choose' ? t('account.logoutTitle') : t('account.eraseConfirmTitle')}
      description={step === 'choose' ? t('account.logoutBody') : t('account.eraseConfirm')}
      size="sm"
      footer={
        step === 'confirmErase' ? (
          <>
            <Button disabled={!!busy} onClick={() => setStep('choose')}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" icon={<Trash2 className="size-4" />} loading={busy === 'erase'} onClick={() => void run(true)}>
              {busy === 'erase' ? t('account.erasing') : t('account.erase')}
            </Button>
          </>
        ) : undefined
      }
    >
      {step === 'choose' && (
        <div className="flex flex-col gap-3 pt-2">
          <ChoiceButton
            icon={<HardDrive className="size-5" aria-hidden />}
            title={t('account.keep')}
            hint={t('account.keepHint')}
            loading={busy === 'keep'}
            disabled={!!busy}
            onClick={() => void run(false)}
            recommended
          />
          <ChoiceButton
            icon={<Trash2 className="size-5" aria-hidden />}
            title={t('account.erase')}
            hint={t('account.eraseHint')}
            disabled={!!busy}
            onClick={() => setStep('confirmErase')}
            danger
          />
        </div>
      )}
    </Dialog>
  );
}

function ChoiceButton({
  icon,
  title,
  hint,
  onClick,
  disabled,
  loading,
  danger,
  recommended,
}: {
  icon: React.ReactNode;
  title: string;
  hint: string;
  onClick: () => void;
  disabled?: boolean;
  loading?: boolean;
  danger?: boolean;
  recommended?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cx(
        'flex min-h-[44px] w-full items-start gap-3.5 rounded-xl border p-4 text-start transition-[border-color,background-color] duration-150 disabled:opacity-50',
        danger ? 'border-line hover:border-danger/60 hover:bg-danger-soft' : 'border-accent/50 bg-accent-soft/60 hover:border-accent',
      )}
      autoFocus={recommended}
    >
      <span className={cx('grid size-9 shrink-0 place-items-center rounded-lg', danger ? 'bg-danger-soft text-danger' : 'bg-accent-soft text-accent-text')}>
        {loading ? <span className="size-4 animate-spin rounded-full border-2 border-line border-t-accent" /> : icon}
      </span>
      <span className="min-w-0">
        <span className={cx('block text-[14.5px] font-semibold', danger ? 'text-danger' : 'text-ink')}>{title}</span>
        <span className="mt-0.5 block text-[13px] leading-snug text-ink-3">{hint}</span>
      </span>
    </button>
  );
}
