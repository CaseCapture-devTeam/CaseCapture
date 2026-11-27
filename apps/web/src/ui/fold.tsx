import { Children, cloneElement, isValidElement, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Check, ChevronDown } from 'lucide-react';
import { readProtoCalm } from '@/app/diagnoseProto';
import { cx } from './primitives';
import { scrollBehavior } from '@/features/motion/motion';

/**
 * The shared "fold": a header that opens and closes a body. Two families, for two different jobs:
 *
 * - {@link StepList} + {@link StepFold}: things the dentist goes through IN ORDER (the Records of a diagnosis, the parts of a plan). Numbered, with a tick once a step is done, one live summary
 *   line, a small state word, a "Next: <name>" button at the foot that closes this step, opens the next one and brings it into view, and a list that opens the first unfinished step by itself.
 * - {@link SectionFold}: INDEPENDENT sections that merely fold away (a list of findings, a ledger, advanced options). A title, a summary, an optional count, a chevron.
 *
 * Both share one header: a real `<button aria-expanded aria-controls>` inside a heading, at least 44 px tall, with the chevron (`size-5`) at the end of the line turning round when it opens (and
 * not animating when Motion is Off). Opening a section never moves its own header: nothing above it changes, and a step never closes another one by itself. Both can keep the body
 * mounted (hidden) when the caller needs what is in it to survive, or take it out of the page when that is cheap.
 */

/** `data-*` attributes a caller adds to one of the parts (the tests and the older scripts of a screen find their parts by them). */
export type DataAttrs = Record<`data-${string}`, string | number | boolean | undefined>;

/** Where a step stands: nothing done yet, started, finished. */
export type FoldState = 'todo' | 'partly' | 'done';

/** How the body of a fold lives: `lazy` (built when first opened, then only hidden), `always` (built at once, only hidden), `false` (taken out of the page when closed). */
type KeepMounted = 'lazy' | 'always' | false;

type HeadingLevel = 2 | 3 | 4 | 5 | 6;

/* ------------------------------------------------------------------ small shared pieces ------------------------------------------------------------------ */


function Heading({ level, className, attrs, headRef, children }: { level: HeadingLevel; className?: string; attrs?: DataAttrs; headRef?: (el: HTMLElement | null) => void; children: ReactNode }) {
  const Tag = `h${level}` as 'h3';
  return (
    <Tag ref={headRef} className={className} {...(attrs as Record<string, unknown>)}>
      {children}
    </Tag>
  );
}

/** The chevron at the end of every fold header: same size, same place, turns half a round when open (and stays put under reduced motion). */
export function FoldChevron({ open, className, small }: { open: boolean; className?: string; small?: boolean }) {
  // `className` gives the colour of a surface that is not the page (the dark rail, the hero); `small` is for the slim row of the hero only
  return <ChevronDown aria-hidden data-fold-chevron className={cx(small ? 'size-4' : 'size-5', 'shrink-0 transition-transform duration-150 motion-reduce:transition-none', className ?? 'text-ink-3', open && 'rotate-180')} />;
}

const ringCls = 'outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-accent/50';

/**
 * A small toggle that sits inside a line of text ("6 steps  [Show]"): the word that says what a tap does, and the same chevron as every fold header. Set `controls` to the id of the
 * thing it opens and `open` to whether it is open.
 */
export function FoldToggle({ open, controls, word, label, onClick, disabled, icon, className, ...rest }: { open: boolean; controls?: string; word: string; label?: string; onClick: () => void; disabled?: boolean; icon?: ReactNode; className?: string } & DataAttrs) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={controls}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      {...(rest as Record<string, unknown>)}
      className={cx('inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-[13px] font-semibold text-ink transition-colors hover:border-line-strong hover:bg-surface-2 disabled:opacity-50 motion-reduce:transition-none', ringCls, className)}
    >
      {icon}
      {word}
      <FoldChevron open={open} />
    </button>
  );
}

/** The round "i" button that opens a short explanation next to a figure: a 44 px target (pull it into the corner with `className`), the same ARIA as every fold. `controls` is the id of the explanation. */
export function InfoToggle({ open, controls, label, onClick, icon, className }: { open: boolean; controls: string; label: string; onClick: () => void; icon: ReactNode; className?: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-expanded={open}
      aria-controls={controls}
      onClick={onClick}
      className={cx('grid size-11 place-items-center rounded-full text-ink-3 transition-colors duration-150 hover:bg-surface-2 hover:text-ink motion-reduce:transition-none', ringCls, className)}
    >
      {icon}
    </button>
  );
}

