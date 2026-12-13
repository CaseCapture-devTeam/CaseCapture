import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Check, Circle } from 'lucide-react';
import { cx } from '@/ui/primitives';
import type { StageState, StageView } from '../journey';

/**
 * One dot per stage: done (check), current (arrow), to come (ring), with the stage title underneath. It is a picture of the journey, so it is
 * hidden from screen readers and replaced by a plain list that says the same in words. On a phone it scrolls sideways; the browser mirrors the
 * row in a right-to-left language, and the arrow is turned with it. The state is never colour alone: each one has its own icon.
 */
export function JourneyTimeline({ stages }: { stages: StageView[] }) {
  const { t } = useTranslation();
  const currentRef = useRef<HTMLLIElement>(null);
  const currentId = stages.find((s) => s.state === 'current')?.id;
  // Bring the current stage into view in a long strip, without moving the page up or down.
  useEffect(() => {
    currentRef.current?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
  }, [currentId]);
  if (!stages.length) return null;
  const word = (s: StageState) => t(s === 'done' ? 'journey.stateDone' : s === 'current' ? 'journey.stateCurrent' : s === 'todo' ? 'journey.stateTodo' : 'journey.stateEmpty');
  return (
    <nav aria-label={t('journey.timeline')}>
      <ol className="sr-only">
        {stages.map((s, i) => (
          <li key={s.id}>{t('journey.stageSr', { n: i + 1, title: s.title, state: word(s.state) })}</li>
        ))}
      </ol>
      <ol aria-hidden className="no-scrollbar -mx-1 flex overflow-x-auto px-1 pb-1">
        {stages.map((s, i) => {
          const prev = stages[i - 1];
          return (
            <li key={s.id} ref={s.id === currentId ? currentRef : undefined} className="flex min-w-[88px] flex-1 flex-col items-center gap-1.5">
              <div className="flex w-full items-center">
                <span className={cx('h-0.5 flex-1', i === 0 ? 'bg-transparent' : prev?.state === 'done' ? 'bg-ok-fill' : 'bg-line')} />
                <Dot state={s.state} />
                <span className={cx('h-0.5 flex-1', i === stages.length - 1 ? 'bg-transparent' : s.state === 'done' ? 'bg-ok-fill' : 'bg-line')} />
              </div>
              {/* Up to two lines and as wide as its share of the strip: a long stage name is cut only when it really does not fit. */}
              <span className={cx('line-clamp-2 w-full break-words px-1 text-center text-[12px] leading-tight', s.state === 'current' ? 'font-bold text-ink' : 'text-ink-3')} title={s.title}>
                {s.title}
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function Dot({ state }: { state: StageState }) {
  const cls = {
    done: 'border-ok bg-ok-soft text-ok',
    current: 'border-accent bg-accent text-on-accent',
    todo: 'border-line-strong bg-surface text-ink-3',
    empty: 'border-dashed border-line-strong bg-surface text-ink-3',
  }[state];
  return (
    <span className={cx('grid size-7 shrink-0 place-items-center rounded-full border-2', cls)}>
      {state === 'done' ? <Check className="size-4" /> : state === 'current' ? <ArrowRight className="size-4 rtl:rotate-180" /> : <Circle className="size-3.5" />}
    </span>
  );
}
