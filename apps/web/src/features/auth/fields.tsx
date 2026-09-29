import { forwardRef, useId, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { CircleAlert, Eye, EyeOff } from 'lucide-react';
import { cx, inputCls } from '@/ui/primitives';

interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> {
  label: ReactNode;
  /** Already-translated error text for this field. */
  error?: string;
  /** Helper text or any extra markup (e.g. password rules) shown under the field. */
  hint?: ReactNode;
  /** Something docked inside the end edge of the input (e.g. the show-password button). */
  endAdornment?: ReactNode;
}

/** A labelled input with a visible label, an inline error and a hint — wired for screen readers (aria-invalid / aria-describedby). */
export const TextField = forwardRef<HTMLInputElement, TextFieldProps>(function TextField({ label, error, hint, endAdornment, className, ...rest }, ref) {
  const id = useId();
  const errId = `${id}-err`;
  const hintId = `${id}-hint`;
  const describedBy = [error ? errId : null, hint ? hintId : null].filter(Boolean).join(' ') || undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[13px] font-semibold text-ink-2">
        {label}
      </label>
      <div className="relative">
        <input
          ref={ref}
          id={id}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={cx(inputCls, 'h-12', error && 'border-danger hover:border-danger focus:border-danger focus:ring-danger/20', endAdornment && 'pe-12', className)}
          {...rest}
        />
        {endAdornment && <div className="absolute inset-y-0 end-0.5 flex items-center">{endAdornment}</div>}
      </div>
      {error && (
        <p id={errId} className="flex items-start gap-1.5 text-[12.5px] font-medium leading-snug text-danger">
          <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
          {error}
        </p>
      )}
      {hint && (
        <div id={hintId} className="text-[12.5px] leading-snug text-ink-3">
          {hint}
        </div>
      )}
    </div>
  );
});

/** Password input with a show/hide toggle (44px target). `autoComplete` must be current-password or new-password. */
export const PasswordField = forwardRef<HTMLInputElement, Omit<TextFieldProps, 'type' | 'endAdornment'>>(function PasswordField(props, ref) {
  const { t } = useTranslation();
  const [shown, setShown] = useState(false);
  return (
    <TextField
      ref={ref}
      {...props}
      type={shown ? 'text' : 'password'}
      endAdornment={
        <button
          type="button"
          onClick={() => setShown((s) => !s)}
          aria-label={shown ? t('auth.hidePassword') : t('auth.showPassword')}
          aria-pressed={shown}
          className="grid size-11 place-items-center rounded-[10px] text-ink-3 transition-colors duration-150 hover:text-ink"
        >
          {shown ? <EyeOff className="size-5" aria-hidden /> : <Eye className="size-5" aria-hidden />}
        </button>
      }
    />
  );
});

/** After a failed submit, move the keyboard focus to the first field with an error. */
export function focusFirstInvalid(form: HTMLFormElement | null) {
  requestAnimationFrame(() => form?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
}

/**
 * Always-present live region: a message put in here is announced by screen readers the moment it appears.
 * `tone="danger"` is for failed submits; `tone="info"` for gentle notices.
 */
export function FormAlert({ message, tone = 'danger' }: { message?: string | null; tone?: 'danger' | 'info' }) {
  return (
    <div role={tone === 'danger' ? 'alert' : 'status'} aria-live={tone === 'danger' ? 'assertive' : 'polite'} aria-atomic="true">
      {message && (
        <p
          className={cx(
            'flex items-start gap-2 rounded-xl px-3.5 py-3 text-[13.5px] font-medium leading-snug',
            tone === 'danger' ? 'bg-danger-soft text-danger' : 'bg-accent-soft text-accent-text',
          )}
        >
          <CircleAlert className="mt-px size-4 shrink-0" aria-hidden />
          {message}
        </p>
      )}
    </div>
  );
}