/* ------------------------------------------------------------------ SectionFold ------------------------------------------------------------------ */

export interface SectionFoldProps {
  title: ReactNode;
  /** One live line under the title (what is inside, in words). */
  summary?: ReactNode;
  /** A small number beside the title ("Findings", 3). */
  count?: number | string;
  /** A small icon before the title. */
  icon?: ReactNode;
  /** The id of the whole section (a link can point at it) and of its body (default: made up), when something else points at them. */
  id?: string;
  bodyId?: string;
  /** `card`: a card of its own. `subtle`: a quiet line with a hairline above it, for something that is an aside. `row`: no frame of its own, for a fold that sits in a {@link SectionFoldGroup} (hairlines between the sections). `plain`: no frame at all (the caller's own surface is around it). */
  variant?: 'card' | 'row' | 'subtle' | 'plain';
  /** The heading level the title is (2 to 6); `none`: no heading around the button (a button inside a menu or a list that has its own structure). */
  level?: HeadingLevel | 'none';
  /** Controlled: the caller owns whether it is open. */
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Remember the choice on this device under this key (a plain browser preference, never sent anywhere). */
  rememberKey?: string;
  /** `always`/`lazy`: keep the body mounted but hidden once built; false (default): take it out when closed. */
  keepMounted?: KeepMounted;
  /** Always open, nothing to tap (a section that only folds on a narrow screen): the title stays a heading, the chevron goes. */
  locked?: boolean;
  /** Nothing to open right now: the header is dimmed and cannot be tapped. */
  disabled?: boolean;
  /** A word before the chevron that says what a tap does ("Show" / "Hide"). */
  toggleWord?: { open: string; closed: string };
  /** Extra classes for the header button and the body, and the classes of the title (they replace its usual ones), for a surface that has its own look (the dark side rail). */
  buttonClassName?: string;
  chevronClassName?: string;
  titleClassName?: string;
  bodyClassName?: string;
  className?: string;
  /** `data-*` attributes for the parts. */
  data?: { root?: DataAttrs; heading?: DataAttrs; button?: DataAttrs; summary?: DataAttrs; body?: DataAttrs };
  children: ReactNode;
}

function readRemembered(key: string | undefined): boolean | undefined {
  if (!key) return undefined;
  try {
    const v = localStorage.getItem(key);
    return v === '1' ? true : v === '0' ? false : undefined;
  } catch {
    return undefined;
  }
}

/** An independent section that folds away. See the file header. */
export function SectionFold({
  title,
  summary,
  count,
  icon,
  id,
  bodyId: bodyIdProp,
  variant = 'card',
  level = 3,
  open: openProp,
  defaultOpen = false,
  onOpenChange,
  rememberKey,
  keepMounted = false,
  locked,
  disabled,
  toggleWord,
  buttonClassName,
  chevronClassName,
  titleClassName,
  bodyClassName,
  className,
  data,
  children,
}: SectionFoldProps) {
  const [inner, setInner] = useState<boolean>(() => readRemembered(rememberKey) ?? defaultOpen);
  const [seen, setSeen] = useState(false);
  const open = locked || (openProp ?? inner);
  const madeId = useId();
  const bodyId = bodyIdProp ?? madeId;
  const toggle = () => {
    const next = !open;
    if (openProp === undefined) setInner(next);
    if (rememberKey) {
      try {
        localStorage.setItem(rememberKey, next ? '1' : '0');
      } catch {
        /* storage blocked: it simply starts as the default next time */
      }
    }
    setSeen(true);
    onOpenChange?.(next);
  };
  const mounted = locked || keepMounted === 'always' || (keepMounted === 'lazy' && (seen || open)) || open;
  const card = variant === 'card';
  const head = (
    <>
      {icon}
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className={cx('min-w-0 break-words', titleClassName ?? (variant === 'subtle' ? 'text-[13.5px] font-semibold text-ink-2' : 'text-[15px] font-bold text-ink'))}>{title}</span>
          {count !== undefined && <span className="tnum rounded-full bg-surface-2 px-2 py-0.5 text-[12px] font-bold text-ink-2">{count}</span>}
        </span>
        {summary && (
          <span {...(data?.summary as Record<string, unknown>)} className="mt-0.5 block break-words text-[13px] leading-snug text-ink-3">
            {summary}
          </span>
        )}
      </span>
      {toggleWord && !locked && <span className="shrink-0 text-[13px] font-semibold text-accent-text">{open ? toggleWord.open : toggleWord.closed}</span>}
      {!locked && <FoldChevron open={open} className={chevronClassName} />}
    </>
  );
  // the same header everywhere: 56 px or taller, a soft tint under the finger (a plain fold keeps the look of the surface it sits on)
  const rowCls = cx(
    'flex w-full items-center gap-3 text-start',
    variant === 'plain' ? 'min-h-11' : 'min-h-14 transition-colors hover:bg-surface-2 active:bg-surface-3 motion-reduce:transition-none',
    variant === 'plain' ? 'rounded-lg' : variant === 'row' ? 'px-4 py-2' : '-mx-2 rounded-lg px-2 py-1.5',
  );
  const header = locked ? (
    <div className={rowCls}>{head}</div>
  ) : (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={bodyId}
      onClick={toggle}
      disabled={disabled}
      {...(data?.button as Record<string, unknown>)}
      className={cx(rowCls, ringCls, disabled && 'opacity-50', buttonClassName)}
    >
      {head}
    </button>
  );
  return (
    <section
      id={id}
      data-section-fold
      data-open={open ? 'true' : 'false'}
      {...(data?.root as Record<string, unknown>)}
      className={cx(card ? 'rounded-[var(--radius)] border border-line bg-surface p-4 sm:p-5' : variant === 'subtle' ? 'border-t border-line pt-1' : '', className)}
    >
      {level === 'none' ? header : (
        <Heading level={level} className="m-0" attrs={data?.heading}>
          {header}
        </Heading>
      )}
      <div id={bodyId} hidden={!open} {...(data?.body as Record<string, unknown>)} className={cx(card ? 'mt-3' : variant === 'subtle' ? 'pt-1' : variant === 'row' ? 'px-4 pb-4 pt-1' : '', bodyClassName)}>
        {mounted && children}
      </div>
    </section>
  );
}

