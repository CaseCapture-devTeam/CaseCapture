/**
 * Adult teeth | Baby teeth: two full-size charts of one mouth (new design). The tab is a VIEW only and is never stored: the chart's data keeps every
 * recorded tooth of both sets (its dentition becomes 'mixed' by itself once both are recorded, see model.ts), and the problems of both tabs feed the
 * same list, plan and steps. A children's case opens on the baby teeth, every other case on the adult teeth; a chart that holds only baby teeth
 * opens on them too.
 */
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cx } from '@/ui/primitives';
import { isPrimary, type Dentition } from './numbering';

export type DentitionTab = 'adult' | 'baby';

/** The tab a chart opens on. */
export function firstTab(specialty: string | undefined, recorded: readonly string[]): DentitionTab {
  if (specialty === 'pedo') return 'baby';
  return recorded.length > 0 && recorded.every(isPrimary) ? 'baby' : 'adult';
}

/** How many recorded teeth each tab holds. */
export function tabCounts(recorded: readonly string[]): Record<DentitionTab, number> {
  const baby = recorded.filter(isPrimary).length;
  return { adult: recorded.length - baby, baby };
}

/** The one tab that holds all these teeth, or null (none, or both kinds). */
export function tabOfTeeth(teeth: readonly string[]): DentitionTab | null {
  if (!teeth.length) return null;
  if (teeth.every(isPrimary)) return 'baby';
  return teeth.some(isPrimary) ? null : 'adult';
}

export const drawnOf =(tab: DentitionTab): Dentition => (tab === 'baby' ? 'primary' : 'permanent');

export function useDentitionTabs(specialty: string | undefined, recorded: readonly string[]) {
  const [tab, setTab] = useState<DentitionTab>(() => firstTab(specialty, recorded));
  const counts = useMemo(() => tabCounts(recorded), [recorded]);
  /** Something asks for these teeth (a problem's "Choose", a summary row): show the tab that holds them, so they are never hidden. */
  const follow = useCallback((teeth: readonly string[]) => {
    const t = tabOfTeeth(teeth);
    if (t) setTab(t);
  }, []);
  return { tab, setTab, drawn: drawnOf(tab), counts, follow };
}

export function DentitionTabs({ tab, counts, onChange }: { tab: DentitionTab; counts: Record<DentitionTab, number>; onChange: (t: DentitionTab) => void }) {
  const { t } = useTranslation();
  // A small chip in the corner of the chart, where the arch leaves room: it takes no row of its own. Each side has a full-height touch area.
  return (
    <div role="group" aria-label={t('widgets.teeth.tabs.group')} className="relative z-[1] flex" data-dentition-tabs>
      <div className="inline-flex rounded-full border border-line bg-surface p-0.5">
        {(['adult', 'baby'] as const).map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={tab === k}
            data-dentition={k}
            onClick={() => onChange(k)}
            className={cx(
              'relative inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[12px] font-semibold leading-5 outline-none transition-colors after:absolute after:inset-x-0 after:-inset-y-3 focus-visible:ring-[3px] focus-visible:ring-accent/50',
              tab === k ? 'bg-accent text-on-accent' : 'text-ink-3 hover:text-ink',
            )}
          >
            {t(`widgets.teeth.tabs.${k}`)}
            {counts[k] > 0 && <span className={cx('tnum text-[11px]', tab === k ? 'opacity-85' : 'text-ink-3')}>{counts[k]}</span>}
          </button>
        ))}
      </div>
    </div>
  );
}
