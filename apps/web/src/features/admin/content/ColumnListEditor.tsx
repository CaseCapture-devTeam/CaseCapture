import { useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { Button, Card, EmptyState, IconButton, cx } from '@/ui/primitives';
import { confirmDialog } from '@/ui/overlays';
import { CONTENT_LIMITS } from '@casecapture/shared';
import { chipKey } from '@/lib/chipAlias';
import { ChipEditor } from './ChipEditor';
import { moveItem, removeAt } from './chips';
import { NeutralPicker } from './NeutralPicker';
import { IssueLine, TextField } from './ui';

/** A problem column's "a finding, not a problem" marks: the row's property that holds them, and the words of the picker. */
export interface NeutralDef<R> {
  key: keyof R & string;
  label: string;
  hint: string;
  /** The marks the row has NOW (a built-in column whose document has no list yet reads the built-in one). Default: the row's own list. */
  effective?: (row: R) => string[];
}

export interface ChipFieldDef<R> {
  /** The property of the row that holds the chips. */
  key: keyof R & string;
  label: string;
  hint?: string;
  maxLen?: number;
}

/**
 * A list of rows, each with a name and one or more chip lists (problem-list columns, treatment phases, plan rows).
 * Rows can be added, removed and moved up or down; removing a row that has chips asks first.
 */
export function ColumnListEditor<R extends { label: string }>({
  rows,
  onChange,
  path,
  issues,
  nameLabel,
  rowTitle,
  chipFields,
  newRow,
  min,
  max,
  addLabel,
  emptyTitle,
  emptyBody,
  neutral,
}: {
  rows: R[];
  onChange: (next: R[]) => void;
  /** Path of the list in the document. */
  path: string;
  issues: Record<string, string>;
  /** Label of each row's name field. */
  nameLabel: string;
  /** "Column 3" */
  rowTitle: (n: number) => string;
  chipFields: ChipFieldDef<R>[];
  newRow: () => R;
  min: number;
  max: number;
  addLabel: string;
  emptyTitle: string;
  emptyBody?: string;
  /** Problem columns only: the toggles under the chips that mark a chip as a finding. */
  neutral?: NeutralDef<R>;
}) {
  const { t } = useTranslation();
  // Rows have no id of their own; these keep each row's typing state with the row when rows move.
  const ids = useRef<number[]>([]);
  const counter = useRef(0);
  while (ids.current.length < rows.length) ids.current.push(counter.current++);
  if (ids.current.length > rows.length) ids.current.length = rows.length;

  const chipCount = (r: R) => chipFields.reduce((n, f) => n + ((r[f.key] as unknown as string[] | undefined)?.length ?? 0), 0);

  const move = (i: number, dir: -1 | 1) => {
    ids.current = moveItem(ids.current, i, dir);
    onChange(moveItem(rows, i, dir));
  };

  const remove = async (i: number) => {
    const r = rows[i]!;
    const n = chipCount(r);
    if (n > 0) {
      const ok = await confirmDialog({
        title: t('console.content.rows.removeTitle', { name: r.label || rowTitle(i + 1) }),
        body: t('console.content.rows.removeBody', { count: n }),
        confirmLabel: t('console.content.rows.removeConfirm'),
        danger: true,
      });
      if (!ok) return;
    }
    ids.current = removeAt(ids.current, i);
    onChange(removeAt(rows, i));
  };

  const patchRow = (i: number, patch: Partial<R>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const marksOf = (r: R): string[] => (neutral ? (neutral.effective ? neutral.effective(r) : ((r[neutral.key] as unknown as string[] | undefined) ?? [])) : []);
  const chipsOf = (r: R): string[] => (r[chipFields[0]!.key] as unknown as string[] | undefined) ?? [];
  const listCode = issues[path];

  return (
    <div data-path={path} className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <span className={cx('text-[12.5px] tnum', rows.length < min || rows.length > max ? 'font-bold text-danger' : 'text-ink-3')}>
          {t('console.content.rows.counter', { count: rows.length, max })}
          {min > 0 && ` · ${t('console.content.rows.atLeast', { count: min })}`}
        </span>
        <Button variant="secondary" size="md" icon={<Plus className="size-4" aria-hidden />} disabled={rows.length >= max} onClick={() => onChange([...rows, newRow()])}>
          {addLabel}
        </Button>
      </div>
      <IssueLine code={listCode} />

      {rows.length === 0 ? (
        <Card>
          <EmptyState title={emptyTitle} body={emptyBody} className="!py-8" />
        </Card>
      ) : (
        <ol className="flex flex-col gap-4">
          {rows.map((r, i) => {
            const rowPath = `${path}.${i}`;
            const rowCode = issues[rowPath];
            return (
              <li key={ids.current[i]} data-path={rowPath}>
                <Card className={cx('p-4 sm:p-5', rowCode && '!border-danger')}>
                  <div className="flex flex-wrap items-start gap-3">
                    <span aria-hidden className="hidden size-8 shrink-0 place-items-center sm:mt-7 sm:grid rounded-full bg-accent-soft text-[13px] font-bold text-accent-text tnum">
                      {i + 1}
                    </span>
                    <div className="min-w-0 flex-1 basis-40">
                      <TextField id={`${path}-${ids.current[i]}-label`} label={nameLabel} value={r.label} onChange={(v) => patchRow(i, { label: v } as Partial<R>)} path={`${rowPath}.label`} issues={issues} maxLen={CONTENT_LIMITS.text} ariaLabel={`${rowTitle(i + 1)}: ${nameLabel}`} />
                      <IssueLine code={rowCode} />
                    </div>
                    <div className="flex items-center gap-1 sm:mt-6">
                      <IconButton label={t('console.content.rows.moveUp', { name: rowTitle(i + 1) })} disabled={i === 0} onClick={() => move(i, -1)}>
                        <ArrowUp className="size-4" />
                      </IconButton>
                      <IconButton label={t('console.content.rows.moveDown', { name: rowTitle(i + 1) })} disabled={i === rows.length - 1} onClick={() => move(i, 1)}>
                        <ArrowDown className="size-4" />
                      </IconButton>
                      <IconButton label={t('console.content.rows.remove', { name: rowTitle(i + 1) })} onClick={() => void remove(i)} className="hover:!text-danger">
                        <Trash2 className="size-4" />
                      </IconButton>
                    </div>
                  </div>
                  <div className={cx('mt-4 grid gap-5', chipFields.length > 1 && 'lg:grid-cols-2')}>
                    {chipFields.map((f): ReactNode => (
                      <ChipEditor
                        key={f.key}
                        label={f.label}
                        hint={f.hint}
                        path={`${rowPath}.${f.key}`}
                        issues={issues}
                        maxLen={f.maxLen}
                        values={(r[f.key] as unknown as string[]) ?? []}
                        onChange={(next) => {
                          // a chip that was taken away (or reworded) loses its mark; a row with no list of marks keeps none
                          const before = neutral && f.key === chipFields[0]!.key ? marksOf(r) : null;
                          const marks = before ? before.filter((w) => next.some((p) => chipKey(p) === chipKey(w))) : null;
                          const rewrite = neutral && before && marks && (marks.length !== before.length || r[neutral.key] !== undefined);
                          patchRow(i, { [f.key]: next, ...(rewrite ? { [neutral.key]: marks } : {}) } as unknown as Partial<R>);
                        }}
                      />
                    ))}
                  </div>
                  {neutral && (
                    <div className="mt-5">
                      <NeutralPicker presets={chipsOf(r)} neutral={marksOf(r)} onChange={(next) => patchRow(i, { [neutral.key]: next } as unknown as Partial<R>)} label={neutral.label} hint={neutral.hint} path={rowPath} />
                    </div>
                  )}
                </Card>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
