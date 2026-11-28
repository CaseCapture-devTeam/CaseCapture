import type { ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { cx } from './primitives';

export interface PageTab {
  /** Where the tab goes. The tab is lit while the address is this one (or, without `end`, inside it). */
  to: string;
  label: ReactNode;
  /** Match only this exact address (use it for a tab whose address is the start of another tab's). */
  end?: boolean;
  icon?: ReactNode;
}

/**
 * A calm row of link tabs under a page header ("Cases · My templates"). Every tab is a real link, so the browser's Back
 * button, a bookmark and a refresh all keep working; the lit one carries `aria-current="page"` (from the router).
 * One line that scrolls sideways (no visible scrollbar) when the tabs do not fit; 44px tall; logical edges, so it mirrors in Arabic.
 */
export function PageTabs({ label, tabs, className }: { label: string; tabs: PageTab[]; className?: string }) {
  return (
    <nav aria-label={label} className={cx('no-scrollbar -mx-4 flex gap-1 overflow-x-auto border-b border-line px-4 sm:mx-0 sm:px-0', className)}>
      {tabs.map((tab) => (
        <NavLink
          key={tab.to}
          to={tab.to}
          end={tab.end}
          className={({ isActive }) =>
            cx(
              'relative inline-flex min-h-11 shrink-0 items-center gap-2 px-2.5 text-[14.5px] sm:px-3.5 font-semibold transition-colors duration-150 focus-visible:-outline-offset-2',
              // The underline sits on the bar's own line, so the lit tab reads as part of it.
              'after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:transition-colors after:duration-150',
              isActive ? 'text-accent-text after:bg-accent' : 'text-ink-2 hover:text-ink hover:after:bg-line-strong',
            )
          }
        >
          {tab.icon && (
            <span aria-hidden className="inline-flex shrink-0 [&>svg]:size-4">
              {tab.icon}
            </span>
          )}
          {tab.label}
        </NavLink>
      ))}
    </nav>
  );
}
