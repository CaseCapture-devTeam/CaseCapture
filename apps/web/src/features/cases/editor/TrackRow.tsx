import { isRealTime } from '@casecapture/shared';
import type { ReactNode } from 'react';
import { useEditor } from '@/app/stores';
import { toast } from '@/ui/overlays';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Camera } from 'lucide-react';
import { readProtoCalm, readTry } from '@/app/diagnoseProto';
import { cx } from '@/ui/primitives';
import type { ChipValue, RowMenu } from '@/ui/ChipInput';
import type { MenuItem } from '@/ui/overlays';
import type { JourneyView, StepView } from '../journey';
import { toDateInput } from '../journey';
import { changeDoneDate } from './journeyActions';
import { StepPhotoStrip } from './StepPhotos';
import type { useStepGroups } from './StepGroups';
import { teethRange, teethText, teethWords, type useCaseTeeth } from './StepTeeth';
import { useEditorWords } from './useEditorWords';

/**
 * The parts of a Track row that are the same wherever the step is listed: under its stage (the Track chapter's cards) and under a problem ("By problem"). A row is the tick, the step's
 * name with its teeth badge, its date (or "Next"), the camera button, the "…" menu and, under it, its pictures and what it is for. The lists build their rows with the same three functions
 * (`trackRowMenu`, `trackChipAction`, `trackRowBelow`), told by `resolve` which step a chip is, so a step looks and acts the same in both.
 */

/** The teeth a step is about, as the small badge in front of it ("16", "16, 26", "16, 26, 36 ..."). A button (opens the teeth of the step) where `onClick` is given. */
export function StepBadge({ step, system, dentition, onClick }: { step: StepView; system: ReturnType<typeof useCaseTeeth>['system']; dentition: ReturnType<typeof useCaseTeeth>['dentition']; onClick?: () => void }) {
  const { t, i18n } = useTranslation();
  const { say } = useEditorWords();
  if (!step.teeth.length) return null;
  // teeth that are a group read as its words ("Full mouth"), else the first three numbers
  const group = teethWords(step.teeth, { system, dentition, lang: i18n.language === 'ar' ? 'ar' : 'en' });
  // PROTOTYPE (calm): all the teeth, as short runs along each arch ("13–23 · 43–33"), since the name no longer repeats them
  const shown = group.group ? group.text : readProtoCalm() ? teethRange(step.teeth, system) : teethText(step.teeth.slice(0, 3), system) + (step.teeth.length > 3 ? ' …' : '');
  const dir = group.group ? undefined : 'ltr';
  const cls = 'inline-flex max-w-full min-w-0 items-center rounded-md bg-surface-2 px-1.5 py-0.5 text-[12px] font-semibold tabular-nums text-ink-2';
  return onClick ? (
    <button
      type="button"
      data-step-badge={step.key}
      dir={dir}
      onClick={onClick}
      aria-label={t('journey.teeth.edit', { step: say(step.text) })}
      className={cx(cls, 'outline-none hover:bg-surface-3 focus-visible:ring-[3px] focus-visible:ring-accent/40 pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:justify-center')}
    >
      {shown}
    </button>
  ) : (
    <span data-step-badge={step.key} dir={dir} className={cls}>
      {shown}
    </span>
  );
}

/**
 * The camera button of a step's row in Track: one tap opens the add-a-photo sheet already on that step. The number is how many photos the step has (the button is filled
 * when it has some). It is a "chip action": a press on it never ticks the step and never starts a drag of the row, and it is always there, so it does not move when the first photo comes.
 */
