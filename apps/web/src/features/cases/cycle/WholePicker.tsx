import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronLeft, Pencil, Plus, Search, Sparkles, UserRound } from 'lucide-react';
import { Button, Input, cx } from '@/ui/primitives';
import { WholeMark } from '@/features/specialties/widgets/teeth/WholeMark';
import { OwnItemForm } from '@/features/specialties/widgets/teeth/OwnItemForm';
import { optionButton } from '@/features/specialties/widgets/teeth/OptionPicker';
import { emptyDraft, draftOf, retireWholeItem, saveWholeItem, suggestFor, type OwnDraft, type OwnProblem } from '@/features/specialties/widgets/teeth/ownItems';
import { useToothOptions } from '@/features/specialties/widgets/teeth/mine.store';
import { wholeOf } from '@/features/specialties/widgets/toothOptionsConfig';
import { normalizeQuery } from '@/features/specialties/widgets/teeth/optionSearch';
import { samePick, type OtherPick, type RankedSuggestion } from './otherPlan';
import { markFor, searchTiles, wholeGroups, type WholeTile } from './wholeTiles';

/** Tiles a group shows before "Show n more". */
const GROUP_MAX = 6;

export interface WholePickerProps {
  /** The specialty's plan rows: the groups. */
  plan: ReadonlyArray<{ label: string; presets: readonly string[] }>;
  /** "Suggested for this problem": his own habits first, then the starter list; `answers` says how many of the ticked problems a treatment answers. */
  suggested: readonly RankedSuggestion[];
  /** Several problems are ticked together. */
  many: boolean;
  total: number;
  /** The treatments the problems hold now. */
  chosen: readonly OtherPick[];
  /** Every ticked problem holds it / only some of them do (the words "2 of 3"). */
  pressed: (p: OtherPick) => boolean;
  partial: (p: OtherPick) => string | undefined;
  onToggle: (p: OtherPick) => void;
  /** The "Add your own" form is open (the pop-up then gives it the whole height). */
  onForm?: (open: boolean) => void;
}

/**
 * The choices of "Choose a treatment" for problems that are not on a tooth, built like the tooth pop-up's picker: a search field, "Suggested for this problem" tiles, then the specialty's
 * treatments as tiles with a small mark, one group per plan row, and "Add your own" (the same form, saved to the dentist's own list for every case and shown in its plan group). A tap on a
 * tile ticks it in place (a second tap takes it off); nothing moves under the finger: the suggestions are those of the moment the pop-up opened and a group only opens when asked.
 */
