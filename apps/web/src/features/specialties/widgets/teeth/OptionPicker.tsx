/**
 * The option picker both tooth charts share (the findings chart and the planning chart), inside the panel docked under the chart.
 *
 * Level 0 is the grid the charts always had: the specialty's main options, the rest behind "More", "Other" last. A root that has
 * sub-options shows a chevron and, when the tooth holds one of them, its short name; tapping it opens level 1 in the same place: a Back button, the breadcrumb, a first chip "Just <root>", then the sub-options. A sub-option
 * that has sub-options opens level 2. A tap on a sub-option (or on "Just <root>") only ticks or unticks that chip: the picker STAYS on
 * the level, so several sub-options can be ticked in a row (a tooth may hold siblings, never an option with its own ancestor or
 * descendant; the chart's model takes care of that). Back, Escape and Backspace go back one level (Escape on the top level is left to the
 * chart, which clears the selection). Options the owner or the dentist retired are hidden unless the tooth holds them.
 *
 * The picker holds no data: `held` is what EVERY target tooth holds (the one selected tooth, or all the selected teeth), and
 * `onToggle(id)` tells the chart which id was tapped (the chart decides between "set" and "clear" for its teeth).
 */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from 'lucide-react';
import { ancestorsOf, pathLabel, segmentLabel, type ToothOption, type ToothOptionLabels } from '@casecapture/shared';
import { Button, cx } from '@/ui/primitives';
import type { Lang } from '../schema';
import { indexOf } from './optionIds';

export const optionButton = (on: boolean, disabled?: boolean) =>
  cx(
    'flex min-h-11 items-center gap-2 rounded-lg border px-2 py-1.5 text-start text-[13px] font-semibold outline-none transition-colors',
    'focus-visible:ring-[3px] focus-visible:ring-accent/50 disabled:opacity-45',
    on ? 'border-accent bg-accent-soft text-accent-text' : 'border-line bg-surface text-ink hover:bg-surface-2',
    disabled && 'pointer-events-none',
  );

export interface OptionPickerProps {
  /** The roots of the tree this picker chooses from (findings or plan). */
  nodes: readonly ToothOption[];
  /** The chart's label snapshot, for options it holds that the tree lacks. */
  labels?: ToothOptionLabels;
  lang: Lang;
  /** Root ids shown first. */
  main: readonly string[];
  /** Root ids behind "More" (hidden until asked, open by themselves when a tooth holds one of them). */
  more?: readonly string[];
  /** A root shown alone on the last row ("Other"). */
  last?: string;
  /** The ids every target tooth holds. */
  held: readonly string[];
  /** The options cannot be applied now (no tooth selected). */
  disabled?: boolean;
  onToggle: (id: string) => void;
  /** The small picture of an option (the chart draws its own mark). */
  swatch: (id: string) => ReactNode;
  moreLabel?: string;
  fewerLabel?: string;
  /** A data attribute written on every option button (the id), for tests and tooling. */
  dataAttr?: 'data-plan-item' | 'data-apply-item';
  /** Grid columns of every group. */
  columns?: string;
  /** Called when the picker moves between levels (0 = the root grid). */
  onDepthChange?: (depth: number) => void;
}

const isInput = (el: EventTarget | null) => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || (el instanceof HTMLElement && el.isContentEditable);

