import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Circle, X } from 'lucide-react';
import { Button, cx } from '@/ui/primitives';
import { Dialog } from '@/ui/overlays';
import { readProtoCalm } from '@/app/diagnoseProto';
import { STEP_FOR_WHOLE, markKey, type StepView } from '../journey';
import type { CoverageRow } from './coverage';
import { ProblemMark } from './ProblemDot';
import { guessProblem, problemRows, suggestProblems, type Guess, type ProblemOrder, type StepLink, type StepLinks } from './stepLinks';

/**
 * "Which problem is this step for?", the parts every screen shares. The quiet line under a step (`ForLine`: "for ● Upper crowding"), the box that asks about a step nobody linked
 * (`LinkAsk`: "Link to a problem? ● Increased overjet" with Link / Pick another / Not now) and the window of the step's "…" menu (`LinkDialog`). The editor's Track, the By problem
 * cards and the team page all draw them from one `StepForCtx`: the team page passes none of the actions, so there it is a line to read.
 */

/** What a step's row needs to say which problem it is for. */
export interface StepForCtx {
  links: StepLinks;
  /** The problems (never findings), in the problem list's order. */
  rows: readonly CoverageRow[];
  order: ProblemOrder;
  /** The problem's words in the language in use. */
  nameOf: (key: string) => string;
  /** Prints a stored step name in the language in use (the guess compares both). */
  say: (text: string) => string;
  /** Present only where the dentist may change links (his own case). */
  actions?: {
    /** Say these problems (point keys, or `['*']`); `null` takes what he said away. */
    set: (stageId: string, text: string, keys: readonly string[] | null) => void;
    /** "Not now": the step is not asked about again. */
    notNow: (stageId: string, text: string) => void;
    /** Open the window of the step's "…" menu. */
    open: (stageId: string, text: string) => void;
  };
  /** The unlinked steps that show their asking box (`<stageId>|<key>`); every other unlinked step has a quiet "Link to a problem" line. */
  boxes: ReadonlySet<string>;
}

export const StepForContext = createContext<StepForCtx | null>(null);
export const useStepFor = (): StepForCtx | null => useContext(StepForContext);

/** The most unlinked steps that ask with their box at once: a case full of hand-typed steps stays calm, the others keep a quiet "Link to a problem" line. */
const BOXES_MAX = 3;

/** The words of the problems a link names, each with its dot, in the problem list's order. */
function Names({ keys, ctx }: { keys: readonly string[]; ctx: Pick<StepForCtx, 'order' | 'nameOf'> }) {
  return (
    <>
      {keys.map((k) => (
        <span key={k} data-step-for-problem={k} className="inline-flex min-w-0 items-center gap-1.5">
          <ProblemMark k={k} order={ctx.order} name={ctx.nameOf(k)} />
          <bdi className="min-w-0 break-words font-semibold text-ink-2">{ctx.nameOf(k)}</bdi>
        </span>
      ))}
    </>
  );
}

/** "for ● Upper crowding ● Increased overjet", or "for the whole treatment". Nothing for a step with no link. */
export function ForLine({ link, ctx, className }: { link: StepLink | undefined; ctx: Pick<StepForCtx, 'order' | 'nameOf'>; className?: string }) {
  const { t } = useTranslation();
  if (!link) return null;
  const whole = link.keys.includes(STEP_FOR_WHOLE);
  return (
    <p data-step-for={whole ? 'whole' : link.source} className={cx('flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-[12.5px] leading-snug text-ink-3', className)}>
      {whole ? (
        <span>{t('stepFor.whole')}</span>
      ) : (
        <>
          <span>{t('stepFor.for')}</span>
          <Names keys={link.keys} ctx={ctx} />
        </>
      )}
    </p>
  );
}

/**
 * The choices of a problem list: every problem with its dot, then "The whole treatment". `picked` marks what is chosen (a tick); a tap calls `onPick`. With `suggested` (problems, best first) the
 * list has three groups: "Suggested" at the top (the problems whose treatments or words fit the step), then the other problems, then the whole treatment. Without it, one list.
 */
