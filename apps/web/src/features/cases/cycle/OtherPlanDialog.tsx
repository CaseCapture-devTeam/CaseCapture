import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Plus } from 'lucide-react';
import { getSpecialty, useEditor } from '@/app/stores';
import { justifyKey, type CaseRecord } from '@/domain/types';
import { useLearning } from '@/features/learning/engine';
import { sameChip } from '@/lib/chipAlias';
import { Button, Input, cx } from '@/ui/primitives';
import { Dialog } from '@/ui/overlays';
import { deriveJourney, type StageView } from '../journey';
import { splitReasons } from '../justifyText';
import { cleanReason, reasonChips } from '../planTreatments';
import { isClosed } from '../planSteps';
import { itemsOf } from '../problemPlans';
import { useEditorWords } from '../editor/useEditorWords';
import type { TreatmentStep } from '../planDecide';
import type { CoverageRow } from './coverage';
import { StagePicker } from './StagePicker';
import { useCycleView } from './useCycleView';
import { changeOtherReasonsNow, changeOtherStageNow, chooseOtherNow, removeOtherAsk, targetOf, type OtherTarget } from './otherPlanActions';
import { locateStep, samePick, suggestForMany, type OtherPick } from './otherPlan';
import { useOtherAsk } from './useOtherAsk';

