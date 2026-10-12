/**
 * The picture beside the headline of the home page: a made-up sample case drawn with the app's own pieces (the read-only tooth chart,
 * the Diagnose / Plan / Track switch, a plan list with its states and a progress bar). It is a picture, not a working screen:
 * the whole card is one image for a screen reader (the words in `home.sample.alt`) and nothing inside it can be reached with the keyboard.
 */
import { useTranslation } from 'react-i18next';
import { Check, Circle, CircleDot } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { MouthChart } from '@/features/specialties/widgets/teeth/MouthChart';

/** What is on each tooth of the sample case (ids of the built-in option tree). */
const FINDINGS: Record<string, readonly string[]> = { '16': ['caries'], '26': ['rct'], '36': ['missing'], '46': ['restoration'] };
const PLAN: Record<string, readonly string[]> = { '16': ['restoration'], '26': ['crown'], '36': ['implant'] };
const BADGES: Record<string, 'done' | 'now'> = { '16': 'done', '26': 'now' };

const NONE: readonly string[] = [];
const statusOf = (fdi: string) => FINDINGS[fdi] ?? NONE;
const planOf = (fdi: string) => PLAN[fdi] ?? NONE;
const badgeOf = (fdi: string) => BADGES[fdi];

interface Step {
  name: string;
  tooth: string;
  state: 'done' | 'now' | 'next';
}

export function HeroSample({ className }: { className?: string }) {
  const { t } = useTranslation();
  const list = <T,>(key: string) => t(key, { returnObjects: true }) as T[];
  const cycle = list<string>('home.sample.cycle');
  const steps = list<Step>('home.sample.steps');
  const doneCount = steps.filter((s) => s.state === 'done').length;
  const stateWord = { done: t('home.sample.done'), now: t('home.sample.now'), next: t('home.sample.next') };

  return (
    <div role="img" aria-label={t('home.sample.alt')} className={cx('rounded-[var(--radius)] bg-accent-soft p-3 sm:p-5', className)} data-testid="home-sample">
      <div aria-hidden className="overflow-hidden rounded-xl border border-line bg-surface shadow-md">
        {/* The connected cycle: the case is at "Track". */}
        <div className="flex gap-1 border-b border-line bg-surface-2 p-1.5">
          {cycle.map((name, i) => (
            <span
              key={name}
              className={cx(
                'flex-1 rounded-lg px-2 py-1.5 text-center text-[12.5px] font-semibold',
                i === cycle.length - 1 ? 'bg-surface text-accent-text shadow-sm' : 'text-ink-3',
              )}
            >
              {name}
            </span>
          ))}
        </div>

        <div className="px-3 pb-2 pt-3 sm:px-5">
          <MouthChart
            readOnly
            dentition="permanent"
            system="FDI"
            statusOf={statusOf}
            planOf={planOf}
            badgeOf={badgeOf}
            summaryLabel={t('home.sample.chart')}
            className="mx-auto w-full max-w-[420px]"
          />
        </div>

        <div className="border-t border-line px-3 py-3 sm:px-5">
          <p className="mb-2 text-[12.5px] font-semibold text-ink-3">{t('home.sample.plan')}</p>
          <ul className="flex flex-col gap-1.5">
            {steps.map((s) => (
              <li
                key={s.name}
                className={cx(
                  'flex items-center gap-2.5 rounded-lg border px-2.5 py-2',
                  s.state === 'now' ? 'border-accent bg-accent-soft' : 'border-line bg-surface',
                )}
              >
                <span className={cx('grid size-6 shrink-0 place-items-center rounded-full', s.state === 'done' ? 'bg-ok-soft text-ok' : s.state === 'now' ? 'bg-accent text-on-accent' : 'bg-surface-3 text-ink-3')}>
                  {s.state === 'done' ? <Check className="size-3.5" strokeWidth={3} /> : s.state === 'now' ? <CircleDot className="size-3.5" /> : <Circle className="size-3.5" />}
                </span>
                <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-ink">{s.name}</span>
                <span className="text-[12.5px] text-ink-3">{s.tooth}</span>
                <span className={cx('shrink-0 text-[12px] font-semibold', s.state === 'done' ? 'text-ok' : s.state === 'now' ? 'text-accent-text' : 'text-ink-3')}>{stateWord[s.state]}</span>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex items-center gap-3">
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-3">
              <div className="h-full rounded-full bg-ok-fill" style={{ width: `${Math.round((doneCount / steps.length) * 100)}%` }} />
            </div>
            <span className="shrink-0 text-[12.5px] font-semibold text-ink-2">{t('home.sample.progress')}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