function ProblemChoices({ ctx, picked, onPick, label, suggested }: { ctx: Pick<StepForCtx, 'rows' | 'order' | 'nameOf'>; picked: ReadonlySet<string>; onPick: (key: string) => void; label: string; suggested?: readonly string[] }) {
  const { t } = useTranslation();
  const row = (key: string, text: string, dot: ReactNode) => {
    const on = picked.has(key);
    return (
      <li key={key}>
        <button
          type="button"
          data-chip-action
          data-for-choice={key}
          aria-pressed={on}
          onClick={() => onPick(key)}
          className={cx(
            'flex min-h-11 w-full items-center gap-3 rounded-xl border px-3 py-2 text-start text-[14px] font-semibold outline-none transition-colors duration-150 motion-reduce:transition-none focus-visible:ring-[3px] focus-visible:ring-accent/50',
            on ? 'border-accent bg-accent-soft text-ink' : 'border-line bg-surface text-ink hover:bg-surface-2',
          )}
        >
          {dot}
          <bdi className="min-w-0 flex-1 break-words">{text}</bdi>
          {on && <Check className="size-4 shrink-0 text-accent-text" aria-hidden />}
        </button>
      </li>
    );
  };
  const problem = (r: CoverageRow) => row(r.key, ctx.nameOf(r.key), <ProblemMark k={r.key} order={ctx.order} name={ctx.nameOf(r.key)} className="size-3" />);
  const whole = row(STEP_FOR_WHOLE, t('stepFor.wholeChoice'), <Circle aria-hidden className="size-3 shrink-0 text-ink-3" />);
  const top = (suggested ?? []).flatMap((k) => ctx.rows.filter((r) => r.key === k));
  if (!top.length) {
    return (
      <ul aria-label={label} className="flex flex-col gap-1.5">
        {ctx.rows.map(problem)}
        {whole}
      </ul>
    );
  }
  const rest = ctx.rows.filter((r) => !top.includes(r));
  const group = (id: string, heading: string, items: ReactNode) => (
    <section key={id} data-for-group={id} aria-label={heading} className="flex flex-col gap-1.5">
      <h4 className="px-1 text-[12px] font-bold uppercase tracking-wide text-ink-3 rtl:normal-case rtl:tracking-normal">{heading}</h4>
      <ul className="flex flex-col gap-1.5">{items}</ul>
    </section>
  );
  return (
    <div aria-label={label} className="flex flex-col gap-3">
      {group('suggested', t('stepFor.suggested'), top.map(problem))}
      {rest.length > 0 && group('all', t('stepFor.otherProblems'), rest.map(problem))}
      {group('whole', t('stepFor.wholeHeading'), whole)}
    </div>
  );
}

