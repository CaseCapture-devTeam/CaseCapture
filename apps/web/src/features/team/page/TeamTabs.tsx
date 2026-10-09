import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Activity, ArrowRight, LayoutDashboard, TriangleAlert } from 'lucide-react';
import type { ChainNumbers } from '@/features/cases/cycle/chain';
import { cx } from '@/ui/primitives';
import { TAB_IDS, type ChapterTab, type TabId } from './ctx';

export const tabButtonId = (tab: TabId): string => `team-tab-${tab}`;
export const tabPanelId = (tab: TabId): string => `team-panel-${tab}`;

const focusRing = 'outline-none focus-visible:ring-[3px] focus-visible:ring-accent/50';
const cell = 'relative min-h-14 rounded-xl border text-start transition-colors duration-150 motion-reduce:transition-none';
const look = (on: boolean) => (on ? 'border-accent bg-accent text-on-accent shadow-sm' : 'border-line bg-surface text-ink hover:bg-surface-2');

/**
 * The row under the photo bar that is BOTH the menu and the chain of the case: Overview, then the three chapters with their live numbers
 * (1 Diagnose · N found → 2 Plan · N planned · N to plan → 3 Track · N of N steps), then Activity. It is the page's real tab list: one tab is in the keyboard order
 * (the open one), Left / Right (turned around in Arabic), Home and End move between the tabs and open them, and the open one says so (`aria-selected`). The open tab is
 * filled with the accent. What still needs a plan is said in words (never a colour alone), and each tab's accessible name carries its numbers.
 * It always fits the screen: on a phone Overview and Activity become 44px icon tabs (with their names, and the badge) and the chapters their shortest form
 * ("6 found", "2 to plan" or "4 planned", "18 of 25"), so nothing scrolls sideways. `badges` puts a count on a tab (new activity).
 */
