import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, Users, X } from 'lucide-react';
import { Button, EmptyState } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { downloadBlob } from '../content/download';
import { formatNumber, formatShortDay } from '../format';
import { governorateLabel, specialtyLabel } from '../labels';
import { sortRows, type SortState } from '../tableLogic';
import { DataTable, type Column } from '../ui/DataTable';
import { Section } from '../ui/Section';
import { formatBytes, formatCompact, formatUsd } from './usageFormat';
import { csvFileName, dentistsCsv, type DentistView } from './usageLogic';

export const TOP_N = 10;
export type DentistFocus = 'top-cost' | 'heavy';

const valueOf = (v: DentistView, id: string): string | number | null => {
  switch (id) {
    case 'dentist':
      return v.name;
    case 'specialty':
      return v.specialty;
    case 'governorate':
      return v.governorate;
    case 'requests':
      return v.requests;
    case 'rowsRead':
      return v.rowsRead;
    case 'files':
      return v.storageBytes;
    case 'cost':
      return v.cost;
    default:
      return v.lastDay;
  }
};

/** A UTC day ("2026-10-12") written as a short date; noon keeps it on the same day in every time zone. */
export const dayText = (day: string, lang: string): string => formatShortDay(`${day}T12:00:00Z`, lang);

/**
 * "Heaviest dentists": the top 10 by cost, sortable; "Show all" opens the whole list with a CSV download (opens in Excel). A row opens that dentist's details.
 * A line under "What the numbers say" can narrow the table to the dentists it talks about (`focus`), with a button to see everyone again.
 */
