import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ShieldAlert } from 'lucide-react';
import { Button } from '@/ui/primitives';
import type { SorterProblem } from '@/features/photos/sorter/useSorterProblem';

/**
 * ONE calm line above "Not sorted yet" when the photo sorter could not work in this browser (it hides picture details, or its engine could not start), with a one-tap "Sort these photos"
 * that tries again for everything still waiting. Choosing a category by hand (the chips under each photo) always stays available.
 */
export function SorterNotice({ problem, onSort }: { problem: SorterProblem; onSort: () => Promise<{ sorted: number; remaining: number }> }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<{ sorted: number; remaining: number } | null>(null);
  const run = async () => {
    setBusy(true);
    try {
      setOutcome(await onSort());
    } catch {
      setOutcome({ sorted: 0, remaining: 1 });
    } finally {
      setBusy(false);
    }
  };
  return (
    <section data-sorter-notice={problem} role="region" aria-label={t('sorter.notice.title')} className="rounded-[var(--radius)] border border-line border-s-4 border-s-warn bg-surface p-3 sm:p-4">
      <div className="flex flex-wrap items-center gap-3">
        <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-xl bg-warn-soft text-warn">
          <ShieldAlert className="size-5" />
        </span>
        <p className="min-w-0 flex-1 basis-60 text-[13.5px] text-ink-2">{t(problem === 'canvas_protected' ? 'sorter.notice.canvas' : 'sorter.notice.engine')}</p>
        <Button variant="secondary" loading={busy} onClick={() => void run()} className="min-h-11">
          {t('sorter.notice.action')}
        </Button>
      </div>
      <p role="status" className="mt-2 text-[12.5px] text-ink-3 empty:hidden">
        {busy ? t('sorter.notice.working') : outcome ? (outcome.sorted > 0 ? t('sorter.notice.done', { count: outcome.sorted }) : t('sorter.notice.none')) : ''}
      </p>
    </section>
  );
}
