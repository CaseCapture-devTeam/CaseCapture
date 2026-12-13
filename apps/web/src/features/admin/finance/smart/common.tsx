import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Info } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { InfoToggle } from '@/ui/fold';

/**
 * A number with its name, its one plain line, and an "i" that opens how it is made (the formula, in words). `tone` colours only the small hint under the figure: the words always say
 * the same thing, so colour is never the only signal.
 */
export function InfoTile({
  id,
  label,
  value,
  unit,
  hint,
  tone,
  plain,
  formula,
  openByDefault,
}: {
  id: string;
  label: string;
  value: ReactNode;
  unit?: ReactNode;
  hint?: ReactNode;
  tone?: 'ok' | 'warn';
  plain: ReactNode;
  formula: ReactNode;
  openByDefault?: boolean;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(openByDefault === true);
  const panel = `${useId()}-info`;
  return (
    <li data-econ={id} className="flex min-w-0 flex-col rounded-[var(--radius)] border border-line bg-surface p-4 sm:p-5">
      <div className="flex items-start justify-between gap-2">
        <span className="text-[13px] font-semibold leading-snug text-ink-3">{label}</span>
        <InfoToggle open={open} controls={panel} label={t('console.finance.smart.infoLabel', { label })} onClick={() => setOpen((v) => !v)} icon={<Info className="size-4" aria-hidden />} className="-me-2.5 -mt-2.5 shrink-0" />
      </div>
      <p className="mt-1 text-[28px] font-bold leading-none tracking-[-0.02em] text-ink tnum">{value}</p>
      {unit && <p className="mt-1 text-[12.5px] text-ink-3">{unit}</p>}
      {hint && <p className={cx('mt-2.5 text-[12.5px] font-medium', tone === 'warn' ? 'text-warn' : tone === 'ok' ? 'text-ok' : 'text-ink-3')}>{hint}</p>}
      <div id={panel} hidden={!open} className="mt-2.5 flex flex-col gap-1.5 rounded-lg bg-accent-soft px-3 py-2 text-[13px] leading-snug text-ink">
        <p className="m-0">
          <strong className="text-accent-text">{t('console.finance.smart.inPlainWords')} </strong>
          {plain}
        </p>
        <p className="m-0 text-ink-2" dir="auto">
          <strong>{t('console.finance.smart.howMade')} </strong>
          {formula}
        </p>
      </div>
    </li>
  );
}

/** The "not enough months yet" line that stands where a number cannot honestly be shown. */
export function NotEnough({ children }: { children: ReactNode }) {
  return <p className="m-0 rounded-xl bg-surface-2 px-3.5 py-3 text-[13.5px] leading-relaxed text-ink-2">{children}</p>;
}
