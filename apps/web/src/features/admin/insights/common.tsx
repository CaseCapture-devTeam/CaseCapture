import type { ReactNode } from 'react';
import type { TFunction } from 'i18next';
import type { AdminInsightsResponse } from '@casecapture/shared';
import { Badge } from '@/ui/primitives';

export type Insights = AdminInsightsResponse;
/** What every section of the page gets: the answer, the language, and (for sections that name the range) the range as words. */
export type Sec = { data: Insights; lang: string };
export type RangeSec = Sec & { rangeText: (r: number) => string };

/** The small "Last 30 days" tag in a section's corner. */
export const scopeRange = (t: TFunction, rangeText: (r: number) => string, range: number) => <Badge>{t('console.insights.section.scopeRange', { range: rangeText(range) })}</Badge>;

/** The first line inside a fold: what the numbers are, and (in the corner) which period they cover. */
export function FoldIntro({ description, scope }: { description: ReactNode; scope: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
      <p className="m-0 max-w-[70ch] text-[13.5px] leading-relaxed text-ink-3">{description}</p>
      {scope}
    </div>
  );
}

/** A small heading for one part of a fold that holds several. */
export function SubHeading({ children }: { children: ReactNode }) {
  return <h4 className="m-0 mb-2 text-[13px] font-semibold text-ink-3">{children}</h4>;
}
