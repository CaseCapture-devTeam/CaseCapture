import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { Check } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { chipKey } from '@/lib/chipAlias';

/**
 * "A finding, not a problem": the chips of a problem-list column that name a normal state (a straight profile, Class I). One 44 px toggle per chip; a marked chip is listed as a finding,
 * not as a problem, in the dentist's Diagnose list, the Plan page, the patient page and the files. Shown only when the column has chips.
 */
export function NeutralPicker({ presets, neutral, onChange, label, hint, path }: { presets: readonly string[]; neutral: readonly string[]; onChange: (next: string[]) => void; label: string; hint: string; path: string }) {
  const { t } = useTranslation();
  const hintId = useId();
  if (presets.length === 0) return null;
  const on = (chip: string) => neutral.some((n) => chipKey(n) === chipKey(chip));
  const toggle = (chip: string) => onChange(on(chip) ? neutral.filter((n) => chipKey(n) !== chipKey(chip)) : [...neutral, chip]);
  return (
    <fieldset data-path={`${path}.neutral`} aria-describedby={hintId} className="min-w-0 border-0 p-0">
      <legend className="text-[13px] font-semibold text-ink-2">{label}</legend>
      <p id={hintId} className="mb-2 text-[12.5px] text-ink-3">
        {hint}
      </p>
      <ul className="flex flex-wrap gap-1.5">
        {presets.map((chip) => {
          const pressed = on(chip);
          return (
            <li key={chip}>
              <button
                type="button"
                data-neutral-chip
                aria-pressed={pressed}
                aria-label={t(pressed ? 'console.content.problem.neutralOn' : 'console.content.problem.neutralOff', { chip })}
                onClick={() => toggle(chip)}
                className={cx(
                  'inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-full border px-3 text-start text-[13px] font-medium outline-none transition-colors duration-150 focus-visible:ring-[3px] focus-visible:ring-accent/50 motion-reduce:transition-none',
                  pressed ? 'border-accent bg-accent-soft text-accent-text' : 'border-line bg-surface text-ink-2 hover:bg-surface-2',
                )}
              >
                {pressed && <Check className="size-3.5 shrink-0" aria-hidden />}
                <span className="min-w-0 break-words">{chip}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}