/** The box that asks about a step nobody linked: the app's best guess with Link, Pick another (the whole list opens in the box) and Not now (also the small x). */
function LinkAsk({ step, stageId, ctx, className }: { step: Pick<StepView, 'text' | 'teeth'>; stageId: string; ctx: StepForCtx & Required<Pick<StepForCtx, 'actions'>>; className?: string }) {
  const { t } = useTranslation();
  const [picking, setPicking] = useState(false);
  const guess: Guess | null = useMemo(() => guessProblem(step, ctx.rows, ctx.say), [step, ctx.rows, ctx.say]);
  const suggested = useMemo(() => suggestProblems(step, ctx.rows, ctx.say), [step, ctx.rows, ctx.say]);
  const { actions } = ctx;
  const stepName = ctx.say(step.text);
  const notNow = () => actions.notNow(stageId, step.text);
  return (
    <div data-chip-action data-link-ask role="group" aria-label={t('stepFor.askAria', { step: stepName })} className={cx('flex flex-col gap-2 rounded-xl border border-dashed border-accent/60 bg-surface px-3 py-2.5', className)}>
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 text-[13px] font-semibold text-ink-2">{picking ? t('stepFor.thisStepIsFor') : t('stepFor.ask')}</p>
        <button
          type="button"
          data-chip-action
          data-link-ask-close
          aria-label={t('stepFor.close')}
          title={t('stepFor.close')}
          onClick={notNow}
          className="-me-1 -mt-1 grid size-8 shrink-0 pointer-coarse:-my-2 place-items-center rounded-full text-ink-3 outline-none hover:bg-surface-2 hover:text-ink focus-visible:ring-[3px] focus-visible:ring-accent/40 pointer-coarse:size-11"
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>
      {guess && !picking && (
        <p data-link-guess={guess.key} className="inline-flex w-fit max-w-full items-center gap-2 rounded-full bg-surface-2 px-3 py-1 text-[13px] font-semibold text-ink">
          <ProblemMark k={guess.key} order={ctx.order} name={ctx.nameOf(guess.key)} />
          <bdi className="min-w-0 break-words">{ctx.nameOf(guess.key)}</bdi>
        </p>
      )}
      {picking ? (
        <ProblemChoices ctx={ctx} picked={new Set(guess ? [guess.key] : [])} suggested={suggested} label={t('stepFor.thisStepIsFor')} onPick={(key) => actions.set(stageId, step.text, [key])} />
      ) : (
        <div className="flex flex-wrap gap-2">
          {guess && (
            <Button size="sm" variant="primary" data-chip-action data-link-yes aria-label={t('stepFor.linkAria', { step: stepName, problem: ctx.nameOf(guess.key) })} onClick={() => actions.set(stageId, step.text, [guess.key])}>
              {t('stepFor.link')}
            </Button>
          )}
          <Button size="sm" variant="secondary" data-chip-action data-link-pick onClick={() => setPicking(true)}>
            {guess ? t('stepFor.pickAnother') : t('stepFor.pickProblem')}
          </Button>
          <Button size="sm" variant="secondary" data-chip-action data-link-not-now onClick={notNow}>
            {t('stepFor.notNow')}
          </Button>
        </div>
      )}
    </div>
  );
}

/**
 * What goes under a step's name: the "for" line when it is linked; when it is not, the asking box (editor, an open step, not told "Not now", while the case has problems) or, past the
 * first few boxes, a quiet "Link to a problem" line. Nothing at all when there is nothing to say (no problems yet, a ticked step, "Not now").
 */
export function StepForRow({ stageId, step }: { stageId: string; step: StepView }) {
  const { t } = useTranslation();
  const ctx = useStepFor();
  if (!ctx) return null;
  const key = markKey(stageId, step.text);
  const link = ctx.links.get(key);
  // inside a Track row's card: the line sits under the step's name (aligned with it), the box spans the card
  if (link) return <ForLine link={link} ctx={ctx} className="pb-2 ps-[3.25rem] pe-3" />;
  const { actions } = ctx;
  if (!actions || !ctx.rows.length || step.status !== 'planned' || step.forKeys?.length === 0) return null;
  // PROTOTYPE (simple Track): no box and no line under each step; ONE "Review links" line at the top of Track does it for all (see LinkReview.tsx). The step's "…" menu still has "Link to a problem".
  if (readProtoCalm()) return null;
  if (ctx.boxes.has(key)) return <LinkAsk step={step} stageId={stageId} ctx={{ ...ctx, actions }} className="mx-2 mb-2" />;
  return (
    <button
      type="button"
      data-chip-action
      data-link-quiet
      onClick={() => actions.open(stageId, step.text)}
      className="ms-10 inline-flex min-h-8 items-center rounded-lg px-1 text-[12.5px] font-semibold text-accent-text outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-accent/40 pointer-coarse:min-h-11"
    >
      {t('stepFor.menu')}
    </button>
  );
}

