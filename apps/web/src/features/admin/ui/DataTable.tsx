import { Fragment, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react';
import { Button, Card, EmptyState, cx } from '@/ui/primitives';
import { useMediaQuery } from '@/lib/hooks';
import { nextSort, type SortDir, type SortState } from '../tableLogic';
import { ErrorState, Skeleton } from './States';
import { TapCheckbox } from './TapCheckbox';

export interface Column<T> {
  id: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  sortable?: boolean;
  /** Direction of the first click on this header (numbers and dates usually start descending). */
  firstSort?: SortDir;
  align?: 'start' | 'end';
  /** Extra classes for the cell in the table. */
  className?: string;
  /** In the phone card layout: `title` = the card's heading, `hide` = left out. Everything else is a "label: value" line. */
  /**
   * On a phone the table becomes one card per row. `title` is the card's heading, `hide` leaves the column out of the card, and
   * `actions` puts the column (a menu button) at the top-end corner of the card, so row actions are never lost on small screens.
   */
  card?: 'title' | 'hide' | 'actions';
}

export interface Selection {
  selected: ReadonlySet<string>;
  onToggle: (id: string) => void;
  onToggleAll: () => void;
  /** Rows that cannot be selected (e.g. already decided). */
  disabled?: (id: string) => boolean;
  label: (id: string) => string;
}

/**
 * The console's table. From 768px it is a real table (sortable headers, sticky head); on a phone every row becomes a
 * card. It also owns the loading skeleton, the empty state and the error state, so pages only supply rows.
 */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  caption,
  loading,
  error,
  onRetry,
  empty,
  sort,
  onSort,
  onRowClick,
  selection,
  expanded,
  footer,
  className,
}: {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  caption: string;
  loading?: boolean;
  error?: unknown;
  onRetry?: () => void;
  empty?: ReactNode;
  sort?: SortState | null;
  onSort?: (s: SortState) => void;
  onRowClick?: (row: T) => void;
  selection?: Selection;
  /** Extra content shown under a row (e.g. the before/after of an audit entry); return null for a collapsed row. */
  expanded?: (row: T) => ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  const { t } = useTranslation();
  const wide = useMediaQuery('(min-width: 768px)');

  if (error && rows.length === 0) return <ErrorState error={error} onRetry={onRetry} className={className} />;

  const skeleton = loading && rows.length === 0;
  const emptyNode = !loading && rows.length === 0 && (empty ?? <EmptyState title={t('console.table.empty')} />);
  const ids = rows.map(rowKey);
  const selectable = selection ? ids.filter((id) => !selection.disabled?.(id)) : [];
  const allSelected = selection && selectable.length > 0 && selectable.every((id) => selection.selected.has(id));
  const someSelected = selection && selectable.some((id) => selection.selected.has(id));

  if (wide) {
    return (
      <Card className={cx('overflow-hidden', className)}>
        <div className="scroll-thin relative overflow-x-auto">
          <table className="w-full min-w-[720px] border-collapse text-[13.5px]" aria-busy={loading || undefined}>
            <caption className="sr-only">{caption}</caption>
            <thead className="border-b border-line bg-surface-2/70">
              <tr>
                {selection && (
                  <th scope="col" className="w-11 px-3 py-2.5">
                    <TapCheckbox
                      type="checkbox"
                      aria-label={t('console.table.selectAll')}
                      checked={!!allSelected}
                      ref={(el) => {
                        if (el) el.indeterminate = !!someSelected && !allSelected;
                      }}
                      onChange={selection.onToggleAll}
                      className="size-[18px] accent-[var(--accent)]"
                    />
                  </th>
                )}
                {columns.map((c) => {
                  const active = sort?.id === c.id;
                  return (
                    <th
                      key={c.id}
                      scope="col"
                      aria-sort={active ? (sort!.dir === 'asc' ? 'ascending' : 'descending') : c.sortable ? 'none' : undefined}
                      className={cx('whitespace-nowrap px-3 py-2.5 text-[12px] font-bold uppercase tracking-[0.05em] text-ink-3', c.align === 'end' ? 'text-end' : 'text-start')}
                    >
                      {c.sortable && onSort ? (
                        <button
                          type="button"
                          onClick={() => onSort(nextSort(sort ?? null, c.id, c.firstSort))}
                          className={cx('-mx-1.5 inline-flex min-h-8 items-center gap-1 rounded-md px-1.5 uppercase tracking-[0.05em] transition-colors duration-150 hover:text-ink', active && 'text-ink')}
                        >
                          {c.header}
                          {active ? sort!.dir === 'asc' ? <ArrowUp className="size-3.5" aria-hidden /> : <ArrowDown className="size-3.5" aria-hidden /> : <ChevronsUpDown className="size-3.5 opacity-50" aria-hidden />}
                        </button>
                      ) : (
                        c.header
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {skeleton
                ? Array.from({ length: 6 }, (_, i) => (
                    <tr key={i} aria-hidden>
                      {selection && <td className="px-3 py-3.5" />}
                      {columns.map((c) => (
                        <td key={c.id} className="px-3 py-3.5">
                          <Skeleton className="h-4 w-full max-w-[9rem]" />
                        </td>
                      ))}
                    </tr>
                  ))
                : rows.map((row) => {
                    const id = rowKey(row);
                    const isSel = selection?.selected.has(id);
                    const extra = expanded?.(row);
                    return (
                      <Fragment key={id}>
                      <tr
                        onClick={onRowClick ? () => onRowClick(row) : undefined}
                        className={cx('transition-colors duration-150', onRowClick && 'cursor-pointer hover:bg-surface-2/60', isSel && 'bg-accent-soft/40', extra && 'border-b-0 bg-surface-2/40')}
                      >
                        {selection && (
                          <td className="px-3 py-3" onClick={(e) => e.stopPropagation()}>
                            <TapCheckbox
                              type="checkbox"
                              aria-label={selection.label(id)}
                              checked={!!isSel}
                              disabled={selection.disabled?.(id)}
                              onChange={() => selection.onToggle(id)}
                              className="size-[18px] accent-[var(--accent)]"
                            />
                          </td>
                        )}
                        {columns.map((c) => (
                          <td key={c.id} className={cx('px-3 py-3 align-middle', c.align === 'end' && 'text-end', c.className)}>
                            {c.cell(row)}
                          </td>
                        ))}
                      </tr>
                      {extra && (
                        <tr className="bg-surface-2/40">
                          <td colSpan={columns.length + (selection ? 1 : 0)} className="px-4 pb-4 pt-1">
                            {extra}
                          </td>
                        </tr>
                      )}
                      </Fragment>
                    );
                  })}
            </tbody>
          </table>
        </div>
        {emptyNode}
        {footer}
      </Card>
    );
  }

  // Phone: one card per row.
  const title = columns.find((c) => c.card === 'title') ?? columns[0];
  const actions = columns.find((c) => c.card === 'actions');
  const rest = columns.filter((c) => c !== title && c !== actions && c.card !== 'hide');
  return (
    <div className={className} aria-busy={loading || undefined}>
      <span className="sr-only">{caption}</span>
      {skeleton && (
        <ul className="flex flex-col gap-3">
          {Array.from({ length: 4 }, (_, i) => (
            <li key={i}>
              <Skeleton className="h-28 rounded-[var(--radius)]" />
            </li>
          ))}
        </ul>
      )}
      {!skeleton && rows.length > 0 && (
        <ul className="flex flex-col gap-3">
          {rows.map((row) => {
            const id = rowKey(row);
            const isSel = selection?.selected.has(id);
            return (
              <li key={id}>
                <Card
                  className={cx('p-4', onRowClick && 'cursor-pointer', isSel && '!border-accent')}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                >
                  <div className="flex items-start gap-3">
                    {selection && (
                      <TapCheckbox
                        type="checkbox"
                        aria-label={selection.label(id)}
                        checked={!!isSel}
                        disabled={selection.disabled?.(id)}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => selection.onToggle(id)}
                        className="mt-1 size-[22px] shrink-0 accent-[var(--accent)]"
                      />
                    )}
                    <div className="min-w-0 flex-1">{title.cell(row)}</div>
                    {actions && (
                      // A tap on the menu must not count as a tap on the card.
                      <div data-testid="card-actions" className="shrink-0" onClick={(e) => e.stopPropagation()}>
                        {actions.cell(row)}
                      </div>
                    )}
                  </div>
                  {expanded?.(row) && <div className="mt-3 border-t border-line pt-3">{expanded(row)}</div>}
                  <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13.5px]">
                    {rest.map((c) => (
                      <div key={c.id} className="contents">
                        <dt className="text-ink-3">{c.header}</dt>
                        <dd className="min-w-0 text-end font-medium text-ink">{c.cell(row)}</dd>
                      </div>
                    ))}
                  </dl>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
      {emptyNode && <Card>{emptyNode}</Card>}
      {footer}
    </div>
  );
}

/** "Load more" footer for paged tables, with an inline retry when the next page failed. */
export function LoadMore({ hasMore, loading, error, onMore, shown, total }: { hasMore: boolean; loading: boolean; error?: unknown; onMore: () => void; shown: number; total?: number | null }) {
  const { t } = useTranslation();
  if (!hasMore && !error && total == null) return null;
  return (
    <div className="flex flex-col items-center gap-2 border-t border-line px-4 py-4 sm:flex-row sm:justify-between">
      <p className="text-[13px] text-ink-3" role="status">
        {total != null ? t('console.table.showing', { shown, total }) : t('console.table.shown', { count: shown })}
        {error ? <span className="ms-2 font-medium text-danger">{t('console.table.moreFailed')}</span> : null}
      </p>
      {hasMore && (
        <Button variant="secondary" loading={loading} onClick={onMore}>
          {error ? t('common.retry') : t('console.table.loadMore')}
        </Button>
      )}
    </div>
  );
}