export function TeamTabs({ value, onChange, numbers: n, badges = {} }: { value: TabId; onChange: (tab: TabId) => void; numbers: ChainNumbers; badges?: Partial<Record<TabId, number>> }) {
  const { t, i18n } = useTranslation();
  const rtl = i18n.language.startsWith('ar');
  const refs = useRef(new Map<TabId, HTMLButtonElement>());

  // The open tab stays in view (the page does not move up or down).
  useEffect(() => {
    refs.current.get(value)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [value]);

  const move = (e: KeyboardEvent<HTMLButtonElement>) => {
    const i = TAB_IDS.indexOf(value);
    const forward = rtl ? 'ArrowLeft' : 'ArrowRight';
    const back = rtl ? 'ArrowRight' : 'ArrowLeft';
    let next: TabId | undefined;
    if (e.key === forward) next = TAB_IDS[(i + 1) % TAB_IDS.length];
    else if (e.key === back) next = TAB_IDS[(i - 1 + TAB_IDS.length) % TAB_IDS.length];
    else if (e.key === 'Home') next = TAB_IDS[0];
    else if (e.key === 'End') next = TAB_IDS[TAB_IDS.length - 1];
    if (!next) return;
    e.preventDefault();
    onChange(next);
    refs.current.get(next)?.focus();
  };

  const toPlan = n.toPlan > 0;
  /** The numbers of a chapter as plain words: the long form (a PC, and the tab's name for a screen reader) and the shortest (a phone). */
  const words = (chapter: ChapterTab): { long: string; short: string } => {
    if (chapter === 'diagnose') {
      const s = t('cycle.found', { count: n.found });
      return { long: s, short: s };
    }
    if (chapter === 'plan') {
      const planned = t('cycle.planned', { count: n.planned });
      const open = t('cycle.toPlan', { count: n.toPlan });
      return { long: toPlan ? `${planned} · ${open}` : planned, short: toPlan ? open : planned };
    }
    return { long: t('cycle.stepsOf', { done: n.stepsDone, total: n.stepsTotal }), short: t('team.page.nav.stepsShort', { done: n.stepsDone, total: n.stepsTotal }) };
  };

  const props = (tab: TabId, label: string, className: string) => {
    const on = tab === value;
    return {
      ref: (el: HTMLButtonElement | null) => {
        if (el) refs.current.set(tab, el);
        else refs.current.delete(tab);
      },
      type: 'button' as const,
      role: 'tab' as const,
      id: tabButtonId(tab),
      'aria-selected': on,
      'aria-controls': on ? tabPanelId(tab) : undefined,
      'aria-label': label,
      tabIndex: on ? 0 : -1,
      'data-tour': `tab-${tab}`,
      'data-testid': `team-tab-${tab}`,
      onClick: () => onChange(tab),
      onKeyDown: move,
      className: cx(cell, focusRing, look(on), className),
    };
  };

  /** Overview and Activity: an icon and a word on a PC, the icon alone (still a 44px target, still named) on a phone and a tablet, so the three chapters keep their whole names and numbers. */
  const side = (tab: 'overview' | 'activity', icon: ReactNode, name: string) => {
    const count = badges[tab] ?? 0;
    const label = count > 0 ? `${name}, ${t('team.page.tabs.newN', { count })}` : name;
    return (
      <button {...props(tab, label, 'inline-flex shrink-0 items-center justify-center gap-2 px-3.5 text-[14.5px] font-bold max-lg:w-14 max-lg:px-0 max-sm:h-14 max-sm:w-11')}>
        <span aria-hidden className="inline-flex shrink-0 [&>svg]:size-5 lg:[&>svg]:size-4">
          {icon}
        </span>
        <span aria-hidden className="max-lg:hidden">
          {name}
        </span>
        {count > 0 && (
          <span aria-hidden data-testid={`team-tab-${tab}-badge`} className="min-w-5 rounded-full bg-accent px-1.5 text-center text-[11.5px] font-bold leading-5 text-on-accent tnum max-lg:absolute max-lg:-end-1 max-lg:-top-1 max-lg:ring-2 max-lg:ring-bg">
            {count > 99 ? '99+' : count}
          </span>
        )}
      </button>
    );
  };

  const chapter = (tab: ChapterTab, number: number) => {
    const on = tab === value;
    const w = words(tab);
    const name = t(`cycle.${tab}`);
    const warn = tab === 'plan' && toPlan;
    return (
      <button {...props(tab, `${name}, ${w.long}`, 'flex min-w-0 flex-1 items-center justify-center gap-2 px-1 py-1.5 sm:justify-start sm:px-3')}>
        <span aria-hidden className={cx('grid shrink-0 place-items-center rounded-full font-bold max-sm:hidden sm:size-7 sm:text-[13px]', on ? 'bg-white/25 text-on-accent' : 'bg-accent-soft text-accent-text')}>
          {number}
        </span>
        <span aria-hidden className="min-w-0 max-sm:text-center">
          <span className="flex items-center gap-1 max-sm:justify-center">
            <span className={cx('hidden size-[18px] shrink-0 place-items-center rounded-full text-[10.5px] font-bold max-sm:grid max-[379px]:!hidden', on ? 'bg-white/25 text-on-accent' : 'bg-accent-soft text-accent-text')}>{number}</span>
            {/* a phone shows the whole chapter name (the two icon tabs are narrow to leave it the room) */}
            <span data-chapter-name className="block min-w-0 text-[12.5px] font-bold leading-tight max-sm:whitespace-nowrap sm:truncate sm:text-[14.5px]">{name}</span>
          </span>
          <span data-chapter-count className={cx('block max-w-full truncate text-[11.5px] font-semibold leading-tight tnum sm:text-[12.5px]', on ? 'text-on-accent/85' : warn ? 'text-warn' : 'text-ink-3')}>
            <span className="sm:hidden">{w.short}</span>
            <span className="max-sm:hidden">
              {warn ? (
                <>
                  {t('cycle.planned', { count: n.planned })} ·{' '}
                  <span data-to-plan className="inline-flex items-center gap-1">
                    <TriangleAlert className="size-3 shrink-0" />
                    {t('cycle.toPlan', { count: n.toPlan })}
                  </span>
                </>
              ) : (
                w.long
              )}
            </span>
          </span>
        </span>
      </button>
    );
  };

  const arrow = (key: string) => <ArrowRight key={key} aria-hidden className="size-4 shrink-0 self-center text-ink-3 max-sm:hidden rtl:rotate-180" />;

  return (
    <div role="tablist" aria-label={t('team.page.tabs.label')} data-tour="tabs" data-cycle-bar className="flex items-stretch gap-1.5 sm:gap-2">
      {side('overview', <LayoutDashboard />, t('team.page.tabs.overview'))}
      {chapter('diagnose', 1)}
      {arrow('to-plan')}
      {chapter('plan', 2)}
      {arrow('to-track')}
      {chapter('track', 3)}
      {side('activity', <Activity />, t('team.page.tabs.activity'))}
    </div>
  );
}