export function OptionPicker({ nodes, labels, lang, main, more = [], last, held, disabled, onToggle, swatch, moreLabel, fewerLabel, dataAttr, columns = 'grid-cols-2', onDepthChange }: OptionPickerProps) {
  const { t } = useTranslation();
  const uid = useId();
  const index = useMemo(() => indexOf(nodes), [nodes]);
  const [path, setPath] = useState<string[]>([]);
  const pathRef = useRef(path);
  pathRef.current = path;
  const box = useRef<HTMLDivElement>(null);
  const refocus = useRef<string | undefined>(undefined);

  const name = (id: string) => segmentLabel(nodes, labels, id, lang);
  const labelOf = (id: string) => index.get(id)?.label[lang] || index.get(id)?.label.en || name(id);
  const holds = (id: string) => held.includes(id);
  const branchHeld = (id: string) => held.some((h) => h === id || h.startsWith(`${id}.`));
  /** Every id held somewhere under this option (not the option itself), for the chip's second line. */
  const chosenUnder = (id: string) => held.filter((h) => h.startsWith(`${id}.`));
  const visibleKids = (n: ToothOption) => (n.children ?? []).filter((k) => !k.retired || branchHeld(k.id));
  const visibleRoot = (id: string) => {
    const n = index.get(id);
    return !!n && (!n.retired || branchHeld(id));
  };

  const go = (next: string[]) => {
    setPath(next);
    onDepthChange?.(next.length);
  };
  const back = (): boolean => {
    const cur = pathRef.current;
    if (!cur.length) return false;
    refocus.current = cur[cur.length - 1];
    go(cur.slice(0, -1));
    return true;
  };
  /** Tick or untick a chip; the picker stays where it is and the chip keeps the keyboard focus. */
  const choose = (id: string) => onToggle(id);

  // Escape goes back one level before anything else sees it (the chart's own Escape and an enclosing dialog listen on the document in the
  // capture phase too); from level 0 it is left alone. Not when the focus is on something else outside the picker.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !pathRef.current.length) return;
      if (!box.current?.isConnected) return;
      const at = document.activeElement;
      if (at && at !== document.body && !box.current.contains(at)) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      back();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `back` reads the current level from a ref
  }, []);

  // Keep the keyboard where the eyes are: the first chip of the new level, or the chip that opened the level we came back from.
  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    const root = box.current;
    if (!root) return;
    if (path.length) root.querySelector<HTMLElement>('[data-level-first]')?.focus({ preventScroll: true });
    else if (refocus.current) root.querySelector<HTMLElement>(`[data-option="${refocus.current}"]`)?.focus({ preventScroll: true });
  }, [path]);

  const chipProps = (id: string) => ({ 'data-option': id, ...(dataAttr ? { [dataAttr]: id } : {}) });

  const leaf = (id: string, text: string, opts: { on: boolean; first?: boolean }) => (
    <button
      key={`${id}|${text}`}
      type="button"
      aria-pressed={opts.on}
      disabled={disabled}
      {...chipProps(id)}
      {...(opts.first ? { 'data-level-first': '' } : {})}
      onClick={() => choose(id)}
      className={optionButton(opts.on, disabled)}
    >
      {swatch(id)}
      <span className="min-w-0 leading-tight">{text}</span>
    </button>
  );

  /** A root or sub-option with sub-options: a chip that opens the next level. */
  const branch = (n: ToothOption, trail: string[], first?: boolean) => {
    const depth = ancestorsOf(n.id).length;
    const sub = chosenUnder(n.id)
      .map((u) => ancestorsOf(u).slice(depth).map(name).join(' · '))
      .join(', ');
    return (
      <button
        key={n.id}
        type="button"
        aria-pressed={branchHeld(n.id)}
        aria-describedby={`${uid}-sub`}
        disabled={disabled}
        {...chipProps(n.id)}
        {...(first ? { 'data-level-first': '' } : {})}
        onClick={() => go([...trail, n.id])}
        className={optionButton(branchHeld(n.id), disabled)}
      >
        {swatch(n.id)}
        <span className="min-w-0 flex-1 leading-tight">
          {labelOf(n.id)}
          {sub && <span className="line-clamp-2 block text-[11.5px] font-medium text-ink-3">{sub}</span>}
        </span>
        <ChevronRight className="size-4 shrink-0 text-ink-3 rtl:rotate-180" aria-hidden />
      </button>
    );
  };

  const optionAt = (id: string, trail: string[]) => {
    const n = index.get(id)!;
    return visibleKids(n).length ? branch(n, trail) : leaf(id, labelOf(id), { on: branchHeld(id) });
  };

  const [showMore, setShowMore] = useState(() => more.some((i) => branchHeld(i) && i !== 'other'));
  const orphans = held.filter((h) => !index.has(h));

  const onBackspace = (e: ReactKeyboardEvent<HTMLElement>) => {
    if (e.key === 'Backspace' && !isInput(e.target) && back()) e.preventDefault();
  };

  // ---- a deeper level
  const parentId = path[path.length - 1];
  if (parentId) {
    const parent = index.get(parentId);
    const kids = parent ? visibleKids(parent) : [];
    const crumbs = path.map((id) => ({ id, text: labelOf(id) }));
    return (
      <div ref={box} data-picker-depth={path.length} className="flex flex-col gap-3" onKeyDown={onBackspace}>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Button variant="ghost" size="sm" className="min-h-11" icon={<ChevronLeft className="size-4 rtl:rotate-180" />} onClick={() => back()} data-level-first="" aria-label={t('toothOptions.backTo')}>
            {t('toothOptions.back')}
          </Button>
          <nav aria-label={t('toothOptions.breadcrumb', { name: crumbs[0]?.text })} className="min-w-0 flex-1">
            <ol className="flex flex-wrap items-center gap-1 text-[13px] font-bold text-ink">
              {crumbs.map((c, i) => (
                <li key={c.id} className="flex items-center gap-1" {...(i === crumbs.length - 1 ? { 'aria-current': 'location' as const } : {})}>
                  {i > 0 && <ChevronRight className="size-3.5 text-ink-3 rtl:rotate-180" aria-hidden />}
                  {c.text}
                </li>
              ))}
            </ol>
          </nav>
        </div>
        <div className={cx('grid gap-1.5', columns)} role="group" aria-label={t('toothOptions.levelHint', { name: crumbs[crumbs.length - 1]?.text })}>
          {leaf(parentId, t('toothOptions.justThis', { name: crumbs[crumbs.length - 1]?.text }), { on: holds(parentId) })}
          {kids.map((k) => (visibleKids(k).length ? branch(k, path) : leaf(k.id, labelOf(k.id), { on: branchHeld(k.id) })))}
        </div>
      </div>
    );
  }

  // ---- level 0
  const shownMain = main.filter(visibleRoot);
  const rest = more.filter((i) => i !== last && visibleRoot(i));
  return (
    <div ref={box} data-picker-depth={0} className="flex flex-col gap-3">
      <span id={`${uid}-sub`} hidden>
        {t('toothOptions.subHint')}
      </span>
      <div className={cx('grid gap-1.5', columns)}>{shownMain.map((id) => optionAt(id, []))}</div>
      {rest.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <Button variant="ghost" size="sm" aria-expanded={showMore} icon={showMore ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />} onClick={() => setShowMore((v) => !v)} className="min-h-11 self-start">
            {showMore ? fewerLabel : moreLabel}
          </Button>
          {showMore && <div className={cx('grid gap-1.5', columns)}>{rest.map((id) => optionAt(id, []))}</div>}
        </div>
      )}
      {last && visibleRoot(last) && <div className={cx('grid gap-1.5', columns)}>{optionAt(last, [])}</div>}
      {orphans.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <p className="text-[12px] font-semibold text-ink-3">{t('toothOptions.orphan')}</p>
          <div className={cx('grid gap-1.5', columns)}>
            {orphans.map((id) => (
              <button key={id} type="button" aria-pressed disabled={disabled} {...chipProps(id)} onClick={() => choose(id)} className={optionButton(true, disabled)} aria-label={t('toothOptions.orphanAria', { name: pathLabel(nodes, labels, id, lang) })}>
                {swatch(id)}
                <span className="min-w-0 leading-tight">{pathLabel(nodes, labels, id, lang)}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
