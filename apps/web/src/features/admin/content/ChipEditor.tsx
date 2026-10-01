import { useEffect, useId, useRef, useState, type ClipboardEvent, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, ArrowRight, Check, Plus, Trash2, X } from 'lucide-react';
import { CONTENT_LIMITS } from '@casecapture/shared';
import { IconButton, cx, inputCls } from '@/ui/primitives';
import { isCoarsePointer, useAutoFocus } from '@/lib/hooks';
import { toast } from '@/ui/overlays';
import { addChips, chipKeys, duplicateIndexes, insertAt, isDuplicate, keyMoveDelta, moveItem, removeAt, renameAt, splitInput } from './chips';
import { issueText } from './ui';

export interface ChipEditorProps {
  values: string[];
  onChange: (next: string[]) => void;
  /** The visible name of the list. */
  label: ReactNode;
  hint?: ReactNode;
  /** Path of the list in the document: fields inside get `data-path` (for the problems list) and their problems from `issues`. */
  path: string;
  issues?: Record<string, string>;
  /** Longest a single chip may be (default: the suggestion-chip limit). */
  maxLen?: number;
  maxItems?: number;
  minItems?: number;
  placeholder?: string;
  /** Extra line under the list (a warning about what changing it affects). */
  note?: ReactNode;
}

const SEPARATORS = /[,،;؛\n\r\t]/;

/**
 * A list of short texts (suggestion chips) that can be edited in place:
 *  - type and press Enter or a comma to add; pasting several lines adds them all (duplicates are skipped);
 *  - click a chip to edit it (Enter saves, Esc cancels); the x removes it (with an Undo);
 *  - Alt + arrow keys move the focused chip, and the edit row has "earlier / later" buttons for touch screens;
 *  - it shows how many items there are against the limit, and marks repeated values.
 */