/** Sibling sections in a list: one card, hairlines between them (use `variant="row"` for the folds inside). A lone fold keeps its own card or its quiet line instead. */
export function SectionFoldGroup({ children, className }: { children: ReactNode; className?: string }) {
  return <div data-section-group className={cx('flex flex-col divide-y divide-line overflow-hidden rounded-[var(--radius)] border border-line bg-surface', className)}>{children}</div>;
}

/* ------------------------------------------------------------------ StepFold + StepList (the rail) ------------------------------------------------------------------ */

/**
 * How the rail line runs between two marks: `green` through finished steps, `accent` from the last finished step down to the one to do now, `dashed` (grey) after it, `plain` (grey, solid) in
 * a list that is only an order. Nothing else.
 */
export type RailSegment = 'green' | 'accent' | 'dashed' | 'plain';

/** What {@link StepList} hands to each step (do not pass it yourself). */
interface Inject {
  n: number;
  total: number;
  first: boolean;
  last: boolean;
  open: boolean;
  mounted: boolean;
  current: boolean;
  /** The line above this step's mark (from the step before) and below it (to the next one); null at the ends of the list. */
  lineAbove: RailSegment | null;
  lineBelow: RailSegment | null;
  /** The list has been on the screen already: a change from now on is something the dentist did, and is rewarded. */
  animate: boolean;
  /** An open step's header sticks to the top while its body scrolls. */
  sticky: boolean;
  surface: 'page' | 'card';
  /** A list that is not a sequence to finish (no current step, no ticks): the marks are plain numbers. */
  plain: boolean;
  next: { id: string; title: string } | null;
  onToggle: () => void;
  onNext: () => void;
  registerHead: (el: HTMLElement | null) => void;
  nextLabel: (name: string) => string;
  lastNext: { label: string } | null;
  nextData?: DataAttrs;
}

