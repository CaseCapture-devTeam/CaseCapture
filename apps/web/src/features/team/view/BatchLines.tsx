import { useTranslation } from 'react-i18next';
import { Clock } from 'lucide-react';
import type { ToothOptionTree } from '@casecapture/shared';
import type { Lang } from '@/features/specialties/widgets/schema';
import type { NumberingSystem } from '@/features/specialties/widgets/teeth/numbering';
import { useRelativeTime } from '@/lib/hooks';
import { describeBatch, type BatchText } from '../charts/describe';
import type { ChartBatch } from '../charts/types';
import { drName } from '../names';

/** What a batch does, as a short list: "Crown, zirconia: 16", "Takes off Caries: 36", "Note on 46: ...". The teeth keep their chart order in every language. */
export function BatchLines({ text }: { text: BatchText }) {
  const { t } = useTranslation();
  const sep = ', ';
  return (
    <ul className="flex flex-col gap-1 text-[13.5px] leading-snug text-ink-2" data-batch-lines>
      {text.added.map((l) => (
        <li key={`a-${l.name}`} data-batch-added>
          <span className="font-semibold text-ink">{l.name}</span>: <bdi dir="ltr" className="tabular-nums">{l.chips.join(sep)}</bdi>
        </li>
      ))}
      {text.removed.map((l) => (
        <li key={`r-${l.name}`} data-batch-removed>
          {t('team.charts.review.removes')} <span className="font-semibold text-ink">{l.name}</span>: <bdi dir="ltr" className="tabular-nums">{l.chips.join(sep)}</bdi>
        </li>
      ))}
      {text.notes.map((n) => (
        <li key={`n-${n.fdi}`} data-batch-note>
          {t('team.charts.review.note')} <bdi dir="ltr" className="tabular-nums">{n.chip}</bdi>: <span dir="auto">{n.text}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * The edits that wait for the lead on one chart: who added them and when, and what each one does (so a removal, which the drawing cannot show, is read here).
 * Lives under the chart, so a new entry never moves the chart.
 */
export function WaitingList({ side, batches, tree, system, lang, isLead, viewerId }: { side: 'findings' | 'plan'; batches: readonly ChartBatch[]; tree: ToothOptionTree; system: NumberingSystem; lang: Lang; isLead: boolean; viewerId: string }) {
  const { t } = useTranslation();
  const rel = useRelativeTime();
  const mine = batches.filter((b) => b.side === side);
  if (!mine.length) return null;
  return (
    <section aria-label={t('team.charts.edit.listTitle', { count: mine.length })} className="mt-3 rounded-xl border border-warn/40 bg-warn-soft/40 p-3" data-testid={`waiting-${side}`}>
      <h4 className="mb-2 flex items-center gap-1.5 text-[13px] font-bold text-ink">
        <Clock className="size-4 shrink-0 text-warn" aria-hidden />
        {t(isLead ? 'team.charts.edit.listTitleLead' : 'team.charts.edit.listTitle', { count: mine.length })}
      </h4>
      <ul className="flex flex-col divide-y divide-line">
        {mine.map((b) => (
          <li key={b.chartId} className="flex flex-col gap-1 py-2 first:pt-0 last:pb-0" data-waiting-batch={b.chartId}>
            <p className="text-[12.5px] font-semibold text-ink-3">{t('team.charts.edit.by', { who: b.by.userId === viewerId ? t('team.charts.edit.you') : drName(b.by.name, lang), when: rel(b.at) })}</p>
            <BatchLines text={describeBatch(side, b, tree, lang, system)} />
          </li>
        ))}
      </ul>
    </section>
  );
}