function StepCamera({ step, onOpen }: { step: StepView; onOpen: () => void }) {
  const { t } = useTranslation();
  const { say } = useEditorWords();
  const n = step.photos.length;
  const label = n ? `${t('journey.photos.camera', { step: say(step.text) })} · ${t('journey.photos.count', { count: n })}` : t('journey.photos.camera', { step: say(step.text) });
  return (
    <button
      type="button"
      data-chip-action
      data-step-camera={step.key}
      data-count={n}
      aria-label={label}
      title={t('journey.photos.camera', { step: say(step.text) })}
      onClick={onOpen}
      className={cx(
        // a 36 px button inside the 44 px line of the row (so it does not touch the card's edge), with a hit area of 44 px
        'relative me-1 grid size-9 shrink-0 place-items-center rounded-xl border outline-none transition-colors duration-150 after:absolute after:-inset-1 after:content-[""] focus-visible:ring-[3px] focus-visible:ring-accent/40',
        n > 0 ? 'border-accent/50 bg-accent-soft text-accent-text hover:bg-accent-soft/70' : 'border-line bg-surface text-ink-3 hover:text-ink',
      )}
    >
      <Camera className="size-[18px]" aria-hidden />
      {n > 0 && (
        <span aria-hidden className="absolute -end-1 -top-1 min-w-5 rounded-full bg-accent px-1 text-center text-[11px] font-bold leading-5 text-on-accent tnum">
          {n}
        </span>
      )}
    </button>
  );
}

/**
 * The date a step was done, written in the app language. It is a quiet text button; the real (native) date input lies invisibly over it, so a
 * tap opens the device's own date picker.
 */
export function DoneDate({ stageId, text, at, label }: { stageId: string; text: string; at: number | null; label: string }) {
  const { t } = useTranslation();
  const { say } = useEditorWords();
  return (
    <span className="relative inline-flex min-h-9 shrink-0 items-center rounded-lg px-2 text-[12.5px] font-semibold text-accent-text hover:bg-accent-soft focus-within:ring-[3px] focus-within:ring-accent/30 pointer-coarse:min-h-11">
      <span aria-hidden className="tnum">
        {label}
      </span>
      <input
        type="date"
        value={isRealTime(at) ? toDateInput(at) : ''}
        aria-label={t('journey.doneDateLabel', { step: say(text) })}
        onChange={(e) => changeDoneDate(stageId, text, e.target.value)}
        onClick={(e) => {
          try {
            e.currentTarget.showPicker?.();
          } catch {
            /* the browser only opens it from a tap; the input still works by typing */
          }
        }}
        className="absolute inset-0 size-full cursor-pointer opacity-0"
      />
    </span>
  );
}

/** A step taken out from its menu: one tap on Undo in the toast brings it back with its tick, date, teeth and photos (the editor's own undo, offered only while the removal is still the last change). */
export function toastStepRemoved(t: TFunction, say: (text: string) => string, v: ChipValue): void {
  const store = useEditor.getState();
  const [caseId, steps] = [store.c?.id, store.past.length];
  toast(t('cycle.stepRemoved', { step: say(v.text) }), {
    action: {
      label: t('common.undo'),
      run: () => {
        const now = useEditor.getState();
        if (now.c?.id === caseId && now.past.length === steps) now.undo();
      },
    },
  });
}

/** The step a chip of a list stands for, with the stage it is in. */
interface RowStep {
  stageId: string;
  stageTitle: string;
  step: StepView;
}

/** Which step a chip is (`undefined`: none, the row then has nothing of its own). */
export type ResolveRow = (v: ChipValue, i: number) => RowStep | undefined;

/** What a Track row needs from the screen it is on. */
export interface TrackRowKit {
  t: TFunction;
  /** Prints a step's stored name in the language in use. */
  say: (text: string) => string;
  /** The date of a done step. */
  fmt: Intl.DateTimeFormat;
  next: JourneyView['next'] | undefined;
  groups: ReturnType<typeof useStepGroups>;
  /** "Move to stage…", when the case has another stage to move the step to. */
  moveLine: (stageId: string, text: string) => MenuItem[];
  /** "Link to a problem", when the dentist may link steps here. */
  linkLine?: (stageId: string, text: string) => MenuItem[];
  /** "Care after this step…": what the patient page says after the step is ticked (see StepCare.tsx). */
  careLine?: (stageId: string, text: string) => MenuItem[];
  onTeeth: (stageId: string, key: string) => void;
  onCamera: (stageId: string, step: StepView) => void;
  onRemoved: (v: ChipValue) => void;
  /** What sits inside the step's card under its line, above its pictures (the "for" line, the box that asks, the stage in "By problem"). */
  under?: (r: RowStep) => ReactNode;
}