export interface StepFoldProps {
  /** Stable name of the step (used for "which is open" and for links into it). */
  id: string;
  /** The step's name. A plain string is also what the previous step's "Next: <name>" button says. */
  title: ReactNode;
  /** Say the name for the "Next" button when the title is not a plain string. */
  titleText?: string;
  /** One live line: the step's result in words. */
  summary?: ReactNode;
  state: FoldState;
  /** What `data-state` says on the mark and the step, when the screen has its own words for it (default: the state). */
  stateAttr?: string;
  /** A small word for where the step stands ("Done", "2 of 5", "Not started", "Optional"). Left out where the summary already says it. */
  stateWord?: string;
  /** An optional step: never "the current one", not counted in the progress. */
  optional?: boolean;
  /** The sentence a screen reader gets for the mark (default "Step 2 of 4, done."). */
  srStatus?: string;
  /** The accessible name of the header button, when the visible words are not enough ("Settings of Case complexity"). */
  label?: string;
  /** Something inside needs attention ("2 problems"): a red edge on the step and the words in a red pill. */
  problem?: string;
  /** Open when the list first appears (besides the first unfinished step). */
  defaultOpen?: boolean;
  /** A short name for the previous step's "Next: <name>" button (default: the title). */
  short?: string;
  /** A small explanation under the title (what the step is, in brackets), so the title itself can stay short. */
  note?: string;
  /** Buttons of the step's own that sit beside its header (never inside it): they wrap under the title on a narrow screen. */
  actions?: ReactNode;
  keepMounted?: KeepMounted;
  /** The heading level of the title (2 to 6, default 3). */
  level?: HeadingLevel;
  /** Say something else than "Next: <next step>" on this step's Next button. */
  nextLabel?: string;
  /** No Next button at the foot of this step. */
  hideNext?: boolean;
  className?: string;
  data?: { li?: DataAttrs; row?: DataAttrs; heading?: DataAttrs; button?: DataAttrs; summary?: DataAttrs; body?: DataAttrs };
  children: ReactNode;
  /** @internal filled in by {@link StepList}. */
  inject?: Inject;
}

/**
 * The geometry of the rail, in one place. On a phone the marks hang in the page gutter (the 16 px beside the content), centred on a line 2 px wide that is the first 2 px of the content
 * (the body of an open step starts 3 px in: it keeps its width to within 3 px). From `sm` the marks sit inside, the title follows them and the body is indented under it.
 * The mark's centre is 28 px below the top of its header, level with the first line of the title.
 */
const MARK_Y = 'top-7'; // 28 px
const LINE_X = 'start-4 sm:start-[17px]'; // inside a header that bleeds 16 px into the gutter on a phone: the line is the first 2 px of the content, the marks hang on it

/** One piece of the rail line (2 px wide). The green fill is a layer of its own, so a step turning finished fills the line downwards instead of swapping colours. */
function RailPiece({ seg, animate, className }: { seg: RailSegment; animate: boolean; className: string }) {
  return (
    <span aria-hidden data-rail data-seg={seg} className={cx('pointer-events-none absolute w-0.5 overflow-hidden', className, seg === 'plain' ? 'bg-line-strong' : seg === 'accent' ? 'bg-accent' : 'bg-[repeating-linear-gradient(to_bottom,var(--border-strong)_0_5px,transparent_5px_9px)]')}>
      {seg !== 'plain' && <span data-fold-fill data-on={seg === 'green' ? 'true' : 'false'} className={cx('absolute inset-0 origin-top bg-ok', animate && 'fold-fill')} />}
    </span>
  );
}

const markSize = (current: boolean) => (current ? 'size-[30px] sm:size-[34px]' : 'size-[26px] sm:size-[30px]');

/** The circle on the rail: its number, a tick once done, a dashed edge while started, filled while it is the one to do next. Opaque, so the line never shows through it. */
function StepMark({ n, state, current, stateAttr, plain, pop, onPopEnd }: { n: number; state: FoldState; current: boolean; stateAttr: string; plain?: boolean; pop: boolean; onPopEnd: () => void }) {
  const done = state === 'done' && !plain;
  return (
    <span className={cx('absolute start-0 z-10 grid size-[34px] -translate-y-1/2 place-items-center sm:size-9', MARK_Y)}>
      <span
        aria-hidden
        data-step-mark
        data-state={stateAttr}
        onAnimationEnd={onPopEnd}
        className={cx(
          'tnum grid place-items-center rounded-full border text-[13px] font-bold',
          markSize(current && !done && !plain),
          pop && 'fold-pop',
          plain && 'border-line bg-accent-soft text-accent-text',
          done && 'border-ok bg-ok-soft text-ok',
          !plain && !done && current && 'border-accent bg-accent text-on-accent',
          !plain && !done && !current && state === 'partly' && 'border-dashed border-accent bg-accent-soft text-accent-text',
          !plain && !done && !current && state === 'todo' && 'border-line-strong bg-surface text-ink-2',
        )}
      >
        {done ? <Check className="size-4" strokeWidth={3} /> : n}
      </span>
    </span>
  );
}

