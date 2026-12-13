import { CircleAlert } from 'lucide-react';
import { cx, inputCls } from '@/ui/primitives';

/**
 * A money box: the person types "250", "249.50" or Arabic digits; the parent keeps the text and turns it into minor units when it saves.
 * The unit sits at the end of the box ("EGP", "USD"). Digits always read left to right, also in Arabic.
 */
export function AmountInput({
  id,
  label,
  value,
  onChange,
  unit,
  error,
  hint,
  disabled,
  className,
  autoFocus,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (text: string) => void;
  unit: string;
  error?: string;
  hint?: string;
  disabled?: boolean;
  className?: string;
  autoFocus?: boolean;
}) {
  const errId = `${id}-err`;
  return (
    <div className={cx('flex flex-col gap-1.5', className)}>
      <label htmlFor={id} className="text-[13px] font-semibold text-ink-2">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          type="text"
          inputMode="decimal"
          dir="ltr"
          autoComplete="off"
          autoFocus={autoFocus}
          disabled={disabled}
          value={value}
          aria-invalid={!!error || undefined}
          aria-describedby={error ? errId : undefined}
          onChange={(e) => onChange(e.target.value)}
          className={cx(inputCls, 'h-11 pe-14 tnum rtl:text-right', error && '!border-danger')}
        />
        <span aria-hidden className="pointer-events-none absolute inset-y-0 end-3 flex items-center text-[13px] font-semibold text-ink-3">
          {unit}
        </span>
      </div>
      {error ? (
        <p id={errId} role="alert" className="flex items-start gap-1.5 text-[12.5px] font-medium text-danger">
          <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
          {error}
        </p>
      ) : (
        hint && <p className="text-[12.5px] text-ink-3">{hint}</p>
      )}
    </div>
  );
}
