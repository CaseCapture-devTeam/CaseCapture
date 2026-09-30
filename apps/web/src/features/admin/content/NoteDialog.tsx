import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { CONTENT_LIMITS } from '@casecapture/shared';
import { Button, Field, Textarea, cx } from '@/ui/primitives';
import { Dialog } from '@/ui/overlays';
import { errorText } from '../errors';
import { Callout } from '../ui/States';

/**
 * A confirm dialog with a short change note (up to 300 characters, shown in the History). `onConfirm` should throw when the
 * server refuses; the dialog stays open and says why.
 */
export function NoteDialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  confirmLabel,
  danger,
  noteLabel,
  noteHint,
  canConfirm = true,
  onConfirm,
  size = 'md',
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  noteLabel: string;
  noteHint?: string;
  /** Extra condition from the content (e.g. "there is something to publish"). */
  canConfirm?: boolean;
  onConfirm: (note: string) => Promise<void>;
  size?: 'sm' | 'md' | 'lg';
}) {
  const { t } = useTranslation();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setNote('');
      setBusy(false);
      setError(null);
    }
  }, [open]);

  const max = CONTENT_LIMITS.note;
  const tooLong = note.trim().length > max;

  const submit = async () => {
    if (busy || tooLong || !canConfirm) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm(note.trim());
      onOpenChange(false);
    } catch (e) {
      setError(errorText(t, e));
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      title={title}
      description={description}
      size={size}
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button variant={danger ? 'danger' : 'primary'} loading={busy} disabled={tooLong || !canConfirm} onClick={() => void submit()}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4 pt-2"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {children}
        <Field label={noteLabel} htmlFor="content-note" hint={noteHint} aside={<span className={cx('text-[12px] tnum', tooLong ? 'font-bold text-danger' : 'text-ink-3')}>{note.trim().length}/{max}</span>}>
          <Textarea id="content-note" value={note} onChange={(e) => setNote(e.target.value)} aria-invalid={tooLong || undefined} className={cx('min-h-20', tooLong && '!border-danger')} />
        </Field>
        <div role="alert" aria-live="assertive">
          {error && <Callout tone="danger">{error}</Callout>}
        </div>
      </form>
    </Dialog>
  );
}
