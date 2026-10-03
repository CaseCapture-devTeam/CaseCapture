import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Input, cx } from '@/ui/primitives';
import { parseNumber } from '@/features/specialties/widgets/schema';

/**
 * A number the dentist types. What is typed stays as typed (a "-" or "3." on its way to being a number is not corrected); every
 * time it reads as a number, that number is handed on. Arabic digits and a decimal comma work. The text follows the value when the
 * value is changed from outside (a "Reset to standard").
 */
export function ClinicalNumInput({
  label,
  value,
  onCommit,
  hint,
  error,
  ariaLabel,
  unit,
}: {
  label: string;
  value: number;
  onCommit: (n: number) => void;
  /** A line under the field ("Standard: 82"). */
  hint?: string;
  /** The problem sentence, when the checker found one. */
  error?: string;
  ariaLabel?: string;
  unit?: string;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [text, setText] = useState(String(value));
  const [bad, setBad] = useState(false);

  useEffect(() => {
    // follow a change that did not come from this field
    if (parseNumber(text) !== value) {
      setText(String(value));
      setBad(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const change = (raw: string) => {
    setText(raw);
    const n = parseNumber(raw);
    if (n === undefined) {
      setBad(!/^[-+−]?\d*[.,٫]?\d*$/.test(raw.trim()) || !raw.trim());
      return;
    }
    setBad(false);
    onCommit(n);
  };

  const wrong = bad || !!error;
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-[12.5px] font-semibold text-ink-2">
        {label}
      </label>
      <div dir="ltr" className="relative">
        <Input
          id={id}
          inputMode="decimal"
          value={text}
          aria-label={ariaLabel}
          aria-invalid={wrong || undefined}
          aria-describedby={hint ? `${id}-hint` : undefined}
          onChange={(e) => change(e.target.value)}
          onBlur={() => {
            if (parseNumber(text) !== undefined) setText(String(parseNumber(text)));
          }}
          className={cx('h-11 tnum', unit && 'pe-12', wrong && '!border-danger')}
        />
        {unit && <span className="pointer-events-none absolute inset-y-0 end-3 grid place-items-center text-[12.5px] text-ink-3">{unit}</span>}
      </div>
      {hint && (
        <p id={`${id}-hint`} className="text-[12px] text-ink-3 tnum">
          {hint}
        </p>
      )}
      {wrong && (
        <p role="alert" className="text-[12.5px] font-medium text-danger">
          {error ?? t('specialtyTemplates.clinical.issue.badNumber')}
        </p>
      )}
    </div>
  );
}