function NextButton({ label, onClick, attrs }: { label: string; onClick: () => void; attrs?: DataAttrs }) {
  return (
    <div className="flex pb-1 pt-3 sm:justify-end">
      {/* a plain button (not the shared Button): a step's name can be long, so the label wraps instead of running off a phone screen */}
      <button
        type="button"
        data-step-next
        {...(attrs as Record<string, unknown>)}
        onClick={onClick}
        className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-line bg-surface px-5 py-2.5 text-center text-[15px] font-semibold text-ink outline-none transition-colors hover:border-line-strong hover:bg-surface-2 focus-visible:ring-[3px] focus-visible:ring-accent/50 motion-reduce:transition-none sm:w-auto"
      >
        <span className="min-w-0">{label}</span>
        <ArrowRight className="size-4 shrink-0 rtl:rotate-180" aria-hidden />
      </button>
    </div>
  );
}

/** One numbered step. It only draws inside a {@link StepList}, which numbers it and decides what is open. */
export function StepFold(props: StepFoldProps) {
  const { t } = useTranslation();
  const { id, title, summary, state, stateAttr, stateWord, optional, srStatus, label, problem, note, actions, keepMounted = 'lazy', level = 3, nextLabel, hideNext, className, data, children, inject } = props;
  const panel = useId();
  const isDone = state === 'done' && !(inject?.plain ?? false);
  // a step that turns finished while the dentist is looking: the tick pops in (set while drawing, the way React asks for a change that follows a prop)
  const [wasDone, setWasDone] = useState(isDone);
  const [pop, setPop] = useState(false);
  if (isDone !== wasDone) {
    setWasDone(isDone);
    setPop(isDone && !!inject?.animate);
  }
  if (!inject) return null;
  const { n, total, current, lineAbove, lineBelow, animate, sticky, surface, plain, next, registerHead, lastNext } = inject;
  const open = inject.open;
  const mounted = keepMounted === 'always' || (keepMounted === 'lazy' && inject.mounted) || open;
  const done = isDone;
  const attr = stateAttr ?? state;
  const showNext = !hideNext && open && (next || lastNext);
  const nextText = nextLabel ?? (next ? inject.nextLabel(next.title) : (lastNext?.label ?? ''));

  const body = (
    <>
      {children}
      {showNext && <NextButton label={nextText} onClick={inject.onNext} attrs={inject.nextData} />}
    </>
  );

  // Open: the header is ONE line (mark, title, chevron) so it can stay at the top while the body scrolls. Closed: the whole row, with the result under the title.
  const inner = (
    <>
      <StepMark n={n} state={state} current={current} stateAttr={attr} plain={plain} pop={pop} onPopEnd={() => setPop(false)} />
      <span className="sr-only">{srStatus ?? t('fold.stepOf', { n, total, state: t(`fold.state.${state}`) })}</span>
      <span className="min-w-0 flex-1">
        <span className={cx('block break-words text-[15px] leading-[22px]', current && !plain ? 'font-bold text-ink' : done ? 'font-semibold text-ink-2' : 'font-semibold text-ink')}>{title}</span>
        <span className={open ? 'hidden' : 'block'}>
          {note && <span className="block break-words text-[12.5px] leading-snug text-ink-3">{note}</span>}
          {(stateWord || summary || problem) && (
            <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
              {problem && (
                <span data-step-problem className="shrink-0 rounded-full bg-danger-soft px-2 py-0.5 text-[12px] font-bold leading-tight text-danger">
                  {problem}
                </span>
              )}
              {stateWord && (
                <span
                  data-step-word
                  className={cx(
                    'shrink-0 rounded-full px-2 py-0.5 text-[12px] font-bold leading-tight',
                    done ? 'bg-ok-soft text-ok' : state === 'partly' ? 'bg-accent-soft text-accent-text' : optional ? 'border border-line text-ink-3' : 'bg-surface-3 text-ink-2',
                  )}
                >
                  {stateWord}
                </span>
              )}
              {summary && (
                <span {...(data?.summary as Record<string, unknown>)} className={cx('min-w-0 break-words text-[13px] leading-snug', done ? 'font-semibold text-ink' : state === 'partly' ? 'font-semibold text-accent-text' : 'text-ink-3')}>
                  {summary}
                </span>
              )}
            </span>
          )}
        </span>
      </span>
      <FoldChevron open={open} className="mt-px" />
    </>
  );

  const headPad = 'ps-[44px] pe-4 sm:ps-12 sm:pe-3';
  const rowCls = cx(
    'relative flex w-full items-start gap-3 py-[17px] text-start transition-colors motion-reduce:transition-none max-sm:rounded-none sm:rounded-xl',
    headPad,
    open ? 'min-h-14' : 'min-h-16',
    problem && 'bg-danger-soft/40',
    !problem && current && !plain ? 'bg-accent-soft/60 hover:bg-accent-soft active:bg-accent-soft' : 'hover:bg-surface-2 active:bg-surface-3',
    ringCls,
  );

  return (
    <li
      data-step-fold={id}
      data-open={open ? 'true' : 'false'}
      data-state={attr}
      data-current={current ? 'true' : 'false'}
      {...(data?.li as Record<string, unknown>)}
      className={cx('relative', className)}
    >
      <div data-open={open ? 'true' : 'false'} data-state={attr} {...(data?.row as Record<string, unknown>)}>
        {/* the header: on a phone it bleeds into the page gutter (so the marks sit there and the whole width is one touch target); open, it sticks under the bars of the page */}
        <div
          data-step-head
          className={cx(
            'relative -mx-4 pb-1.5 sm:mx-0',
            open && sticky && 'sticky top-[var(--fold-top,env(safe-area-inset-top,0px))] z-[var(--z-sticky)] shadow-[0_1px_0_var(--border)]',
            open && (surface === 'card' ? 'bg-surface' : 'bg-bg'),
          )}
        >
          {lineAbove && <RailPiece seg={lineAbove} animate={animate} className={cx('top-0 h-7', LINE_X)} />}
          {lineBelow && <RailPiece seg={lineBelow} animate={animate} className={cx('bottom-0 top-7', LINE_X)} />}
          <div className={cx(actions && 'flex flex-wrap items-center')}>
            <Heading level={level} className={cx('m-0 scroll-mt-[calc(var(--fold-top,env(safe-area-inset-top,0px))+0.5rem)]', actions ? 'min-w-0 flex-1 basis-full sm:basis-64' : 'w-full')} attrs={data?.heading} headRef={registerHead}>
              <button
                type="button"
                aria-expanded={open}
                aria-controls={panel}
                aria-label={label}
                onClick={inject.onToggle}
                {...(data?.button as Record<string, unknown>)}
                className={rowCls}
              >
                {inner}
              </button>
            </Heading>
            {actions && <div className={cx('flex shrink-0 items-center gap-1 pb-1', headPad)}>{actions}</div>}
          </div>
        </div>
        {/* Hidden, not unmounted, once opened (when `keepMounted` says so): a form keeps what was typed in it. */}
        <div id={panel} hidden={!open} {...(data?.body as Record<string, unknown>)} className="relative pb-3 ps-[3px] pt-1 sm:ps-12">
          {mounted && body}
          {lineBelow && open && <RailPiece seg={lineBelow} animate={animate} className="inset-y-0 start-0 sm:start-[17px]" />}
        </div>
      </div>
    </li>
  );
}

