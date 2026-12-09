import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Plus } from 'lucide-react';
import { getSpecialty, useEditor } from '@/app/stores';
import { justifyKey, type CaseRecord } from '@/domain/types';
import { useLearning } from '@/features/learning/engine';
import { sameChip } from '@/lib/chipAlias';
import { Button, Input, cx } from '@/ui/primitives';
import { readProtoCalm } from '@/app/diagnoseProto';
import { pt } from '@/lib/protoText';
import { deriveJourney, type StageView } from '../journey';
import { splitReasons } from '../justifyText';
import { cleanReason, reasonChips } from '../planTreatments';
import { isClosed } from '../planSteps';
import { itemsOfAny } from '../problemPlans';
import { useEditorWords } from '../editor/useEditorWords';
import type { TreatmentStep } from '../planDecide';
import type { CoverageRow } from './coverage';
import { StagePicker } from './StagePicker';
import { useCycleView } from './useCycleView';
import { changeOtherReasonsNow, changeOtherStageNow, chooseOtherNow, removeOtherAsk, targetOf, type OtherTarget } from './otherPlanActions';
import { allPlanItems, findStep, samePick, suggestForMany, type OtherPick } from './otherPlan';
import { useOtherAsk } from './useOtherAsk';
import { ProblemPicker } from './ProblemPicker';
import { readingText, sourceLine } from './sourceLine';
import { parseOrthoGrowth } from '../orthoGrowth';
import type { Growth } from './problemTreatments';
import { ProblemPopup } from '@/features/specialties/widgets/teeth/ToothPopup';
import { ToothStoryView } from '@/features/specialties/widgets/teeth/ToothStoryView';
import { toothState, type ToothJourneyEntry } from '../toothJourney';
import { chipKey } from '@/lib/chipAlias';
import { pathLabel } from '@casecapture/shared';
import { useToothTree } from '@/features/specialties/widgets/teeth/options.store';
import { useCaseTeeth } from '../editor/StepTeeth';
import { TeethAsk } from './TeethAsk';
import { chooseToothItemNow, removeToothItemNow } from './toothForProblem';
import { toast } from '@/ui/overlays';
import { undoIfLast } from '../editor/decideActions';

/**
 * "Choose a treatment" for the problems that are not tied to a tooth: the tooth pop-up itself (`ProblemPopup`, a bottom sheet on a phone, a dialog from the tablet width) with the very same
 * choices (`OptionPicker` in problem mode, see `ProblemPicker.tsx`): a box with what was found, planned and the steps, "On this problem", "You use most", search, "Browse all by specialty" and
 * "Add your own" sit in the top part; tapping one writes it at once (its line in the
 * plan, its step, the link to the problem) and keeps the pop-up open for a second one. The bottom part, of a size of its own, holds the answer for what was chosen: the stage of its step
 * and one optional reason. Both parts keep their size whatever is chosen, so nothing moves under the finger. With several problems ticked together (select mode) the same pop-up links
 * a treatment to every one of them and writes its line, reason and step once.
 */
export function OtherPlanDialog() {
  const ids = useOtherAsk((s) => s.ids);
  const close = useOtherAsk((s) => s.close);
  const view = useCycleView();
  const rows = useMemo(() => (ids && view ? ids.map((id) => view.coverage.rows.find((r) => r.id === id)).filter((r): r is CoverageRow => !!r) : []), [ids, view]);
  // the pop-up is about the problems it was opened for, even when one of them is gone (a reading back in its norm) in the meantime
  const frozen = useRef<CoverageRow[]>([]);
  if (ids && rows.length === ids.length) frozen.current = rows;
  if (!ids) return null;
  return <Body key={ids.join('\n')} rows={frozen.current.length ? frozen.current : rows} onClose={close} />;
}

const chip = 'inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-full border px-3.5 text-start text-[13px] font-semibold outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-accent/50 motion-reduce:transition-none';

