import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CircleAlert } from 'lucide-react';
import { cx, inputCls } from '@/ui/primitives';
import { egpToPiasters, piastersToEgp } from '../format';

/**
 * An amount in pounds (EGP) that the server stores as integer piasters. The person types "250" or "249.50" (Arabic
 * digits work too); the parent only ever sees piasters (or null while the box is empty or not a valid amount).
 */
export function MoneyInput({
  label,
  value,
  onChange,
  error,
  hint,
  disabled,
  id: idProp,
  className,
}: {
  label: string;
  /** Piasters, or null for "nothing entered yet". */
  value: number | null;
  onChange: (piasters: number | null) => void;
  error?: string;
  hint?: string;
  disabled?: boolean;
  id?: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const auto = useId();
  const id = idProp ?? auto;
  const [text, setText] = useState(value === null ? '' : piastersToEgp(value));

  // Follow the parent when it changes the value from outside (e.g. a "reset" or opening a different plan).
  useEffect(() => {
    if (egpToPiasters(text) !== value) setText(value === null ? '' : piastersToEgp(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const parsed = egpToPiasters(text);
  const invalid = text.trim() !== '' && parsed === null;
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
          disabled={disabled}
          value={text}
          aria-invalid={invalid || !!error || undefined}
          onChange={(e) => {
            setText(e.target.value);
            onChange(egpToPiasters(e.target.value));
          }}
          onBlur={() => {
            if (parsed !== null) setText(piastersToEgp(parsed));
          }}
          className={cx(inputCls, 'h-11 pe-14 tnum rtl:text-right', (invalid || error) && '!border-danger')}
        />
        <span className="pointer-events-none absolute inset-y-0 end-3 flex items-center text-[13px] font-semibold text-ink-3">EGP</span>
      </div>
      {(invalid || error) && (
        <p className="flex items-start gap-1.5 text-[12.5px] font-medium text-danger">
          <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
          {error ?? t('console.money.invalid')}
        </p>
      )}
      {!invalid && !error && hint && <p className="text-[12.5px] text-ink-3">{hint}</p>}
    </div>
  );
}