export interface StepListProps {
  children: ReactNode;
  /** The accessible name of the list. */
  label?: string;
  /** `page`: the steps sit on the page. `card`: they sit inside a card already (the stuck header of an open step then has the card's colour). */
  surface?: 'page' | 'card';
  /** Not a sequence to finish: plain numbers, no current step, no progress, no Next, nothing open at first (the order is all it shows). */
  plain?: boolean;
  /** A line above the list: one segment per step ("2 of 4 done"). */
  progress?: boolean;
  progressWord?: (done: number, total: number) => string;
  /** The words of a Next button, from the name of the next step. */
  nextLabel?: (name: string) => string;
  /** After the last step: a Next button of its own ("Next: Diagnosis"). */
  onLast?: { label: string; run: () => void } | null;
  /** Remember what is open on this device under this key. Without it, the list opens its first unfinished step each time it appears. */
  rememberKey?: string;
  /** Something led into this step (a link): it opens now and is brought into view, without being remembered. A new `n` asks again. */
  request?: { id: string; n: number | string } | null;
  /** An open step's header stays at the top while its body scrolls (default yes). Off where something around the list scrolls on its own or sits over it. */
  sticky?: boolean;
  className?: string;
  /** `data-*` attributes for the `<ol>` and for each Next button. */
  data?: DataAttrs;
  nextData?: DataAttrs;
}

function readOpenSet(key: string | undefined): Set<string> | null {
  if (!key) return null;
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    return new Set(Object.entries(raw as Record<string, unknown>).filter(([, v]) => v === true).map(([k]) => k));
  } catch {
    return null;
  }
}

