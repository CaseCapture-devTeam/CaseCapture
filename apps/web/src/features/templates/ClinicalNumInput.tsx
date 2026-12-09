import { FieldBlock } from '@/ui/formField';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Input, cx } from '@/ui/primitives';
import { parseNumber, round } from '@/features/specialties/widgets/schema';

/**
 * A number the dentist types. It is taken when the dentist leaves the field (or presses Enter), never key by key, so a half-typed "8" on
 * its way to "84" is never saved as a norm. What is taken is rounded to the digits the field shows. Something that is not a number (empty,
 * "abc") is not taken: the field says so while it is being typed, and goes back to the value that is stored when it is left.
 * Arabic digits and a decimal comma work. The text follows the value when the value is changed from outside (a "Reset to standard").
 */
export function ClinicalNumInput({
  label,
  value,
  onCommit,
  hint,
  error,
  ariaLabel,
  unit,
  decimals,
}: {
  label: ReactNode;
  value: number;
  onCommit: (n: number) => void;
  /** A line under the field ("Standard: 82"). */
  hint?: ReactNode;
  /** The problem sentence, when the checker found one. */
  error?: string;
  ariaLabel?: string;
  unit?: string;
  /** Digits after the point the value is rounded to when it is taken. */
  decimals?: number;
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
    // only said while typing; nothing is taken until the field is left
    setBad(parseNumber(raw) === undefined && (!raw.trim() || !/^[-+−]?\d*[.,٫]?\d*$/.test(raw.trim())));
  };

  const take = () => {
    const n = parseNumber(text);
    if (n === undefined) {
      setText(String(value));
      setBad(false);
      return;
    }
    const r = decimals === undefined ? n : round(n, decimals);
    setText(String(r));
    setBad(false);
    if (r !== value) onCommit(r);
  };

  const wrong = bad || !!error;
  return (
    <FieldBlock label={label} htmlFor={id} hint={hint} hintId={`${id}-hint`} message={wrong ? (error ?? t('specialtyTemplates.clinical.issue.badNumber')) : undefined}>
      <div dir="ltr" className="relative">
        <Input
          id={id}
          inputMode="decimal"
          value={text}
          aria-label={ariaLabel}
          aria-invalid={wrong || undefined}
          aria-describedby={hint ? `${id}-hint` : undefined}
          onChange={(e) => change(e.target.value)}
          onBlur={take}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              take();
            }
          }}
          className={cx('h-11 tnum', unit && 'pe-12', wrong && '!border-danger')}
        />
        {unit && <span className="pointer-events-none absolute inset-y-0 end-3 grid place-items-center text-[12.5px] text-ink-3">{unit}</span>}
      </div>
    </FieldBlock>
  );
}
