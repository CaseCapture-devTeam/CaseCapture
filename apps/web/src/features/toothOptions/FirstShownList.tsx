import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, Plus, RotateCcw, X } from 'lucide-react';
import type { ToothOption, ToothOptionTree } from '@casecapture/shared';
import { Button, IconButton, cx } from '@/ui/primitives';
import { ContentSelect } from '@/features/admin/content/ui';
import { MarkSwatch } from './preview';
import type { EditorSide } from './types';

/**
 * "First shown": the root options a specialty's picker lists first, in this order (the rest sit behind "More"). One list for one chart
 * of one specialty, with move earlier / later, take out, add from the options not listed yet, and a reset. The owner's console and the
 * dentist's My templates both use it; the screen decides what a change does.
 */
export function FirstShownList({
  side,
  tree,
  list,
  onChange,
  onReset,
  resetLabel,
  path,
  issues,
  lang,
}: {
  side: EditorSide;
  /** The tree the options are read from (names and marks). */
  tree: ToothOptionTree;
  /** The root ids listed first, in order. */
  list: readonly string[];
  onChange: (ids: string[]) => void;
  onReset: () => void;
  resetLabel: string;
  /** The path of the list in the document (`toothOptions.firstBySpecialty.ortho.plan`), for problems. */
  path: string;
  issues?: Record<string, string>;
  lang: 'en' | 'ar';
}) {
  const { t } = useTranslation();
  const [pick, setPick] = useState('');
  const roots: readonly ToothOption[] = tree[side];
  const name = (n: ToothOption) => (lang === 'ar' ? n.label.ar : n.label.en) || n.label.en || n.label.ar;
  const rootName = (id: string) => {
    const n = roots.find((r) => r.id === id);
    return n ? name(n) : id;
  };
  const left = roots.filter((r) => !list.includes(r.id) && !r.retired && name(r) !== '');
  const move = (i: number, dir: -1 | 1) => {
    const next = [...list];
    const [it] = next.splice(i, 1);
    next.splice(i + dir, 0, it!);
    onChange(next);
  };

  return (
    <div className="flex flex-col gap-3" data-path={path}>
      {list.length === 0 ? (
        <p className="rounded-xl bg-surface-2 px-3.5 py-3 text-[13.5px] text-ink-3">{t('toothOptions.editor.first.empty')}</p>
      ) : (
        <ol className="flex flex-col gap-1.5">
          {list.map((id, i) => {
            const label = rootName(id);
            const bad = issues?.[`${path}.${i}`];
            return (
              <li key={id} data-path={`${path}.${i}`} data-first={id} className={cx('flex items-center gap-2 rounded-xl border bg-surface px-2.5 py-1.5', bad ? 'border-danger' : 'border-line')}>
                <span className="grid size-7 shrink-0 place-items-center rounded-full bg-accent-soft text-[12.5px] font-bold text-accent-text tnum" aria-hidden>
                  {i + 1}
                </span>
                {roots.some((r) => r.id === id) && <MarkSwatch side={side} tree={tree} id={id} className="h-9 w-[22px] shrink-0" />}
                <span className="min-w-0 flex-1 truncate text-[14px] font-medium text-ink">{label}</span>
                <IconButton label={t('toothOptions.editor.first.moveUp', { name: label })} disabled={i === 0} onClick={() => move(i, -1)}>
                  <ArrowUp className="size-4" />
                </IconButton>
                <IconButton label={t('toothOptions.editor.first.moveDown', { name: label })} disabled={i === list.length - 1} onClick={() => move(i, 1)}>
                  <ArrowDown className="size-4" />
                </IconButton>
                <IconButton label={t('toothOptions.editor.first.remove', { name: label })} onClick={() => onChange(list.filter((x) => x !== id))} className="hover:!text-danger">
                  <X className="size-4" />
                </IconButton>
              </li>
            );
          })}
        </ol>
      )}

      <div className="flex flex-wrap items-end gap-2">
        <label className="flex min-w-48 flex-1 flex-col gap-1.5 text-[13px] font-semibold text-ink-2 sm:max-w-sm">
          {t('toothOptions.editor.first.addLabel')}
          <ContentSelect value={pick} onChange={(e) => setPick(e.target.value)} disabled={left.length === 0}>
            <option value="">{t('toothOptions.editor.first.addPlaceholder')}</option>
            {left.map((r) => (
              <option key={r.id} value={r.id}>
                {name(r)}
              </option>
            ))}
          </ContentSelect>
        </label>
        <Button
          variant="secondary"
          icon={<Plus className="size-4" aria-hidden />}
          disabled={!pick}
          onClick={() => {
            onChange([...list, pick]);
            setPick('');
          }}
        >
          {t('toothOptions.editor.first.add')}
        </Button>
        <Button variant="ghost" icon={<RotateCcw className="size-4" aria-hidden />} onClick={onReset}>
          {resetLabel}
        </Button>
      </div>
    </div>
  );
}