function writeOpenSet(key: string, open: ReadonlySet<string>): void {
  try {
    localStorage.setItem(key, JSON.stringify(Object.fromEntries([...open].map((k) => [k, true]))));
  } catch {
    /* storage blocked: the list simply opens its first unfinished step next time */
  }
}

const isStep = (c: unknown): c is ReactElement<StepFoldProps> => isValidElement(c) && c.type === StepFold;

/** The steps to open when the list first appears: those that ask for it, and the first of the others that is not optional and not done. The only step of a list is open. */
function startingOpen(steps: readonly StepFoldProps[], plain: boolean): Set<string> {
  const start = new Set<string>();
  if (steps.length === 1) return start.add(steps[0]!.id);
  for (const s of steps) if (s.defaultOpen) start.add(s.id);
  if (plain) return start;
  const first = steps.find((s) => !s.defaultOpen && !s.optional && s.state !== 'done');
  if (first) start.add(first.id);
  return start;
}

/**
 * How far the page must scroll so a header that was `before` px from the top of the window is `after` px from it again: after a step closes, the header the finger is on stays under the finger
 * (when the header was stuck at the top and the body under it vanished, the page would otherwise jump). Zero when nothing moved.
 */
export function keepHeaderDelta(before: number, after: number): number {
  const d = after - before;
  return Math.abs(d) < 1 ? 0 : d;
}

/** The element that scrolls the page around `el` (the editor's own scroller, or the window). */
function scrollParentOf(el: HTMLElement): { scrollBy: (x: number, y: number) => void } {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if ((o === 'auto' || o === 'scroll') && p.scrollHeight > p.clientHeight) return { scrollBy: (x, y) => p.scrollBy(x, y) };
  }
  return { scrollBy: (x, y) => window.scrollBy(x, y) };
}

/** The line between step `i` and the next: green when both are finished, accent from the last finished step to the current one, dashed grey after. */
function segmentBetween(a: StepFoldProps, b: StepFoldProps, currentId: string | null, plain: boolean): RailSegment {
  if (plain) return 'plain';
  if (a.state === 'done' && b.state === 'done') return 'green';
  if (a.state === 'done' && b.id === currentId) return 'accent';
  return 'dashed';
}