/** A chip that opens a field to write your own (a treatment, or a reason). */
function WriteOwn({ label, placeholder, add, cancel, onAdd, writing, setWriting, mark }: { label: string; placeholder: string; add: string; cancel: string; onAdd: (text: string) => void; writing: boolean; setWriting: (on: boolean) => void; mark: string }) {
  const [text, setText] = useState('');
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (writing) field.current?.focus({ preventScroll: true });
  }, [writing]);
  const stop = () => {
    setText('');
    setWriting(false);
  };
  const commit = () => {
    const v = cleanReason(text);
    if (!v) return;
    onAdd(v);
    stop();
  };
  if (!writing) {
    return (
      <button type="button" data-write={mark} onClick={() => setWriting(true)} className={cx(chip, 'border-line bg-surface text-ink-2 hover:bg-surface-2 hover:text-ink')}>
        <Plus className="size-4" aria-hidden />
        {label}
      </button>
    );
  }
  return (
    <div className="flex w-full items-start gap-2" data-writing={mark}>
      <Input
        ref={field}
        value={text}
        maxLength={80}
        aria-label={placeholder}
        placeholder={placeholder}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            stop();
          }
        }}
        className="min-w-0 flex-1"
      />
      <Button variant="primary" onClick={commit} disabled={!cleanReason(text)} data-write-add>
        {add}
      </Button>
      <Button variant="ghost" onClick={stop}>
        {cancel}
      </Button>
    </div>
  );
}

/** The reasons of one chosen treatment: its usual reasons as one-tap chips (worked out once, so a tap never reorders them), a reason you write stays among them. */
function Reasons({ c, pick, targets }: { c: CaseRecord; pick: OtherPick; targets: readonly OtherTarget[] }) {
  const { t } = useTranslation();
  const sp = getSpecialty(c.specialty);
  const learned = useLearning((s) => s.items);
  const frozen = useRef<string[] | null>(null);
  const [writing, setWriting] = useState(false);
  frozen.current ??= reasonChips({ learned, specialty: c.specialty, rowLabel: pick.row, specialtyPlan: sp.plan, name: pick.value });
  const row = c.plan.find((r) => sameChip(r.label, pick.row));
  const value = row?.values.find((v) => sameChip(v, pick.value));
  const now = row && value ? splitReasons(c.justify[justifyKey(row.label, value)] ?? '') : [];
  for (const r of now) if (!frozen.current.some((x) => sameChip(x, r))) frozen.current.push(r);
  void targets;
  const toggle = (r: string) => {
    if (now.some((x) => sameChip(x, r))) changeOtherReasonsNow(pick, (cur) => cur.filter((x) => !sameChip(x, r)));
    else changeOtherReasonsNow(pick, (cur) => (cur.some((x) => sameChip(x, r)) ? cur : [...cur, r]), r);
  };
  return (
    <div className={cx('flex flex-wrap gap-2', readProtoCalm() && '[&_button]:min-h-9 [&_button]:px-3 [&_button]:py-1 [&_button]:text-[13px] pointer-coarse:[&_button]:min-h-11')} data-decide-reasons>
      {!writing &&
        frozen.current.map((r) => {
          const on = now.some((x) => sameChip(x, r));
          return (
            <button key={r} type="button" aria-pressed={on} data-reason={r} onClick={() => toggle(r)} className={cx(chip, on ? 'border-accent bg-accent text-on-accent' : 'border-line bg-surface text-ink hover:bg-surface-2')}>
              <span className="line-clamp-1 break-words">{r}</span>
            </button>
          );
        })}
      <WriteOwn
        label={t('cycle.decide.writeReason')}
        placeholder={t('cycle.decide.reasonPh')}
        add={t('cycle.decide.reasonAdd')}
        cancel={t('cycle.decide.reasonCancel')}
        mark="reason"
        writing={writing}
        setWriting={setWriting}
        onAdd={(r) => {
          if (!frozen.current!.some((x) => sameChip(x, r))) frozen.current!.push(r);
          if (!now.some((x) => sameChip(x, r))) changeOtherReasonsNow(pick, (cur) => (cur.some((x) => sameChip(x, r)) ? cur : [...cur, r]), r);
        }}
      />
    </div>
  );
}