export function WholePicker({ plan, suggested, many, total, chosen, pressed, partial, onToggle, onForm }: WholePickerProps) {
  const { t } = useTranslation();
  const uid = useId();
  const mine = useToothOptions((s) => s.mine);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [form, setForm] = useState<{ id?: string; name?: string } | null>(null);
  const [open, setOpen] = useState<readonly string[]>([]);
  const field = useRef<HTMLInputElement>(null);
  const addBtn = useRef<HTMLButtonElement>(null);
  const own = wholeOf(mine);
  const groups = useMemo(() => wholeGroups(plan, own, chosen), [plan, own, chosen]);
  const results = useMemo(() => searchTiles(groups, query), [groups, query]);
  useEffect(() => setActive(0), [query]);
  const formOpen = !!form;
  useEffect(() => onForm?.(formOpen), [formOpen, onForm]);

  const rows = plan.filter((r) => r.label.trim()).map((r) => r.label);

  const tile = (tl: WholeTile, o: { sub?: string; badge?: { text: string; aria: string } } = {}) => {
    const on = pressed(tl.pick);
    const part = partial(tl.pick);
    return (
      <div key={`${tl.pick.row}|${tl.pick.value}`} className="flex min-w-0 items-stretch gap-1.5">
        <button type="button" data-treat={`${tl.pick.row}|${tl.pick.value}`} aria-pressed={on} onClick={() => onToggle(tl.pick)} className={cx(optionButton(on), 'min-w-0 flex-1')}>
          <WholeMark mark={tl.mark} />
          <span className="min-w-0 flex-1 leading-tight">
            <bdi>{tl.pick.value}</bdi>
            {o.sub && <span className="line-clamp-2 block text-[11.5px] font-medium text-ink-3">{o.sub}</span>}
          </span>
          {part && <span className="shrink-0 rounded-full bg-accent-soft px-1.5 text-[11.5px] font-bold text-accent-text tnum">{part}</span>}
          {o.badge && (
            <span aria-label={o.badge.aria} data-answers className="shrink-0 rounded-full bg-surface-3 px-1.5 text-[11.5px] font-bold text-ink-2 tnum">
              {o.badge.text}
            </span>
          )}
          {on && <Check className="size-4 shrink-0" aria-hidden />}
        </button>
        {tl.own && (
          <button
            type="button"
            data-own-edit={tl.own.id}
            aria-label={t('toothOptions.own.edit', { name: tl.pick.value })}
            title={t('toothOptions.own.edit', { name: tl.pick.value })}
            onClick={() => setForm({ id: tl.own!.id })}
            className="grid min-h-11 w-11 shrink-0 place-items-center rounded-lg border border-line bg-surface text-ink-2 outline-none transition-colors hover:bg-surface-2 focus-visible:ring-[3px] focus-visible:ring-accent/50"
          >
            <Pencil className="size-4" aria-hidden />
          </button>
        )}
      </div>
    );
  };

  const heading = (icon: ReactNode, text: string) => (
    <h4 className="flex items-center gap-1.5 text-[12.5px] font-bold text-ink-2">
      {icon}
      {text}
    </h4>
  );

  // ---------------------------------------------------------------- the form level (the tooth pop-up's "Add your own", with the plan group it goes in)
  if (form) {
    const editing = form.id ? own.find((o) => o.id === form.id) : undefined;
    const rowOf = (label: string | undefined) => rows.find((r) => r.toLowerCase() === (label ?? '').toLowerCase());
    const initialRow = rowOf(editing?.row) ?? rows[rows.length - 1] ?? '';
    const leave = () => {
      setForm(null);
      requestAnimationFrame(() => (query ? field.current : addBtn.current)?.focus({ preventScroll: true }));
    };
    const save = (draft: OwnDraft, row?: string): OwnProblem | null => {
      const group = rowOf(row) ?? initialRow;
      const r = saveWholeItem(draft, group, editing?.id);
      if (!r.ok) return r.problem;
      // a new item goes onto the problems at once, like a new own item goes onto the selected teeth
      if (!editing) onToggle({ row: group, value: draft.name.trim() });
      setQuery('');
      setForm(null);
      return null;
    };
    return (
      <div data-other-form className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Button variant="ghost" size="sm" className="min-h-11" icon={<ChevronLeft className="size-4 rtl:rotate-180" />} onClick={leave} data-level-first="" aria-label={t('toothOptions.backTo')}>
            {t('toothOptions.back')}
          </Button>
          <div className="min-w-0 flex-1 text-[13px] font-bold text-ink">{t(editing ? 'toothOptions.own.editTitle' : 'toothOptions.own.title')}</div>
        </div>
        <OwnItemForm
          key={form.id ?? 'new'}
          side="plan"
          initial={editing ? draftOf(editing) : { ...emptyDraft(), ...(form.name ? { name: form.name, badge: suggestFor(form.name) } : {}) }}
          editing={!!editing}
          where={{ options: rows, initial: initialRow }}
          onSave={save}
          onCancel={leave}
          onRetire={
            editing
              ? () => {
                  retireWholeItem(editing.id);
                  leave();
                }
              : undefined
          }
        />
      </div>
    );
  }

  // ---------------------------------------------------------------- the first screen
  const every = groups.flatMap((g) => g.tiles);
  const suggestedTiles = suggested.map((s) => ({ s, tl: every.find((x) => samePick(x.pick, s)) ?? ({ pick: { row: s.row, value: s.value }, mark: markFor(s.value, Math.max(0, rows.indexOf(s.row))) } as WholeTile) }));
  const q = query.trim();
  const exact = every.some((x) => normalizeQuery(x.pick.value) === normalizeQuery(q));
  const toggleOpen = (row: string) => setOpen((cur) => (cur.includes(row) ? cur.filter((x) => x !== row) : [...cur, row]));

  return (
    <div data-other-picker className="flex flex-col gap-3">
      <div role="search" className="relative">
        <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
        <Input
          ref={field}
          type="search"
          role="combobox"
          aria-expanded={!!q}
          aria-controls={`${uid}-results`}
          aria-autocomplete="list"
          aria-activedescendant={q && results.length ? `${uid}-r${active}` : undefined}
          aria-label={t('cycle.other.searchPh')}
          placeholder={t('cycle.other.searchPh')}
          data-other-search=""
          value={query}
          autoComplete="off"
          className="ps-9"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              if (!results.length) return;
              e.preventDefault();
              setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length);
            } else if (e.key === 'Enter' && q && results[active]) {
              e.preventDefault();
              onToggle(results[active]!.pick);
            } else if (e.key === 'Escape' && query) {
              e.preventDefault();
              e.stopPropagation();
              setQuery('');
            }
          }}
        />
      </div>

      {q ? (
        <div id={`${uid}-results`} data-other-results className="flex flex-col gap-2">
          {results.length === 0 ? (
            <p role="status" data-no-match className="px-1 py-1 text-[13px] font-medium text-ink-3">
              {t('cycle.other.noMatch')}
            </p>
          ) : (
            <ul role="listbox" aria-label={t('cycle.other.resultsLabel')} className="flex flex-col gap-1">
              {results.map((r, i) => (
                <li
                  key={`${r.pick.row}|${r.pick.value}`}
                  id={`${uid}-r${i}`}
                  role="option"
                  aria-selected={i === active}
                  aria-label={`${r.pick.value}, ${r.pick.row}`}
                  data-result=""
                  data-treat={`${r.pick.row}|${r.pick.value}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseMove={() => setActive(i)}
                  onClick={() => onToggle(r.pick)}
                  className={cx('flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-2 py-1.5 text-start text-[13px] font-semibold text-ink', i === active ? 'border-accent bg-accent-soft' : 'border-line bg-surface hover:bg-surface-2')}
                >
                  <WholeMark mark={r.mark} />
                  <span className="min-w-0 flex-1 leading-tight">
                    <bdi>{r.pick.value}</bdi>
                    <span className="block text-[11.5px] font-medium text-ink-3">{r.pick.row}</span>
                  </span>
                  {pressed(r.pick) && <Check className="size-4 shrink-0 text-accent-text" aria-hidden />}
                </li>
              ))}
            </ul>
          )}
          {!exact && (
            <Button variant="ghost" size="sm" data-add-own="" icon={<Plus className="size-4" aria-hidden />} onClick={() => setForm({ name: q })} className="min-h-11 self-start">
              {t('cycle.other.addNamed', { name: q })}
            </Button>
          )}
        </div>
      ) : (
        <>
          {suggestedTiles.length > 0 && (
            <section data-other-suggested aria-label={t(many ? 'cycle.other.suggestedMany' : 'cycle.other.suggested')} className="flex flex-col gap-1.5">
              {heading(<Sparkles className="size-4 text-accent-text" aria-hidden />, t(many ? 'cycle.other.suggestedMany' : 'cycle.other.suggested'))}
              <div className="grid grid-cols-2 gap-1.5">
                {suggestedTiles.map(({ s, tl }) => tile(tl, { sub: s.row, ...(many && s.answers > 0 ? { badge: { text: t('cycle.other.answers', { count: s.answers }), aria: t('cycle.other.answersAria', { count: s.answers, total }) } } : {}) }))}
              </div>
            </section>
          )}
          {groups.map((g) => {
            const label = g.row ?? t('toothOptions.own.myOwn');
            const expanded = open.includes(label);
            const fits = g.tiles.length <= GROUP_MAX + 1;
            const shown = expanded || fits ? g.tiles : g.tiles.slice(0, GROUP_MAX);
            return (
              <section key={label} data-other-row={g.row ?? ''} {...(g.row === null ? { 'data-block': 'own' } : {})} aria-label={label} className="flex flex-col gap-1.5">
                {heading(g.row === null ? <UserRound className="size-4 text-accent-text" aria-hidden /> : null, label)}
                <div className="grid grid-cols-2 gap-1.5">{shown.map((tl) => tile(tl))}</div>
                {!fits && (
                  <Button variant="ghost" size="sm" data-group-more={label} aria-expanded={expanded} className="min-h-11 self-start" onClick={() => toggleOpen(label)}>
                    {expanded ? t('cycle.other.less') : t('cycle.other.more', { n: g.tiles.length - GROUP_MAX })}
                  </Button>
                )}
              </section>
            );
          })}
          <div>
            <Button ref={addBtn} variant="ghost" size="sm" data-add-own="" icon={<Plus className="size-4" aria-hidden />} onClick={() => setForm({})} className="min-h-11">
              {t('toothOptions.own.add')}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
