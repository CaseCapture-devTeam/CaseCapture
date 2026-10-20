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
 * It always fits its box (it measures its box, not the screen): every tab keeps its whole name, Overview and Activity put the icon over the word on a phone, and the chapters show their shortest form
 * ("6 found", "2 to plan" or "4 planned", "18 of 25") until the box is wide, so nothing is cut and nothing scrolls sideways. `badges` puts a count on a tab (new activity).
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

  /**
   * Overview and Activity: the icon with its word under it on a phone (a target of 44px or more, never icon-only), the icon and the word side by side from a medium box. The badge (new
   * activity) sits on the corner of the stacked tab and in the line of the side-by-side one.
   */
  const side = (tab: 'overview' | 'activity', icon: ReactNode, name: string) => {
    const count = badges[tab] ?? 0;
    const label = count > 0 ? `${name}, ${t('team.page.tabs.newN', { count })}` : name;
    return (
      <button {...props(tab, label, 'flex min-w-14 shrink-0 flex-col items-center justify-center gap-0.5 px-1.5 text-[11px] font-bold leading-tight @2xl:min-w-0 @2xl:flex-row @2xl:gap-2 @2xl:px-3.5 @2xl:text-[14.5px]')}>
        <span aria-hidden className="inline-flex shrink-0 [&>svg]:size-[18px] @2xl:[&>svg]:size-4">
          {icon}
        </span>
        <span aria-hidden data-tab-name>
          {name}
        </span>
        {count > 0 && (
          <span aria-hidden data-testid={`team-tab-${tab}-badge`} className="absolute -end-1 -top-1 min-w-5 rounded-full bg-accent px-1.5 text-center text-[11.5px] font-bold leading-5 text-on-accent ring-2 ring-bg tnum @2xl:static @2xl:ring-0">
            {count > 99 ? '99+' : count}
          </span>
        )}
      </button>
    );
  };

  /**
   * A chapter: its whole name and its numbers, stacked and centred on a phone; the number in a circle and the words beside it from a medium box; the long numbers ("3 planned · 16 to plan")
   * only in a wide box, the short ones ("16 to plan") everywhere else, so no label is ever cut.
   */
  const chapter = (tab: ChapterTab, number: number) => {
    const on = tab === value;
    const w = words(tab);
    const name = t(`cycle.${tab}`);
    const warn = tab === 'plan' && toPlan;
    return (
      <button {...props(tab, `${name}, ${w.long}`, 'flex min-w-0 flex-1 items-center justify-center gap-2 px-1 py-1.5 @md:justify-start @md:px-3')}>
        <span aria-hidden className={cx('hidden shrink-0 place-items-center rounded-full font-bold @md:grid @md:size-7 @md:text-[13px]', on ? 'bg-white/25 text-on-accent' : 'bg-accent-soft text-accent-text')}>
          {number}
        </span>
        <span aria-hidden className="min-w-0 text-center @md:text-start">
          <span data-chapter-name className="block min-w-0 whitespace-nowrap text-[12.5px] font-bold leading-tight @md:text-[14.5px]">
            {name}
          </span>
          <span data-chapter-count className={cx('block max-w-full break-words text-[11.5px] font-semibold leading-tight tnum @md:text-[12.5px] @5xl:whitespace-nowrap', on ? 'text-on-accent/85' : warn ? 'text-warn' : 'text-ink-3')}>
            <span className="@5xl:hidden">{w.short}</span>
            <span className="hidden @5xl:inline">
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

  const arrow = (key: string) => <ArrowRight key={key} aria-hidden className="hidden shrink-0 self-center text-ink-3 @md:block @md:size-4 rtl:rotate-180" />;

  return (
    <div className="@container">
      <div role="tablist" aria-label={t('team.page.tabs.label')} data-tour="tabs" data-cycle-bar className="flex items-stretch gap-1.5 @md:gap-2">
        {side('overview', <LayoutDashboard />, t('team.page.tabs.overview'))}
        {chapter('diagnose', 1)}
        {arrow('to-plan')}
        {chapter('plan', 2)}
        {arrow('to-track')}
        {chapter('track', 3)}
        {side('activity', <Activity />, t('team.page.tabs.activity'))}
      </div>
    </div>
  );
}
