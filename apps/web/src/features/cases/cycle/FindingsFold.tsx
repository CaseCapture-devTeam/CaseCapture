import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, Circle } from 'lucide-react';
import { cx } from '@/ui/primitives';
import type { CoverageRow } from './coverage';

/**
 * "Findings · 3": the points of the diagnosis that are NOT problems (a straight profile, a normal reading, a tooth item the dentist marked as a finding), folded away and quiet. They
 * wait for no treatment and are counted in none of the plan's numbers. With `onMakeProblem` each one has a one-tap "Make it a problem" (the dentist changing his mind from
 * here); without it (the team page) the list is for reading. Closed by default; the words are printed in the language in use (`say`).
 */
export function FindingsFold({ rows, say, onMakeProblem }: { rows: readonly CoverageRow[]; say?: (text: string) => string; onMakeProblem?: (row: CoverageRow) => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  if (rows.length === 0) return null;
  return (
    <section data-findings data-open={open ? 'true' : 'false'} className="border-t border-line pt-1">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        data-findings-toggle
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg text-start outline-none focus-visible:ring-[3px] focus-visible:ring-accent/50"
      >
        <span className="min-w-0 text-[13.5px] font-semibold text-ink-2">{t('cycle.findings.title', { count: rows.length })}</span>
        <ChevronDown aria-hidden className={cx('size-5 shrink-0 text-ink-3 transition-transform duration-150 motion-reduce:transition-none', open && 'rotate-180')} />
      </button>
      {open && (
        <div id={bodyId} className="flex flex-col gap-1">
          <p className="text-[12.5px] text-ink-3">{t('cycle.findings.hint')}</p>
          <ul data-findings-list className="flex flex-col">
            {rows.map((row) => {
              const words = say ? say(row.text) : row.text;
              return (
                <li key={row.id} data-finding-row={row.id} className="flex items-center gap-1">
                  <Circle aria-hidden className="size-3.5 shrink-0 text-ink-3" />
                  <span className="min-w-0 flex-1 break-words py-2 ps-1 text-[14px] text-ink-2">
                    <bdi>{words}</bdi>
                  </span>
                  {onMakeProblem && (
                    <button
                      type="button"
                      data-make-problem
                      aria-label={t('cycle.findings.makeProblemFor', { text: words })}
                      onClick={() => onMakeProblem(row)}
                      className="inline-flex min-h-11 shrink-0 items-center rounded-lg px-3 text-[13px] font-semibold text-accent-text outline-none transition-colors duration-150 hover:bg-accent-soft focus-visible:ring-[3px] focus-visible:ring-accent/50 motion-reduce:transition-none"
                    >
                      {t('cycle.findings.makeProblem')}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