/** Everything a step can do is behind the one "…" at the end of its row, so the tick stays the only big, safe target. */
export function trackRowMenu(kit: TrackRowKit, resolve: ResolveRow): RowMenu {
  const { t, say } = kit;
  return {
    label: (v: ChipValue) => t('cycle.stepMenu', { step: say(v.text) }),
    edit: t('cycle.stepEdit'),
    remove: t('cycle.stepRemove'),
    extra: (v: ChipValue, i: number): MenuItem[] => {
      const r = resolve(v, i);
      const split = kit.groups.itemsFor({ stageId: r?.stageId ?? '', text: v.text }).map((item, k) => (k === 0 ? { ...item, separatorBefore: true } : item));
      return [...(r ? [{ label: t('cycle.stepTeeth'), onSelect: () => kit.onTeeth(r.stageId, r.step.key) }] : []), ...(r ? (kit.linkLine?.(r.stageId, v.text) ?? []) : []), ...(r ? (kit.careLine?.(r.stageId, v.text) ?? []) : []), ...(r ? kit.moveLine(r.stageId, v.text) : []), ...(r ? split : [])];
    },
    onRemoved: kit.onRemoved,
  };
}

/** The date (or "Next") and the camera button of a Track row. On a phone the date goes under the name (a second line of the row, aligned with the name); from 640 px up it stays on the line. */
export function trackChipAction(kit: TrackRowKit, resolve: ResolveRow): (v: ChipValue, i: number) => ReactNode {
  const { t } = kit;
  return (v, i) => {
    const r = resolve(v, i);
    if (!r) return null;
    const { step } = r;
    if (readTry(2)) return <StepCamera step={step} onOpen={() => kit.onCamera(r.stageId, step)} />; // idea 2: one line per step; the date goes, the camera stays on the line
    const word = step.status === 'skipped' ? t('cycle.rowSkipped') : kit.next?.stageId === r.stageId && kit.next.text === v.text ? t('cycle.rowNext') : '';
    return (
      <>
        {step.status === 'done' ? (
          <span data-row-date className="max-sm:order-1 max-sm:basis-full max-sm:ps-11 sm:contents">
            <DoneDate text={v.text} at={step.doneAt} stageId={r.stageId} label={isRealTime(step.doneAt) ? kit.fmt.format(new Date(step.doneAt)) : t('cycle.rowDone')} />
          </span>
        ) : word ? (
          <span data-row-word className={cx('shrink-0 text-[12.5px] font-bold max-sm:order-1 max-sm:basis-full max-sm:ps-[3.25rem] sm:me-3', step.status === 'skipped' ? 'text-ink-3' : 'text-accent-text')}>
            {word}
          </span>
        ) : null}
        <StepCamera step={step} onOpen={() => kit.onCamera(r.stageId, step)} />
      </>
    );
  };
}

/** What sits inside a Track row's card under its line: what the screen says about the step, then its pictures. */
export function trackRowBelow(kit: TrackRowKit, resolve: ResolveRow): (v: ChipValue, i: number) => ReactNode {
  return (v, i) => {
    const r = resolve(v, i);
    if (!r) return null;
    const under = readTry(2) ? null : kit.under?.(r);
    const photos = r.step.photos.length > 0 ? <StepPhotoStrip stageId={r.stageId} step={r.step} /> : null;
    return under || photos ? (
      <>
        {under}
        {photos}
      </>
    ) : null;
  };
}