/** A numbered list of {@link StepFold}s joined by a rail. See the file header. */
export function StepList({ children, label, surface = 'page', plain = false, progress, progressWord, nextLabel, onLast, rememberKey, request, sticky = true, className, data, nextData }: StepListProps) {
  const { t } = useTranslation();
  const steps = Children.toArray(children).filter(isStep);
  const props = steps.map((s) => s.props);
  const [open, setOpen] = useState<ReadonlySet<string>>(() => readOpenSet(rememberKey) ?? startingOpen(props, plain));
  // steps that were opened once: their body stays built (when they ask to) and is only hidden afterwards
  const [seen, setSeen] = useState<ReadonlySet<string>>(open);
  const heads = useRef(new Map<string, HTMLElement>());
  const [arrive, setArrive] = useState<{ id: string; focus: boolean; n: number } | null>(null);
  const touched = useRef(false);
  // the list has been drawn once: from now on a step that turns finished is a thing that happened, not a thing that was already so
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const id = window.requestAnimationFrame(() => setReady(true));
    return () => window.cancelAnimationFrame(id);
  }, []);
  // a header the finger closed stays where the finger is
  const keep = useRef<{ id: string; top: number } | null>(null);

  const mark = useCallback((id: string) => setSeen((cur) => (cur.has(id) ? cur : new Set([...cur, id]))), []);
  const toggle = (id: string) => {
    touched.current = true;
    mark(id);
    const head = heads.current.get(id);
    if (open.has(id) && head) keep.current = { id, top: head.getBoundingClientRect().top };
    setOpen((cur) => {
      const out = new Set(cur);
      if (out.has(id)) out.delete(id);
      else out.add(id);
      return out;
    });
  };
  useLayoutEffect(() => {
    const k = keep.current;
    if (!k) return;
    keep.current = null;
    const head = heads.current.get(k.id);
    if (!head) return;
    const d = keepHeaderDelta(k.top, head.getBoundingClientRect().top);
    if (d) scrollParentOf(head).scrollBy(0, d);
  });
  const go = (id: string) => {
    const i = props.findIndex((p) => p.id === id);
    const nextStep = props[i + 1];
    touched.current = true;
    if (!nextStep) {
      // after the last step: it closes and the list's own way on is taken
      setOpen((cur) => new Set([...cur].filter((x) => x !== id)));
      onLast?.run();
      return;
    }
    mark(nextStep.id);
    setOpen((cur) => {
      const out = new Set(cur);
      out.delete(id);
      out.add(nextStep.id);
      return out;
    });
    setArrive((cur) => ({ id: nextStep.id, focus: true, n: (cur?.n ?? 0) + 1 }));
  };

  // remembered only when asked, and only what the dentist himself chose
  useEffect(() => {
    if (rememberKey && touched.current) writeOpenSet(rememberKey, open);
  }, [open, rememberKey]);

  // a link led into a step: it opens now (set while drawing, the way React asks for a change that follows a prop)
  const [handled, setHandled] = useState<number | string | undefined>(undefined);
  if (request && request.n !== handled && props.some((p) => p.id === request.id)) {
    setHandled(request.n);
    mark(request.id);
    setOpen((cur) => (cur.has(request.id) ? cur : new Set([...cur, request.id])));
    setArrive((cur) => ({ id: request.id, focus: false, n: (cur?.n ?? 0) + 1 }));
  }

  // the step "Next" or a link opened: its heading comes into view (and takes the focus for Next), once it is on the page
  useEffect(() => {
    if (!arrive) return;
    const head = heads.current.get(arrive.id);
    head?.scrollIntoView?.({ block: 'start', behavior: scrollBehavior() });
    // the heading holds the button of the step: focus it without letting the browser jump to it a second time
    if (arrive.focus) head?.querySelector('button')?.focus({ preventScroll: true });
  }, [arrive]);

  const counted = props.filter((p) => !p.optional);
  const doneCount = counted.filter((p) => p.state === 'done').length;
  const currentId = plain ? null : (counted.find((p) => p.state !== 'done')?.id ?? null);
  const word = progressWord ?? ((done: number, total: number) => t('fold.progress', { done, total }));
  const nextWords = nextLabel ?? ((name: string) => t('fold.next', { name }));

  const list = (
    <ol {...(data as Record<string, unknown>)} className="flex flex-col">
      {steps.map((s, i) => {
        const p = s.props;
        const nextStep = props[i + 1];
        const prevStep = props[i - 1];
        const inject: Inject = {
          n: i + 1,
          total: steps.length,
          first: i === 0,
          last: i === steps.length - 1,
          open: open.has(p.id),
          mounted: seen.has(p.id),
          current: p.id === currentId,
          lineAbove: prevStep ? segmentBetween(prevStep, p, currentId, plain) : null,
          lineBelow: nextStep ? segmentBetween(p, nextStep, currentId, plain) : null,
          animate: ready,
          sticky,
          surface,
          plain,
          next: nextStep && !plain ? { id: nextStep.id, title: nextStep.short ?? (typeof nextStep.title === 'string' ? nextStep.title : (nextStep.titleText ?? '')) } : null,
          onToggle: () => toggle(p.id),
          onNext: () => go(p.id),
          registerHead: (el) => {
            if (el) heads.current.set(p.id, el);
            else heads.current.delete(p.id);
          },
          nextLabel: nextWords,
          lastNext: onLast && !plain ? { label: onLast.label } : null,
          nextData,
        };
        return cloneElement(s, { inject });
      })}
    </ol>
  );
  const total = counted.length;
  return (
    <div role={label ? 'group' : undefined} aria-label={label} className={cx('flex flex-col gap-3', className)}>
      {/* PROTOTYPE (calm): every part already shows its own tick, so "0 of 3 done" is a second, unexplained count */}
      {progress && !plain && total > 0 && !readProtoCalm() && (
        <div data-fold-progress className="flex items-center gap-3">
          <p className="tnum shrink-0 text-[12.5px] font-semibold text-ink-2">{word(doneCount, total)}</p>
          <div role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={doneCount} aria-label={word(doneCount, total)} className="flex min-w-16 flex-1 gap-1">
            {counted.map((p) => (
              <span key={p.id} aria-hidden data-segment={p.state === 'done' ? 'done' : p.id === currentId ? 'current' : 'todo'} className={cx('h-1.5 flex-1 rounded-full', p.state === 'done' ? 'bg-ok-fill' : p.id === currentId ? 'bg-accent' : 'bg-surface-3')} />
            ))}
          </div>
        </div>
      )}
      {list}
    </div>
  );
}