function Body({ rows, onClose }: { rows: readonly CoverageRow[]; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const { say } = useEditorWords();
  const lang = i18n.language.startsWith('ar') ? 'ar' : 'en';
  const c = useEditor((s) => s.c);
  const learning = useLearning();
  const targets = useMemo(() => rows.map(targetOf), [rows]);
  const sp = c ? getSpecialty(c.specialty) : null;
  const many = rows.length > 1;
  // frozen for the time the pop-up is open: a tap must not reorder the suggestions (the choice is learned the moment it is made)
  const [formOpen, setFormOpen] = useState(false);
  // a TOOTH treatment was tapped: the pop-up asks which teeth before anything is written
  const [askTeeth, setAskTeeth] = useState<{ id: string; both: boolean } | null>(null);
  const tree = useToothTree(c?.specialty);
  const chart = useCaseTeeth(c);
  const choices = useRef<HTMLDivElement>(null);
  const onForm = useCallback((open: boolean) => {
    setFormOpen(open);
    choices.current?.scrollTo?.({ top: 0 });
  }, []);
  // What he picked before is read once, when the pop-up opens: a tap must not reorder the tiles. Only the Growing | Adult switch (his explicit answer) works the tiles out again.
  const [learned] = useState(() => ({ items: learning.items, pairs: learning.pairs }));
  const orthoLike = !!sp && ['ortho', 'aligner'].includes(sp.id.split('~')[0] ?? '');
  const growth = parseOrthoGrowth(c?.orthoGrowth)?.v;
  const suggested = useMemo(() => {
    if (!sp) return [];
    const own = suggestForMany(
      sp,
      rows.map((r) => ({ text: r.text, keys: [r.key, ...(r.alsoKeys ?? [])], ...(r.source?.from ? { detail: readingText(r.source.from) } : {}) })),
      learned,
      growth,
    );
    return own;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `rows` are those the pop-up was opened for
  }, [growth]);
  const setGrowth = (v: Growth) => useEditor.getState().update((d) => void (d.orthoGrowth = { v, at: Date.now() }));
  const stages = useMemo<StageView[]>(() => (c && sp ? deriveJourney(c, sp, { untitled: (n) => t('journey.untitled', { n }) }).stages : []), [c, sp, t]);
  if (!c || !sp) return null;

  const have = (tg: OtherTarget) => itemsOfAny(c.problemPlans, [tg.key, ...(tg.also ?? [])]);
  const countOf = (p: OtherPick) => targets.filter((tg) => have(tg).some((i) => samePick(i, p))).length;
  const chosen: Array<OtherPick & { item?: string }> = [];
  for (const tg of targets) for (const i of have(tg)) if (!chosen.some((x) => samePick(x, i))) chosen.push({ row: i.row, value: i.value, ...(i.item ? { item: i.item } : {}) });

  const toggle = (p: OtherPick) => {
    if (countOf(p) === targets.length) void removeOtherAsk(targets, p, { ...chart, lang });
    else chooseOtherNow(targets, p);
  };
  const pressed = (p: OtherPick) => countOf(p) === targets.length;
  /** A tooth treatment comes off the problems and the chart, with an Undo. */
  const removeTooth = (id: string) => {
    const undo = undoIfLast();
    if (removeToothItemNow(targets, id, { ...chart, lang })) toast(t('cycle.other.removed', { treatment: pathLabel(tree.plan, undefined, id, lang) }), { action: { label: t('common.undo'), run: undo } });
  };
  const partial = (p: OtherPick) => (many && countOf(p) > 0 && countOf(p) < targets.length ? t('cycle.other.partial', { n: countOf(p), total: targets.length }) : undefined);

  const title = many ? t('cycle.other.titleMany', { count: rows.length }) : say(rows[0]!.text);
  const stepOf = (p: OtherPick): TreatmentStep | null => {
    const item = targets.flatMap(have).find((i) => samePick(i, p));
    const at = item ? findStep(stages, item, allPlanItems(c.problemPlans)) : undefined;
    if (!item || !at) return null;
    return { stageId: at.stage.id, stageTitle: at.stage.title, stageNo: stages.findIndex((s) => s.id === at.stage.id) + 1, text: at.step.text, status: at.step.status, closed: isClosed(at.step), guess: !!item.guess, teeth: [] };
  };

  // The box at the top, like a tooth's: what was found (the problem), what is planned for it, and its steps.
  const shownProblems = rows.slice(0, 3).map((r) => say(r.text));
  const steps: ToothJourneyEntry['steps'] = [];
  for (const p of chosen) {
    const s = stepOf(p);
    if (s) steps.push({ stageId: s.stageId, stageTitle: s.stageTitle, stepKey: chipKey(s.text), stepText: s.text, status: s.status as ToothJourneyEntry['steps'][number]['status'], photos: [] });
  }
  const state = toothState(steps, chosen.length);
  const story: ToothJourneyEntry = {
    fdi: targets[0]!.key,
    findings: [...shownProblems, ...(rows.length > 3 ? [t('cycle.other.andMore', { count: rows.length - 3 })] : [])].map((text, i) => ({ id: `p${i}`, path: { en: text, ar: text }, root: `p${i}` })),
    plan: chosen.map((p) => ({ id: `${p.row}|${p.value}`, path: { en: p.value, ar: p.value }, root: p.row })),
    steps,
    state,
    auto: state,
  };

  // PROTOTYPE (guided Plan): one scroll, no box inside a box; the chosen treatment and its optional reason follow the choices, and the stage of its step is left to Track
  const calm = readProtoCalm();
  const decide = (
        <section data-other-decide aria-live="polite" className={cx(calm ? 'flex flex-col gap-3 rounded-xl border border-accent/40 bg-accent-soft/30 p-3' : 'scroll-thin flex h-[9.5rem] shrink-0 flex-col gap-3 sm:h-[12.5rem] overflow-y-auto rounded-xl border border-accent/40 bg-accent-soft/30 p-3', formOpen && 'hidden', calm && chosen.length === 0 && 'hidden')}>
          {chosen.length === 0 ? (
            <p data-other-decide-empty className="m-auto text-center text-[13px] leading-snug text-ink-3">
              {t('cycle.other.placeholder')}
            </p>
          ) : (
            chosen.map((p) => {
              const step = stepOf(p);
              return (
                <div key={`${p.row}|${p.value}`} data-decide-item={p.value} className="flex flex-col gap-2 border-b border-line/60 pb-3 last:border-0 last:pb-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full bg-ok-soft text-ok">
                      <Check className="size-3.5" />
                    </span>
                    <p className="min-w-0 text-[13px] text-ink-2">
                      <bdi className="font-bold text-ink">{p.value}</bdi> <span className="text-ink-3">· {p.row}</span>
                    </p>
                  </div>
                  {!calm && (
                  <div className="flex min-h-11 flex-wrap items-center gap-2" data-decide-stage>
                    {step ? (
                      <>
                        <span className="shrink-0 text-[13px] text-ink-2">{t('cycle.other.stepIn')}</span>
                        <StagePicker step={step} stages={stages} onPick={(id) => changeOtherStageNow(targets, p, id)} />
                      </>
                    ) : (
                      <span className="text-[13px] text-ink-3">{t('cycle.other.noStep')}</span>
                    )}
                  </div>
                  )}
                  <div className="text-[12.5px] leading-snug">
                    {calm ? <span className="font-bold text-ink-2">{pt('Why? (optional)', 'لماذا؟ (اختياري)')}</span> : <><span className="font-bold text-ink-2">{t('cycle.decide.why')}</span> <span className="text-ink-3">({t('cycle.decide.whyHint')})</span></>}
                  </div>
                  <Reasons c={c} pick={p} targets={targets} />
                </div>
              );
            })
          )}
        </section>
  );

  return (
    <ProblemPopup
      onClose={onClose}
      compact={!!askTeeth}
      onEscape={askTeeth ? () => setAskTeeth(null) : undefined}
      title={<bdi>{title}</bdi>}
      description={many ? t('cycle.other.hintMany', { count: rows.length }) : <span data-other-source>{sourceLine(t, rows[0]!)}</span>}
      body={
        askTeeth ? (
          <TeethAsk
            name={pathLabel(tree.plan, undefined, askTeeth.id, lang)}
            both={askTeeth.both}
            system={chart.system}
            dentition={chart.dentition}
            onBack={() => setAskTeeth(null)}
            onDone={(teeth) => {
              chooseToothItemNow(targets, askTeeth.id, teeth, { ...chart, lang, untitled: (n) => t('journey.untitled', { n }) });
              setAskTeeth(null);
            }}
          />
        ) : (
        <>
        <div ref={choices} className={calm ? 'flex flex-col gap-3' : 'scroll-thin flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain pe-1'} data-other-choices>
          {/* PROTOTYPE (guided Plan): the summary box repeats what the page card already says, so it is left out */}
          {!calm && <ToothStoryView entry={story} lang={lang} keep="plan" oneLineSteps />}
          <ProblemPicker specialty={c.specialty} plan={sp.plan} suggested={suggested} many={many} total={rows.length} chosen={chosen} pressed={pressed} partial={partial} onToggle={toggle} onAskTeeth={(id, scope) => setAskTeeth({ id, both: scope === 'both' })} onRemoveTooth={removeTooth} onForm={onForm} {...(orthoLike && !calm ? { growth: { value: growth, onChange: setGrowth } } : {})} />
          {calm && decide}
        </div>

        {!calm && decide}
        </>
        )
      }
    />
  );
}