/**
 * The window of a step's "…" menu line "Link to a problem": every problem with its dot, "The whole treatment" last. A tap adds a problem or takes it off (one change, undoable); the whole
 * treatment stands alone. Problems the plan already linked show as chosen too; what is chosen here is what the dentist said, and it wins over the plan.
 */
export function LinkDialog({ target, onClose, ctx }: { target: { stageId: string; text: string } | null; onClose: () => void; ctx: StepForCtx & Required<Pick<StepForCtx, 'actions'>> }) {
  const { t } = useTranslation();
  const link = target ? ctx.links.get(markKey(target.stageId, target.text)) : undefined;
  const keys = link?.keys ?? [];
  const onPick = (key: string) => {
    if (!target) return;
    const next = key === STEP_FOR_WHOLE ? (keys.includes(STEP_FOR_WHOLE) ? [] : [STEP_FOR_WHOLE]) : keys.includes(key) ? keys.filter((k) => k !== key) : [...keys.filter((k) => k !== STEP_FOR_WHOLE), key];
    // nothing chosen any more: what he said is taken away (the plan's own link, if there is one, shows again)
    ctx.actions.set(target.stageId, target.text, next.length ? next : null);
  };
  // the problems whose treatments or words fit the step go first (the ones already linked stay ticked wherever they are)
  const suggested = useMemo(() => (target ? suggestProblems({ text: target.text }, ctx.rows, ctx.say) : []), [target, ctx.rows, ctx.say]);
  const from = link && link.source !== 'stored' ? t(link.source === 'plan' ? 'stepFor.fromPlan' : 'stepFor.fromChart') : '';
  return (
    <Dialog
      open={target !== null}
      onOpenChange={(o) => !o && onClose()}
      title={t('stepFor.menuTitle')}
      description={target ? <bdi>{ctx.say(target.text)}</bdi> : undefined}
      size="sm"
      footer={
        <Button variant="primary" data-link-done onClick={onClose}>
          {t('stepFor.menuDone')}
        </Button>
      }
    >
      <div data-link-dialog className="flex flex-col gap-3 pt-1">
        {ctx.rows.length === 0 ? (
          <p className="text-[13.5px] text-ink-3">{t('stepFor.menuNone')}</p>
        ) : (
          <>
            <p className="text-[13px] text-ink-3">{t('stepFor.menuHint')}</p>
            <ProblemChoices ctx={ctx} picked={new Set(keys)} onPick={onPick} suggested={suggested} label={t('stepFor.menuTitle')} />
            {from && <p className="text-[12.5px] text-ink-3">{from}</p>}
          </>
        )}
      </div>
    </Dialog>
  );
}

/** The problems of a case's coverage, ready for a `StepForCtx`: the problem rows and the names in the language in use. */
export function namesOf(rows: readonly CoverageRow[], say: (text: string) => string): { rows: CoverageRow[]; nameOf: (key: string) => string } {
  const problems = problemRows(rows);
  const names = new Map<string, string>();
  for (const r of problems) {
    // a tooth problem reads "Rotated tooth 12, 32" here (the colon is for the problem list)
    const name = r.teeth.length ? say(r.text).replace(/:s([^:]*)$/, ' $1') : say(r.text);
    names.set(r.key, name);
    for (const k of r.alsoKeys ?? []) if (!names.has(k)) names.set(k, name);
  }
  return { rows: problems, nameOf: (key) => names.get(key) ?? '' };
}

/** Which unlinked steps ask with their box: the first few open steps (in journey order) that no problem is known for and that were not told "Not now". */
export function askingBoxes(view: { stages: ReadonlyArray<{ id: string; steps: readonly StepView[] }> }, links: StepLinks): Set<string> {
  const out = new Set<string>();
  for (const stage of view.stages) {
    for (const step of stage.steps) {
      const key = markKey(stage.id, step.text);
      if (out.size < BOXES_MAX && !links.has(key) && step.status === 'planned' && step.forKeys?.length !== 0) out.add(key);
    }
  }
  return out;
}
