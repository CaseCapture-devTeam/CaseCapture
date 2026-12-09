import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { getSpecialty, useEditor } from '@/app/stores';
import { useLearning } from '@/features/learning/engine';
import { Button, IconButton, Input, cx } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { readDiagnoseProto } from '@/app/diagnoseProto';
import { pt } from '@/lib/protoText';
import { sameChip } from '@/lib/chipAlias';
import { changeReasons, changeStepStage, changeStepsStage, remakeStepsNow, undoIfLast } from '../editor/decideActions';
import { cleanReason, reasonChips } from '../planTreatments';
import { offeredWay, type StepWay } from '../stepWay';
import { StagePicker } from './StagePicker';
import { useTreatments } from './useTreatments';
import { useWayTaught } from './wayTaught';

/** The reserved place of the block: the same height whatever it says, so choosing a treatment never pushes what is under the finger. */
const BLOCK_H = 'min-h-[21.5rem]';
/** Room for two rows of reason chips (or the field a reason is typed in). */
const CHIPS_H = 'h-[6rem]';

interface Props {
  /** The treatments chosen in this pop-up session on these teeth, oldest first (their option ids). */
  chosen: readonly string[];
  /** For each of them, the teeth it gained in this session (the steps and lines the session made are about these). */
  made: Readonly<Record<string, readonly string[]>>;
  /** The teeth the pop-up is about. */
  teeth: readonly string[];
  /** Changes when the pop-up is about other teeth: what was frozen for the old ones is forgotten. */
  scopeKey: string;
}

/**
 * What a chosen treatment became, inside the pop-up of the planning chart, under its choices: "<Treatment>: <teeth> is now in your plan and your steps", the stage its step
 * goes to (a menu, the app's choice preselected) and one optional reason with the dentist's own usual reasons as one-tap chips. The block always has its place: before anything
 * is chosen it holds a quiet line, afterwards the same box holds the answer, so the choices above never move. The reason chips are worked out once for the teeth and the
 * treatment shown and kept, so a tap never reorders them; a reason typed here stays among them (and can be tapped again to take it back). Skipping the reason writes nothing.
 * With several treatments chosen in one go the block shows the last one and a small switcher steps through the others in the same place.
 *
 * When a treatment was chosen on two or more teeth at once, a two-way choice has its own reserved row: "One step for all" or "One step per tooth". The app has already made the steps
 * the way it offers first (single-tooth work per tooth, area work for all, or the way the dentist last chose for that kind of treatment); a tap re-makes only the open steps and lines
 * this session made, in one undo. The choice keeps its order while the block is shown, so a tap never moves the other button. With one step per tooth, the stage and the reason
 * apply to all the steps of the session at once (the block says how many), rather than stepping through the teeth.
 */
