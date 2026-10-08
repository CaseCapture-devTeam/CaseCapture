import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Activity, Images, LayoutDashboard, Route, Stethoscope } from 'lucide-react';
import { cx } from '@/ui/primitives';
import { TAB_IDS, type TabId } from './ctx';

const ICON: Record<TabId, ReactNode> = {
  overview: <LayoutDashboard />,
  journey: <Route />,
  records: <Stethoscope />,
  photos: <Images />,
  activity: <Activity />,
};

export const tabButtonId = (tab: TabId): string => `team-tab-${tab}`;
export const tabPanelId = (tab: TabId): string => `team-panel-${tab}`;

/**
 * The five parts of the case page as a real tab list: one tab is in the keyboard order (the open one), Left / Right (turned around in Arabic), Home and End
 * move between the tabs and open them, and the open one says so (`aria-selected`). One line of 44px tabs that scrolls sideways on a phone with no visible
 * scrollbar, so the page itself never scrolls sideways. `badges` puts a small count on a tab (new activity), always with the words for a screen reader.
 */
export function TeamTabs({ value, onChange, badges = {} }: { value: TabId; onChange: (tab: TabId) => void; badges?: Partial<Record<TabId, number>> }) {
  const { t, i18n } = useTranslation();
  const rtl = i18n.language.startsWith('ar');
  const refs = useRef(new Map<TabId, HTMLButtonElement>());

  // The open tab stays in view in a bar that scrolls sideways (the page does not move up or down).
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

  return (
    <div role="tablist" aria-label={t('team.page.tabs.label')} data-tour="tabs" className="no-scrollbar -mx-4 flex gap-1 overflow-x-auto border-b border-line px-4 sm:mx-0 sm:px-0">
      {TAB_IDS.map((tab) => {
        const on = tab === value;
        const n = badges[tab] ?? 0;
        return (
          <button
            key={tab}
            ref={(el) => {
              if (el) refs.current.set(tab, el);
              else refs.current.delete(tab);
            }}
            type="button"
            role="tab"
            id={tabButtonId(tab)}
            aria-selected={on}
            aria-controls={on ? tabPanelId(tab) : undefined}
            tabIndex={on ? 0 : -1}
            data-tour={`tab-${tab}`}
            data-testid={`team-tab-${tab}`}
            onClick={() => onChange(tab)}
            onKeyDown={move}
            className={cx(
              'relative inline-flex min-h-11 shrink-0 items-center gap-2 px-3.5 text-[14.5px] font-semibold outline-none transition-colors duration-150 motion-reduce:transition-none',
              'focus-visible:rounded-lg focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-accent/50',
              // The underline sits on the bar's own line, so the open tab reads as part of it.
              'after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:transition-colors after:duration-150',
              on ? 'text-accent-text after:bg-accent' : 'text-ink-2 hover:text-ink hover:after:bg-line-strong',
            )}
          >
            <span aria-hidden className="inline-flex shrink-0 [&>svg]:size-4">
              {ICON[tab]}
            </span>
            {t(`team.page.tabs.${tab}`)}
            {n > 0 && (
              <>
                <span aria-hidden className="min-w-5 rounded-full bg-accent px-1.5 text-center text-[11.5px] font-bold leading-5 text-on-accent tnum" data-testid={`team-tab-${tab}-badge`}>
                  {n > 99 ? '99+' : n}
                </span>
                <span className="sr-only">{t('team.page.tabs.newN', { count: n })}</span>
              </>
            )}
          </button>
        );
      })}
    </div>
  );
}