/**
 * "Choose a treatment" for the problems that are not tied to a tooth, in the look of the tooth pop-up: a bottom sheet on a phone, a dialog from the tablet width. The choices
 * (Suggested for this problem first, then every treatment of the specialty's plan rows, and a way to write your own) sit in the top part; tapping one writes it at once (its line in the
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

function TreatChip({ label, hint, on, partial, badge, onClick, dataKey }: { label: string; hint?: string; on: boolean; partial?: string; badge?: { text: string; aria: string }; onClick: () => void; dataKey: string }) {
  return (
    <button type="button" data-treat={dataKey} aria-pressed={on} onClick={onClick} className={cx(chip, on ? 'border-accent bg-accent text-on-accent' : 'border-line bg-surface text-ink hover:bg-surface-2')}>
      {on && <Check className="size-4 shrink-0" aria-hidden />}
      <span className="min-w-0 break-words">
        {hint && <span className={cx('font-normal', on ? 'opacity-80' : 'text-ink-3')}>{hint} · </span>}
        <bdi>{label}</bdi>
      </span>
      {partial && <span className="shrink-0 rounded-full bg-accent-soft px-1.5 text-[11.5px] font-bold text-accent-text tnum">{partial}</span>}
      {badge && (
        <span aria-label={badge.aria} data-answers className={cx('shrink-0 rounded-full px-1.5 text-[11.5px] font-bold tnum', on ? 'bg-on-accent/20' : 'bg-surface-3 text-ink-2')}>
          {badge.text}
        </span>
      )}
    </button>
  );
}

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
    <div className="flex flex-wrap gap-2" data-decide-reasons>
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
  const { t } = useTranslation();
  const { say } = useEditorWords();
  const c = useEditor((s) => s.c);
  const learning = useLearning();
  const [writingRow, setWritingRow] = useState<string | null>(null);
  const targets = useMemo(() => rows.map(targetOf), [rows]);
  const sp = c ? getSpecialty(c.specialty) : null;
  const many = rows.length > 1;
  // frozen for the time the pop-up is open: a tap must not reorder the suggestions (the choice is learned the moment it is made)
  const [suggested] = useState(() => (c && sp ? suggestForMany(sp, rows.map((r) => r.text), { items: learning.items, pairs: learning.pairs }) : []));
  const stages = useMemo<StageView[]>(() => (c && sp ? deriveJourney(c, sp, { untitled: (n) => t('journey.untitled', { n }) }).stages : []), [c, sp, t]);
  if (!c || !sp) return null;

  const have = (tg: OtherTarget) => itemsOf(c.problemPlans, tg.key);
  const countOf = (p: OtherPick) => targets.filter((tg) => have(tg).some((i) => samePick(i, p))).length;
  const chosen: OtherPick[] = [];
  for (const tg of targets) for (const i of have(tg)) if (!chosen.some((x) => samePick(x, i))) chosen.push({ row: i.row, value: i.value });

  const toggle = (p: OtherPick) => {
    if (countOf(p) === targets.length) void removeOtherAsk(targets, p);
    else chooseOtherNow(targets, p);
  };
  const pressed = (p: OtherPick) => countOf(p) === targets.length;
  const partial = (p: OtherPick) => (many && countOf(p) > 0 && countOf(p) < targets.length ? t('cycle.other.partial', { n: countOf(p), total: targets.length }) : undefined);

  const title = many ? t('cycle.other.titleMany', { count: rows.length }) : t('cycle.other.titleOne', { text: say(rows[0]!.text) });
  const planRows = sp.plan.filter((r) => r.label.trim());
  const stepOf = (p: OtherPick): TreatmentStep | null => {
    const item = targets.flatMap(have).find((i) => samePick(i, p));
    const at = item ? locateStep(stages, item) : undefined;
    if (!item || !at) return null;
    return { stageId: at.stage.id, stageTitle: at.stage.title, stageNo: stages.findIndex((s) => s.id === at.stage.id) + 1, text: at.step.text, status: at.step.status, closed: isClosed(at.step), guess: !!item.guess, teeth: [] };
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={<bdi>{title}</bdi>}
      description={many ? t('cycle.other.hintMany', { count: rows.length }) : t('cycle.other.hintOne')}
      size="md"
      footer={
        <Button variant="primary" onClick={onClose} data-other-done className="min-h-11">
          {t('cycle.other.done')}
        </Button>
      }
    >
      <div data-other-dialog className="flex h-[min(66dvh,36rem)] flex-col gap-3 pt-1">
        <div className="scroll-thin flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pe-1" data-other-choices>
          {suggested.length > 0 && (
            <section data-other-suggested>
              <h4 className="mb-2 text-[13px] font-bold text-ink-2">{t(many ? 'cycle.other.suggestedMany' : 'cycle.other.suggested')}</h4>
              <div className="flex flex-wrap gap-2">
                {suggested.map((s) => (
                  <TreatChip
                    key={`${s.row}|${s.value}`}
                    dataKey={`${s.row}|${s.value}`}
                    label={s.value}
                    hint={s.row}
                    on={pressed(s)}
                    partial={partial(s)}
                    {...(many && s.answers > 0 ? { badge: { text: t('cycle.other.answers', { count: s.answers }), aria: t('cycle.other.answersAria', { count: s.answers, total: rows.length }) } } : {})}
                    onClick={() => toggle(s)}
                  />
                ))}
              </div>
            </section>
          )}
          {planRows.map((r) => {
            const presets = r.presets.filter((p) => p.trim() && !sameChip(p, 'None'));
            const own = chosen.filter((x) => sameChip(x.row, r.label) && !presets.some((p) => sameChip(p, x.value)));
            return (
              <section key={r.label} data-other-row={r.label}>
                <h4 className="mb-2 text-[13px] font-bold text-ink-2">{r.label}</h4>
                <div className="flex flex-wrap gap-2">
                  {presets.map((p) => (
                    <TreatChip key={p} dataKey={`${r.label}|${p}`} label={p} on={pressed({ row: r.label, value: p })} partial={partial({ row: r.label, value: p })} onClick={() => toggle({ row: r.label, value: p })} />
                  ))}
                  {own.map((x) => (
                    <TreatChip key={x.value} dataKey={`${r.label}|${x.value}`} label={x.value} on={pressed(x)} partial={partial(x)} onClick={() => toggle(x)} />
                  ))}
                  <WriteOwn
                    label={t('cycle.other.writeOwn')}
                    placeholder={t('cycle.other.ownPh')}
                    add={t('cycle.other.ownAdd')}
                    cancel={t('cycle.other.ownCancel')}
                    mark="treatment"
                    writing={writingRow === r.label}
                    setWriting={(on) => setWritingRow(on ? r.label : null)}
                    onAdd={(v) => chooseOtherNow(targets, { row: r.label, value: v })}
                  />
                </div>
              </section>
            );
          })}
        </div>

        <section data-other-decide aria-live="polite" className="scroll-thin flex h-[12.5rem] shrink-0 flex-col gap-3 overflow-y-auto rounded-xl border border-accent/40 bg-accent-soft/30 p-3">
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
                  <div className="text-[12.5px] leading-snug">
                    <span className="font-bold text-ink-2">{t('cycle.decide.why')}</span> <span className="text-ink-3">({t('cycle.decide.whyHint')})</span>
                  </div>
                  <Reasons c={c} pick={p} targets={targets} />
                </div>
              );
            })
          )}
        </section>
      </div>
    </Dialog>
  );
}
