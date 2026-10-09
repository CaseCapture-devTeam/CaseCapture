import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { getSpecialty, useEditor } from '@/app/stores';
import { useLearning } from '@/features/learning/engine';
import { Button, IconButton, Input, cx } from '@/ui/primitives';
import { sameChip } from '@/lib/chipAlias';
import { changeStepStage, setReasons } from '../editor/decideActions';
import { cleanReason, reasonChips } from '../planTreatments';
import { StagePicker } from './StagePicker';
import { useTreatments } from './useTreatments';

/** The reserved place of the block: the same height whatever it says, so choosing a treatment never pushes what is under the finger. */
const BLOCK_H = 'min-h-[16.5rem]';
/** Room for two rows of reason chips (or the field a reason is typed in). */
const CHIPS_H = 'h-[6rem]';

interface Props {
  /** The treatments chosen in this pop-up session on these teeth, oldest first (their option ids). */
  chosen: readonly string[];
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
 */
export function DecideBlock({ chosen, teeth, scopeKey }: Props) {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c);
  const view = useTreatments();
  const learned = useLearning((s) => s.items);
  /** The treatment the dentist stepped to (valid until he chooses another: the newest choice is always shown first). */
  const [stepped, setStepped] = useState<{ scope: string; count: number; item: string } | null>(null);
  const [writing, setWriting] = useState<string | null>(null);
  const frozen = useRef(new Map<string, { chips: string[]; extra: string[] }>());
  const field = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');

  const list = view ? chosen.filter((item) => view.treatments.some((x) => x.item === item)) : [];
  const shown = stepped && stepped.scope === scopeKey && stepped.count === chosen.length && list.includes(stepped.item) ? stepped.item : (list[list.length - 1] ?? null);
  const tr = view && shown ? view.treatments.find((x) => x.item === shown) : undefined;
  const key = tr ? `${scopeKey}|${tr.item}|${tr.line?.row ?? ''}` : '';
  const typing = writing === key && !!key;

  useEffect(() => {
    if (typing) field.current?.focus({ preventScroll: true });
  }, [typing]);

  if (!c || !view || !tr) {
    return (
      <section data-decide data-decide-empty className={cx('flex items-center justify-center rounded-xl border border-dashed border-line px-4 py-3 text-center text-[13px] leading-snug text-ink-3', BLOCK_H)}>
        {t('cycle.decide.placeholder')}
      </section>
    );
  }

  const step = tr.steps.find((x) => x.teeth.some((f) => teeth.includes(f))) ?? tr.steps[0];
  const sp = getSpecialty(c.specialty);

  // the one-tap reasons: frozen the first time they are shown for these teeth and this treatment, so a tap never moves them
  let chips = frozen.current.get(key);
  if (!chips && tr.line) {
    chips = { chips: reasonChips({ learned, specialty: c.specialty, rowLabel: tr.line.row, specialtyPlan: sp.plan, name: tr.name }), extra: [] };
    frozen.current.set(key, chips);
  }
  if (chips) for (const r of tr.reasons) if (![...chips.chips, ...chips.extra].some((x) => sameChip(x, r))) chips.extra.push(r);
  const offered = chips ? [...chips.chips, ...chips.extra] : [];
  const isOn = (r: string) => tr.reasons.some((x) => sameChip(x, r));

  const toggle = (r: string) => {
    if (isOn(r)) setReasons(tr.item, tr.reasons.filter((x) => !sameChip(x, r)));
    else setReasons(tr.item, [...tr.reasons, r], r);
  };
  const add = () => {
    const r = cleanReason(text);
    if (!r) return;
    if (chips && ![...chips.chips, ...chips.extra].some((x) => sameChip(x, r))) chips.extra.push(r);
    if (!isOn(r)) setReasons(tr.item, [...tr.reasons, r], r);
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

  return (
    <section data-decide data-decide-item={tr.item} aria-live="polite" className={cx('flex flex-col gap-2 rounded-xl border border-accent/40 bg-accent-soft/30 p-3', BLOCK_H)}>
      <div className="flex min-h-11 items-center gap-2">
        <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-full bg-ok-soft text-ok">
          <Check className="size-4" />
        </span>
        <p data-decide-title className="line-clamp-2 min-w-0 flex-1 text-[13px] leading-snug text-ink-2">
          <bdi className="font-bold text-ink">{tr.label}</bdi> {t(tr.item === 'other' ? 'cycle.decide.nowPlan' : 'cycle.decide.now')}
        </p>
        {/* the switcher keeps its place whether or not there is anything to switch to */}
        <div dir="ltr" role="group" aria-label={t('cycle.decide.switchLabel')} data-decide-switch className={cx('flex shrink-0 items-center', !several && 'invisible')} aria-hidden={!several || undefined}>
          <IconButton label={t('cycle.decide.prevTreatment')} className="!size-11" onClick={() => go(-1)} tabIndex={several ? undefined : -1}>
            <ChevronLeft className="size-5" aria-hidden />
          </IconButton>
          <span className="min-w-8 text-center text-[12px] font-semibold tabular-nums text-ink-3">{t('cycle.decide.switchOf', { n: at + 1, total: list.length })}</span>
          <IconButton label={t('cycle.decide.nextTreatment')} className="!size-11" onClick={() => go(1)} tabIndex={several ? undefined : -1}>
            <ChevronRight className="size-5" aria-hidden />
          </IconButton>
        </div>
      </div>

      <div className="flex min-h-11 items-center gap-2" data-decide-stage>
        {tr.item === 'other' ? (
          <p className="text-[13px] text-ink-3">{t('cycle.decide.noStepOther')}</p>
        ) : step ? (
          <>
            <span className="shrink-0 text-[13px] text-ink-2">{t('cycle.decide.stepGoes')}</span>
            <StagePicker step={step} stages={view.stages} onPick={(id) => changeStepStage({ stageId: step.stageId, text: step.text }, id)} />
          </>
        ) : (
          <p className="text-[13px] text-ink-3">{t('cycle.decide.noStage')}</p>
        )}
      </div>

      <div className="min-h-[2.2rem] text-[12.5px] leading-snug">
        <span className="font-bold text-ink-2">{t('cycle.decide.why')}</span> <span className="text-ink-3">({t('cycle.decide.whyHint')})</span>
      </div>

      {!tr.line ? (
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
    </section>
  );
}
