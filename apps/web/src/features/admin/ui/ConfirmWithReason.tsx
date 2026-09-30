import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Field, Input, Textarea } from '@/ui/primitives';
import { Dialog } from '@/ui/overlays';
import { fieldErrorText, fieldErrorsOf, saveErrorText } from '../errors';
import { Callout } from './States';

export const REASON_MAX = 500;

export interface ConfirmContext {
  /** Per-field problems from the last refused attempt ({path: code}). */
  errors: Record<string, string>;
  busy: boolean;
}

/**
 * The console's "are you sure?" dialog for actions that change an account or money. It can ask for a reason (which the
 * server keeps in the audit log), for the person to type a word or email to confirm, and for extra fields (children).
 * `onConfirm` should throw when the server refuses; the dialog then stays open and shows why.
 */
export function ConfirmWithReason({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  danger,
  reason = 'required',
  reasonLabel,
  reasonHint,
  typeToConfirm,
  typeLabel,
  canSubmit = true,
  reasonMax = REASON_MAX,
  children,
  onConfirm,
  size = 'sm',
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  reason?: 'required' | 'optional' | 'none';
  reasonLabel?: string;
  reasonHint?: string;
  /** The exact text (e.g. the dentist's email) that must be typed before the button works. */
  typeToConfirm?: string;
  typeLabel?: string;
  /** Extra validity from the fields passed as children. */
  canSubmit?: boolean;
  /** Longest reason the server accepts (500 unless the action says otherwise). */
  reasonMax?: number;
  children?: ReactNode | ((ctx: ConfirmContext) => ReactNode);
  onConfirm: (reason: string) => Promise<void>;
  size?: 'sm' | 'md';
}) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (open) {
      setText('');
      setTyped('');
      setError(null);
      setErrors({});
      setTouched(false);
      setBusy(false);
    }
  }, [open]);

  const trimmed = text.trim();
  const reasonMissing = reason === 'required' && trimmed.length === 0;
  const typedOk = !typeToConfirm || typed.trim().toLowerCase() === typeToConfirm.trim().toLowerCase();

  const submit = async () => {
    setTouched(true);
    if (busy || reasonMissing || !typedOk || !canSubmit) return;
    setBusy(true);
    setError(null);
    setErrors({});
    try {
      await onConfirm(trimmed);
      onOpenChange(false);
    } catch (e) {
      setErrors(fieldErrorsOf(e));
      setError(saveErrorText(t, e));
      setBusy(false);
    }
  };

  const ctx: ConfirmContext = { errors, busy };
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
          <Button variant={danger ? 'danger' : 'primary'} loading={busy} disabled={typeToConfirm !== undefined && !typedOk} onClick={() => void submit()}>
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
        {typeof children === 'function' ? children(ctx) : children}
        {reason !== 'none' && (
          <Field
            label={reasonLabel ?? t('console.confirm.reason')}
            htmlFor="confirm-reason"
            hint={reasonHint ?? (reason === 'required' ? t('console.confirm.reasonHint') : undefined)}
            aside={<span className="text-[12px] text-ink-3 tnum">{trimmed.length}/{reasonMax}</span>}
          >
            <Textarea
              id="confirm-reason"
              value={text}
              maxLength={reasonMax}
              onChange={(e) => setText(e.target.value)}
              aria-required={reason === 'required'}
              aria-invalid={(touched && reasonMissing) || !!errors.reason || undefined}
              className={(touched && reasonMissing) || errors.reason ? '!border-danger' : undefined}
              autoFocus
            />
            {((touched && reasonMissing) || errors.reason) && (
              <p role="alert" className="text-[12.5px] font-medium text-danger">
                {errors.reason ? fieldErrorText(t, errors.reason) : t('console.confirm.reasonRequired')}
              </p>
            )}
          </Field>
        )}
        {typeToConfirm !== undefined && (
          <Field label={typeLabel ?? t('console.confirm.typeToConfirm', { value: typeToConfirm })} htmlFor="confirm-type">
            <Input id="confirm-type" dir="ltr" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} placeholder={typeToConfirm} className="rtl:text-right" />
          </Field>
        )}
        <div role="alert" aria-live="assertive">
          {error && <Callout tone="danger">{error}</Callout>}
        </div>
        {/* Enter submits from the single-line fields */}
        <button type="submit" className="sr-only" tabIndex={-1} aria-hidden>
          {confirmLabel}
        </button>
      </form>
    </Dialog>
  );
}