export function DecideBlock({ chosen, made, teeth, scopeKey }: Props) {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c);
  const view = useTreatments();
  const learned = useLearning((s) => s.items);
  const taught = useWayTaught((s) => s.taught);
  /** The order of the two ways for a treatment, fixed the first time it is shown: what is offered first stays first, whatever he taps. */
  const wayOrder = useRef(new Map<string, StepWay[]>());
  /** The treatment the dentist stepped to (valid until he chooses another: the newest choice is always shown first). */
  const [stepped, setStepped] = useState<{ scope: string; count: number; item: string } | null>(null);
  const [writing, setWriting] = useState<string | null>(null);
  const frozen = useRef(new Map<string, { chips: string[]; extra: string[] }>());
  const field = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');

  const list = view ? chosen.filter((item) => view.treatments.some((x) => x.item === item)) : [];  // a treatment taken off the teeth and chosen again starts its choice afresh (the order is fixed only while the treatment stays chosen)
  for (const k of [...wayOrder.current.keys()]) if (!list.some((item) => k === `${scopeKey}|${item}`)) wayOrder.current.delete(k);
  const shown = stepped && stepped.scope === scopeKey && stepped.count === chosen.length && list.includes(stepped.item) ? stepped.item : (list[list.length - 1] ?? null);
  const tr = view && shown ? view.treatments.find((x) => x.item === shown) : undefined;
  const key = tr ? `${scopeKey}|${tr.item}` : '';
  const typing = writing === key && !!key;

  useEffect(() => {
    if (typing) field.current?.focus({ preventScroll: true });
  }, [typing]);

  if (!c || !view || !tr) {
    return (
      <section data-decide data-decide-empty className={cx('flex items-center justify-center rounded-xl border border-dashed border-line px-4 py-3 text-center text-[13px] leading-snug text-ink-3', readDiagnoseProto() ? 'min-h-[3.5rem]' : BLOCK_H)}>
        {/* PROTOTYPE: a tooth that already has a treatment must not say "Choose a treatment above" */}
        {readDiagnoseProto() && view?.treatments.some((x) => x.teeth.some((f) => teeth.includes(f))) ? pt('Already in your plan. Tap another treatment to add one.', 'موجود في خطتك بالفعل. اضغط على علاج آخر لإضافته.') : t('cycle.decide.placeholder')}
      </section>
    );
  }

  const sp = getSpecialty(c.specialty);

  // what this session made for the treatment: the groups of the teeth it gained (all the treatment's groups when it cannot tell)
  const sessionTeeth = made[tr.item] ?? [];
  const mine = tr.groups.filter((g) => g.teeth.some((f) => sessionTeeth.includes(f)));
  const groups = mine.length ? mine : tr.groups;
  const openSteps = groups.flatMap((g) => g.steps).filter((x) => !x.closed);
  const step = openSteps[0] ?? groups.flatMap((g) => g.steps)[0];
  const lines = groups.filter((g) => g.line);
  const keys = lines.map((g) => g.key);
  const title = groups.length === 1 ? groups[0]!.label : `${tr.name}: ${groups.map((g) => g.teethText).join(', ')}`;

  // the way the steps are made: the case says it (several groups = one per tooth)
  const showWay = sessionTeeth.length >= 2 && tr.item !== 'other';
  const way: StepWay = groups.length > 1 ? 'each' : 'all';
  let order = wayOrder.current.get(key);
  if (!order) {
    const first = offeredWay(tr.item, taught);
    order = [first, first === 'all' ? 'each' : 'all'];
    if (showWay) wayOrder.current.set(key, order);
  }
  const chooseWay = (next: StepWay) => {
    if (next === way) return;
    const undo = undoIfLast();
    if (remakeStepsNow(tr.item, tr.root, sessionTeeth, next, view.ctx)) toast(t(next === 'each' ? 'cycle.decide.wayToEach' : 'cycle.decide.wayToAll'), { tone: 'ok', action: { label: t('common.undo'), run: undo } });
  };

  // the one-tap reasons: frozen the first time they are shown for these teeth and this treatment, so a tap never moves them
  const row = lines[0]?.line?.row;
  let chips = frozen.current.get(key);
  if (!chips && row) {
    chips = { chips: reasonChips({ learned, specialty: c.specialty, rowLabel: row, specialtyPlan: sp.plan, name: tr.name }), extra: [] };
    frozen.current.set(key, chips);
  }
  if (chips) for (const g of lines) for (const r of g.reasons) if (![...chips.chips, ...chips.extra].some((x) => sameChip(x, r))) chips.extra.push(r);
  const offered = chips ? [...chips.chips, ...chips.extra] : [];
  // a reason is on when every line of the session has it
  const isOn = (r: string) => lines.length > 0 && lines.every((g) => g.reasons.some((x) => sameChip(x, r)));

  const toggle = (r: string) => {
    if (isOn(r)) changeReasons(tr.item, keys, (cur) => cur.filter((x) => !sameChip(x, r)));
    else changeReasons(tr.item, keys, (cur) => (cur.some((x) => sameChip(x, r)) ? cur : [...cur, r]), r);
  };
  const add = () => {
    const r = cleanReason(text);
    if (!r) return;
    if (chips && ![...chips.chips, ...chips.extra].some((x) => sameChip(x, r))) chips.extra.push(r);
    if (!isOn(r)) changeReasons(tr.item, keys, (cur) => (cur.some((x) => sameChip(x, r)) ? cur : [...cur, r]), r);
    setText('');
    setWriting(null);
  };
  const stop = () => {
    setText('');
    setWriting(null);
  };

  const at = list.indexOf(tr.item);
  const several = list.length > 1;
  const go = (by: -1 | 1) => setStepped({ scope: scopeKey, count: chosen.length, item: list[(at + by + list.length) % list.length]! });
  // PROTOTYPE (simple pop-up): the answer is one sentence; the stage of the step and the reason are behind one optional line
  const simple = !!readDiagnoseProto();

  return (
    <section data-decide data-decide-item={tr.item} aria-live="polite" className={cx('flex flex-col gap-2 rounded-xl border border-accent/40 bg-accent-soft/30 p-3', simple ? 'min-h-[4.5rem]' : BLOCK_H)}>
      <div className="flex min-h-11 items-center gap-2">
        <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-full bg-ok-soft text-ok">
          <Check className="size-4" />
        </span>
        <p data-decide-title className={cx('min-w-0 flex-1 text-[13px] leading-snug text-ink-2', !simple && 'line-clamp-2')}>
          <bdi className="font-bold text-ink">{title}</bdi> {t(tr.item === 'other' ? 'cycle.decide.nowPlan' : 'cycle.decide.now')}
        </p>
        {/* the switcher keeps its place whether or not there is anything to switch to */}
        <div dir="ltr" role="group" aria-label={t('cycle.decide.switchLabel')} data-decide-switch className={cx('flex shrink-0 items-center', !several && (simple ? 'hidden' : 'invisible'))} aria-hidden={!several || undefined}>
          <IconButton label={t('cycle.decide.prevTreatment')} className="!size-11" onClick={() => go(-1)} tabIndex={several ? undefined : -1}>
            <ChevronLeft className="size-5" aria-hidden />
          </IconButton>
          <span className="min-w-8 text-center text-[12px] font-semibold tabular-nums text-ink-3">{t('cycle.decide.switchOf', { n: at + 1, total: list.length })}</span>
          <IconButton label={t('cycle.decide.nextTreatment')} className="!size-11" onClick={() => go(1)} tabIndex={several ? undefined : -1}>
            <ChevronRight className="size-5" aria-hidden />
          </IconButton>
        </div>
      </div>

      <Rest simple={simple} label={pt('More: which stage, and why (optional)', 'المزيد: المرحلة والسبب (اختياري)')}>
      {/* the choice keeps its place whether or not there is anything to choose (a single tooth, or "Other") */}
      <div role="group" aria-label={t('cycle.decide.wayLabel')} data-decide-way className={cx('grid min-h-11 grid-cols-2 gap-1 rounded-xl bg-surface-2 p-1', !showWay && 'invisible')} aria-hidden={!showWay || undefined}>
        {order.map((w) => (
          <button
            key={w}
            type="button"
            data-way={w}
            aria-pressed={showWay ? way === w : undefined}
            tabIndex={showWay ? undefined : -1}
            onClick={() => chooseWay(w)}
            className={cx(
              'min-h-11 rounded-lg px-2 text-[13px] font-semibold leading-tight outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-accent/50 motion-reduce:transition-none',
              way === w ? 'bg-accent text-on-accent' : 'text-ink-2 hover:bg-surface-3',
            )}
          >
            {t(w === 'all' ? 'cycle.decide.wayAll' : 'cycle.decide.wayEach')}
          </button>
        ))}
      </div>

      <div className="flex min-h-11 items-center gap-2" data-decide-stage>
        {tr.item === 'other' ? (
          <p className="text-[13px] text-ink-3">{t('cycle.decide.noStepOther')}</p>
        ) : step ? (
          <>
            <span className="shrink-0 text-[13px] text-ink-2">{t(openSteps.length > 1 ? 'cycle.decide.stepsGoMany' : 'cycle.decide.stepGoes', { count: openSteps.length })}</span>
            <StagePicker
              step={step}
              stages={view.stages}
              onPick={(id) => (openSteps.length > 1 ? changeStepsStage(openSteps.map((x) => ({ stageId: x.stageId, text: x.text })), id) : changeStepStage({ stageId: step.stageId, text: step.text }, id))}
            />
          </>
        ) : (
          <p className="text-[13px] text-ink-3">{t('cycle.decide.noStage')}</p>
        )}
      </div>

      <div className="min-h-[2.2rem] text-[12.5px] leading-snug">
        <span className="font-bold text-ink-2">{t('cycle.decide.why')}</span> <span className="text-ink-3">({t('cycle.decide.whyHint')})</span>
      </div>

      {!lines.length ? (
        <p data-decide-own className={cx('text-[13px] leading-snug text-ink-3', CHIPS_H)}>
          {t('cycle.decide.ownLine')}
        </p>
      ) : typing ? (
        <div className={cx('flex items-start gap-2', CHIPS_H)} data-decide-writing>
          <Input
            ref={field}
            data-reason-input
            value={text}
            maxLength={80}
            aria-label={t('cycle.decide.reasonPh')}
            placeholder={t('cycle.decide.reasonPh')}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                add();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                stop();
              }
            }}
            className="min-w-0 flex-1"
          />
          <Button variant="primary" onClick={add} disabled={!cleanReason(text)} data-reason-add>
            {t('cycle.decide.reasonAdd')}
          </Button>
          <Button variant="ghost" onClick={stop} data-reason-cancel>
            {t('cycle.decide.reasonCancel')}
          </Button>
        </div>
      ) : (
        <div className={cx('scroll-thin flex flex-wrap content-start gap-2 overflow-y-auto', CHIPS_H)} data-decide-reasons>
          {offered.map((r) => {
            const on = isOn(r);
            return (
              <button
                key={r}
                type="button"
                aria-pressed={on}
                data-reason={r}
                onClick={() => toggle(r)}
                className={cx(
                  'min-h-11 max-w-full rounded-full border px-3.5 text-start text-[13px] font-semibold outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-accent/50 motion-reduce:transition-none',
                  on ? 'border-accent bg-accent text-on-accent' : 'border-line bg-surface text-ink hover:bg-surface-2',
                )}
              >
                <span className="line-clamp-1 break-words">{r}</span>
              </button>
            );
          })}
          <button
            type="button"
            data-reason-write
            onClick={() => setWriting(key)}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-line bg-surface px-3.5 text-[13px] font-semibold text-ink-2 outline-none transition-colors hover:bg-surface-2 hover:text-ink focus-visible:ring-[3px] focus-visible:ring-accent/50 motion-reduce:transition-none"
          >
            <Plus className="size-4" aria-hidden />
            {t('cycle.decide.writeReason')}
          </button>
        </div>
      )}
      </Rest>
    </section>
  );
}

/**
 * PROTOTYPE (simple pop-up): the stage of the step and the reason sit behind one optional line. A component of its own (defined once, outside the block): a wrapper made anew on
 * every render would be a new kind of element each time, so everything inside it would start over (the open field, the focus, what is being typed).
 */
function Rest({ simple, label, children }: { simple: boolean; label: string; children: React.ReactNode }) {
  if (!simple) return <>{children}</>;
  return (
    <details className="rounded-xl border border-line bg-surface p-2" data-decide-more>
      <summary className="min-h-11 cursor-pointer list-none py-2.5 text-[13px] font-semibold text-ink-2">{label}</summary>
      <div className="flex flex-col gap-2">{children}</div>
    </details>
  );
}