export function ChipEditor({ values, onChange, label, hint, path, issues, maxLen = CONTENT_LIMITS.chip, maxItems = CONTENT_LIMITS.listItems, minItems = 0, placeholder, note }: ChipEditorProps) {
  const { t } = useTranslation();
  const uid = useId();
  const listId = `${uid}-list`;
  const hintId = `${uid}-hint`;
  const [draft, setDraft] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [editText, setEditText] = useState('');
  const [editProblem, setEditProblem] = useState<'empty' | 'too_long' | 'duplicate' | null>(null);
  const valuesRef = useRef(values);
  valuesRef.current = values;
  const autoFocus = useAutoFocus();
  // On a touch screen the editor opens below the chips and the tapped chip stays exactly where it is (nothing reflows under the finger).
  const phone = isCoarsePointer();
  const rtl = typeof document !== 'undefined' && document.documentElement.dir === 'rtl';

  // A message about the last paste/add fades on its own.
  useEffect(() => {
    if (!notice) return;
    const id = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(id);
  }, [notice]);

  const dupes = duplicateIndexes(values);
  const keys = chipKeys(values);
  const full = values.length >= maxItems;
  const draftDuplicate = isDuplicate(values, draft);
  const listCode = issues?.[path];

  const addMany = (incoming: string[]) => {
    if (incoming.length === 0) return;
    const r = addChips(valuesRef.current, incoming, { maxLen, maxItems });
    if (r.added > 0) onChange(r.next);
    const parts: string[] = [];
    if (r.duplicates) parts.push(t('console.content.chips.skippedDuplicates', { count: r.duplicates }));
    if (r.tooLong) parts.push(t('console.content.chips.skippedTooLong', { count: r.tooLong, max: maxLen }));
    if (r.overflow) parts.push(t('console.content.chips.skippedFull', { count: r.overflow, max: maxItems }));
    setNotice(parts.length ? parts.join(' ') : null);
  };

  const commitDraft = () => {
    const parts = splitInput(draft);
    setDraft('');
    addMany(parts);
  };

  const onDraftChange = (v: string) => {
    // A comma, semicolon or new line ends a chip: what came before it is added, what follows stays in the box.
    if (SEPARATORS.test(v)) {
      const parts = v.split(/[,،;؛\n\r\t]/);
      const rest = parts.pop() ?? '';
      addMany(parts.map((p) => p.trim()).filter(Boolean));
      setDraft(rest.trimStart());
    } else setDraft(v);
  };

  const onPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text');
    if (/[\r\n\t]/.test(text)) {
      e.preventDefault();
      addMany(splitInput(text, true));
    }
  };

  const onDraftKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault(); // never submits a surrounding form
      commitDraft();
    }
  };

  const startEdit = (i: number) => {
    setEditing(i);
    setEditText(values[i] ?? '');
    setEditProblem(null);
  };

  const finishEdit = (save: boolean) => {
    if (editing === null) return;
    if (!save || editText.trim() === (values[editing] ?? '')) {
      setEditing(null);
      setEditProblem(null);
      return;
    }
    const r = renameAt(values, editing, editText, maxLen);
    if (r.ok) {
      onChange(r.next);
      setEditing(null);
      setEditProblem(null);
    } else setEditProblem(r.reason);
  };

  const remove = (i: number) => {
    const text = values[i] ?? '';
    onChange(removeAt(values, i));
    setEditing(null);
    toast(t('console.content.chips.removed', { text }), {
      action: { label: t('console.content.chips.undo'), run: () => onChange(insertAt(valuesRef.current, i, text)) },
    });
  };

  const move = (i: number, dir: -1 | 1) => {
    const next = moveItem(values, i, dir);
    onChange(next);
    if (editing === i) setEditing(i + dir >= 0 && i + dir < values.length ? i + dir : i);
  };

  const onChipKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    if (e.altKey) {
      const d = keyMoveDelta(e.key, rtl);
      if (d !== 0) {
        e.preventDefault();
        move(i, d);
      }
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      // Holding the key repeats it: only the first press removes a chip, the rest must not eat the whole list.
      if (e.repeat) return;
      remove(i);
    }
  };

  /** The edit controls for chip `i`. */
  const editRow = (i: number, v: string) => (
    <div data-path={`${path}.${i}`} className={phone ? 'w-full' : 'w-full sm:w-auto'}>
      <div
        className="flex flex-wrap items-center gap-1 rounded-2xl border border-accent bg-surface p-1 ring-[3px] ring-accent/15"
        onBlur={(e) => {
          // Leaving the whole edit row (not just moving between its buttons) saves the change.
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) finishEdit(true);
        }}
      >
        <input
          autoFocus={autoFocus}
          value={editText}
          maxLength={maxLen + 20}
          aria-label={t('console.content.chips.editing', { text: v })}
          aria-invalid={!!editProblem || editText.trim().length > maxLen || undefined}
          onChange={(e) => {
            setEditText(e.target.value);
            setEditProblem(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              finishEdit(true);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              finishEdit(false);
            }
          }}
          className={cx(inputCls, 'h-10 min-w-0 flex-1 basis-40 !rounded-xl', editProblem && '!border-danger')}
        />
        <IconButton size="md" label={t('console.content.chips.moveEarlier', { text: v })} disabled={i === 0} onClick={() => move(i, -1)}>
          <ArrowLeft className="size-4 rtl:rotate-180" />
        </IconButton>
        <IconButton
          size="md"
          label={t('console.content.chips.moveLater', { text: v })}
          disabled={i === values.length - 1}
          onClick={() => move(i, 1)}
        >
          <ArrowRight className="size-4 rtl:rotate-180" />
        </IconButton>
        <IconButton
          size="md"
          label={t('console.content.chips.remove', { text: v })}
          onClick={() => remove(i)}
          className="hover:!text-danger"
        >
          <Trash2 className="size-4" />
        </IconButton>
        <IconButton size="md" variant="soft" label={t('console.content.chips.done')} onClick={() => finishEdit(true)}>
          <Check className="size-4" />
        </IconButton>
      </div>
      <p
        role={editProblem ? 'alert' : undefined}
        className={cx('mt-1 px-1 text-[12.5px]', editProblem ? 'font-medium text-danger' : 'text-ink-3')}
      >
        {editProblem ? t(`console.content.chips.problem.${editProblem}`, { max: maxLen }) : t('console.content.chips.editHelp')}
      </p>
    </div>
  );

  const problems = values
    .map((v, i) => ({ v, i, code: issues?.[`${path}.${i}`] ?? (dupes.has(i) ? 'duplicate' : undefined) }))
    .filter((p) => p.code);

  return (
    <div data-path={path} className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <span id={`${uid}-label`} className="text-[13px] font-semibold text-ink-2">
          {label}
        </span>
        <span className={cx('text-[12px] tnum', values.length < minItems || values.length > maxItems ? 'font-bold text-danger' : 'text-ink-3')} aria-label={t('console.content.chips.counterLabel', { count: values.length, max: maxItems })}>
          {t('console.content.chips.counter', { count: values.length, max: maxItems })}
        </span>
      </div>
      {hint && <p className="-mt-1 text-[12.5px] leading-snug text-ink-3">{hint}</p>}

      <span id={hintId} className="sr-only">
        {t('console.content.chips.keyboardHelp')}
      </span>

      {values.length === 0 ? (
        <p className="rounded-xl border border-dashed border-line px-3 py-3 text-[13px] text-ink-3">{t('console.content.chips.empty')}</p>
      ) : (
        <ul id={listId} aria-labelledby={`${uid}-label`} className="flex flex-wrap gap-1.5">
          {values.map((v, i) => {
            const code = issues?.[`${path}.${i}`] ?? (dupes.has(i) ? 'duplicate' : undefined);
            if (editing === i && !phone) {
              return (
                <li key={keys[i]} className="w-full sm:w-auto">
                  {editRow(i, v)}
                </li>
              );
            }
            return (
              <li key={keys[i]} data-path={`${path}.${i}`}>
                <span
                  className={cx(
                    'inline-flex min-h-9 items-center rounded-full border text-[13.5px] font-medium transition-[background-color,border-color] duration-150 pointer-coarse:min-h-11',
                    code ? 'border-danger bg-danger-soft text-danger' : 'border-line bg-surface-2 text-ink hover:border-line-strong',
                    editing === i && 'border-accent ring-[3px] ring-accent/15',
                  )}
                >
                  <button
                    type="button"
                    onClick={() => startEdit(i)}
                    onKeyDown={(e) => onChipKey(e, i)}
                    aria-describedby={hintId}
                    aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight"
                    aria-label={code ? `${v}. ${issueText(t, code)}` : v}
                    title={t('console.content.chips.clickToEdit')}
                    className="h-full min-h-9 max-w-[min(70vw,28rem)] cursor-text truncate rounded-s-full ps-3.5 pe-1.5 text-start pointer-coarse:min-h-11"
                  >
                    {v}
                  </button>
                  <button
                    type="button"
                    onClick={() => remove(i)}
                    aria-label={t('console.content.chips.remove', { text: v })}
                    title={t('console.content.chips.remove', { text: v })}
                    className="grid size-9 shrink-0 place-items-center rounded-e-full text-ink-3 transition-colors duration-150 hover:text-danger pointer-coarse:size-11"
                  >
                    <X className="size-4" aria-hidden />
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {phone && editing !== null && editing < values.length && editRow(editing, values[editing])}

      <div className="flex gap-2">
        <input
          value={draft}
          disabled={full}
          onChange={(e) => onDraftChange(e.target.value)}
          onKeyDown={onDraftKey}
          onPaste={onPaste}
          onBlur={() => draft.trim() && commitDraft()}
          placeholder={full ? t('console.content.chips.full', { max: maxItems }) : (placeholder ?? t('console.content.chips.placeholder'))}
          aria-labelledby={`${uid}-label`}
          aria-invalid={draftDuplicate || draft.trim().length > maxLen || undefined}
          className={cx(inputCls, 'h-11 min-w-0 flex-1', (draftDuplicate || draft.trim().length > maxLen) && '!border-danger')}
          autoComplete="off"
          enterKeyHint="enter"
        />
        <IconButton variant="secondary" label={t('console.content.chips.add')} disabled={full || draft.trim().length === 0 || draftDuplicate} onClick={commitDraft} className="!size-11">
          <Plus className="size-4" />
        </IconButton>
      </div>
      <div className="min-h-4 text-[12.5px]" aria-live="polite">
        {draftDuplicate ? (
          <span className="font-medium text-danger">{t('console.content.chips.duplicate')}</span>
        ) : draft.trim().length > maxLen ? (
          <span className="font-medium text-danger">{t('console.content.chips.problem.too_long', { max: maxLen })}</span>
        ) : notice ? (
          <span className="font-medium text-warn">{notice}</span>
        ) : null}
      </div>

      {(listCode || problems.length > 0) && (
        <ul role="alert" className="flex flex-col gap-0.5 text-[12.5px] font-medium text-danger">
          {listCode && <li>{issueText(t, listCode)}</li>}
          {problems.slice(0, 3).map((p) => (
            <li key={p.i}>
              “{p.v}”: {issueText(t, p.code!)}
            </li>
          ))}
          {problems.length > 3 && <li>{t('console.content.chips.moreProblems', { count: problems.length - 3 })}</li>}
        </ul>
      )}
      {note}
    </div>
  );
}