export function DentistsTable({
  views,
  total,
  loading,
  error,
  onRetry,
  lang,
  focusIds,
  focus,
  onClearFocus,
  typical,
  onOpen,
}: {
  views: DentistView[] | null;
  /** All dentists with usage in the period (the list may hold fewer: the server cuts it). */
  total: number;
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  lang: string;
  focusIds: ReadonlySet<string> | null;
  focus: DentistFocus | null;
  onClearFocus: () => void;
  /** The typical (median) dentist's requests, to tag the heavy ones; 0 = unknown. */
  typical: number;
  onOpen: (v: DentistView) => void;
}) {
  const { t, i18n } = useTranslation();
  const [sort, setSort] = useState<SortState | null>({ id: 'cost', dir: 'desc' });
  const [showAll, setShowAll] = useState(false);

  const all = useMemo(() => views ?? [], [views]);
  const sorted = useMemo(() => sortRows(all, sort, valueOf, lang), [all, sort, lang]);
  const focused = focusIds ? sorted.filter((v) => focusIds.has(v.id)) : null;
  const rows = focused ?? (showAll ? sorted : sorted.slice(0, TOP_N));
  const cut = total > all.length;

  const nameOf = (v: DentistView) => v.name ?? t('console.usage.dentists.removed');

  const columns: Column<DentistView>[] = [
    {
      id: 'dentist',
      header: t('console.usage.dentists.columns.dentist'),
      sortable: true,
      card: 'title',
      className: 'min-w-[9.5rem]',
      cell: (v) => (
        <button type="button" aria-label={t('console.usage.dentists.open', { name: nameOf(v) })} onClick={() => onOpen(v)} className="-my-1.5 min-h-11 max-w-full text-start text-[14px] font-semibold text-ink hover:underline">
          <span className={v.name ? undefined : 'italic text-ink-3'}>{nameOf(v)}</span>
        </button>
      ),
    },
    { id: 'specialty', header: t('console.usage.dentists.columns.specialty'), sortable: true, cell: (v) => specialtyLabel(v.specialty, i18n.language) },
    { id: 'governorate', header: t('console.usage.dentists.columns.governorate'), sortable: true, cell: (v) => governorateLabel(t, v.governorate) },
    {
      id: 'requests',
      header: t('console.usage.dentists.columns.requests'),
      sortable: true,
      firstSort: 'desc',
      align: 'end',
      className: 'tnum',
      cell: (v) => (
        <span className="tnum">
          {formatNumber(v.requests, lang)}
          {typical > 0 && v.requests >= typical * 20 && v.requests >= 500 && (
            <span className="ms-2 inline-block rounded-full bg-danger-soft px-1.5 py-0.5 text-[11.5px] font-bold text-danger">{t('console.usage.dentists.timesTypical', { n: formatNumber(Math.round(v.requests / typical), lang) })}</span>
          )}
        </span>
      ),
    },
    { id: 'rowsRead', header: t('console.usage.dentists.columns.rowsRead'), sortable: true, firstSort: 'desc', align: 'end', cell: (v) => <span className="tnum">{formatCompact(v.rowsRead, lang)}</span> },
    { id: 'files', header: t('console.usage.dentists.columns.files'), sortable: true, firstSort: 'desc', align: 'end', cell: (v) => <span className="tnum">{formatBytes(v.storageBytes, lang)}</span> },
    { id: 'cost', header: t('console.usage.dentists.columns.cost'), sortable: true, firstSort: 'desc', align: 'end', cell: (v) => <span className="font-bold tnum">{formatUsd(v.cost, lang)}</span> },
    { id: 'lastSeen', header: t('console.usage.dentists.columns.lastSeen'), sortable: true, firstSort: 'desc', align: 'end', cell: (v) => (v.lastDay ? dayText(v.lastDay, lang) : '—') },
  ];

  const download = () => {
    try {
      const csv = dentistsCsv(sorted, {
        header: (['dentist', 'specialty', 'governorate', 'requests', 'rowsRead', 'files', 'cost', 'lastSeen'] as const).map((k) => t(`console.usage.dentists.csv.${k}`)),
        removed: t('console.usage.dentists.removed'),
        specialty: (id) => specialtyLabel(id, i18n.language),
        governorate: (code) => governorateLabel(t, code),
      });
      downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), csvFileName());
    } catch {
      toast(t('console.usage.dentists.downloadFailed'), { tone: 'error' });
    }
  };

  const subtitle = focused
    ? null
    : showAll
      ? cut
        ? t('console.usage.dentists.subtitleCut', { shown: formatNumber(all.length, lang), total: formatNumber(total, lang) })
        : t('console.usage.dentists.subtitleAll', { shown: formatNumber(all.length, lang), total: formatNumber(total, lang) })
      : t('console.usage.dentists.subtitleTop', { shown: formatNumber(Math.min(TOP_N, all.length), lang), total: formatNumber(total, lang) });

  return (
    <Section
      id="usage-dentists"
      className="scroll-mt-4"
      title={t('console.usage.dentists.title')}
      description={subtitle ?? undefined}
      bodyClassName="p-0 sm:p-0"
      actions={
        <>
          {showAll && !focused && all.length > 0 && (
            <Button variant="secondary" className="min-h-11" icon={<Download className="size-4" aria-hidden />} onClick={download}>
              {t('console.usage.dentists.download')}
            </Button>
          )}
          {!focused && all.length > TOP_N && (
            <Button variant="secondary" className="min-h-11" aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}>
              {showAll ? t('console.usage.dentists.showTop') : t('console.usage.dentists.showAll')}
            </Button>
          )}
        </>
      }
    >
      {focus && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-accent-soft px-4 py-2.5 text-[13.5px] font-medium text-accent-text sm:px-5">
          <span>{t(`console.usage.dentists.focus.${focus}`)}</span>
          <button type="button" onClick={onClearFocus} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 font-bold underline">
            <X className="size-4" aria-hidden />
            {t('console.usage.dentists.focus.clear')}
          </button>
        </div>
      )}
      <DataTable
        className="!rounded-none !border-0 p-3 md:p-0"
        columns={columns}
        rows={rows}
        rowKey={(v) => v.id}
        caption={t('console.usage.dentists.caption')}
        loading={loading}
        error={error}
        onRetry={onRetry}
        sort={sort}
        onSort={setSort}
        empty={<EmptyState icon={<Users className="size-6" aria-hidden />} title={t('console.usage.dentists.empty.title')} body={t('console.usage.dentists.empty.body')} />}
      />
    </Section>
  );
}
