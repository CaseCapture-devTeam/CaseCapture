import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { MoreHorizontal } from 'lucide-react';
import { getSpecialty, useEditor } from '@/app/stores';
import { useToothTree } from '@/features/specialties/widgets/teeth/options.store';
import { toothText } from '@/features/specialties/widgets/teeth/numbering';
import { Button, cx } from '@/ui/primitives';
import { Dialog, Menu, toast, type MenuItem } from '@/ui/overlays';
import { useDecideCtx } from '../cycle/useDecideCtx';
import { stepGroupInfo, stepGroupKey, type StepRef } from '../planGroups';
import { joinStepsNow, splitStepNow, undoIfLast } from './decideActions';
import { useCaseTeeth } from './StepTeeth';
import { useEditorWords } from './useEditorWords';

/**
 * Split and join, where a step is shown: a "…" menu on the step (in Plan's list of steps, on the problem row's step line and in Track's row menu). It offers only what the
 * step can do: "Split per tooth" and "Split off some teeth…" for an open step of two or more teeth the plan made, and "Join with …" for every other open step of the same
 * treatment. A step that is ticked or skipped, or that the dentist wrote himself, offers nothing (and has no button). Every choice is ONE editor update and says so in a toast
 * with Undo. Nothing here happens by itself.
 */
/**
 * `label`: the step's name in the button's name ("Split or join Crown"); `ariaLabel`: the whole name when the menu holds more than split and join. `extra`: more lines at the top of
 * the menu (Plan's "Move to stage…"); with some, the button is there for every step, not only for the ones that can be split or joined.
 */
interface MenuForOptions {
  label?: string;
  ariaLabel?: string;
  className?: string;
  extra?: MenuItem[];
}

export function useStepGroups(enabled = true): { has: (ref: StepRef) => boolean; itemsFor: (ref: StepRef) => MenuItem[]; menuFor: (ref: StepRef, opts?: MenuForOptions) => ReactNode; dialog: ReactNode } {
  const { t } = useTranslation();
  const { say } = useEditorWords();
  const c = useEditor((s) => s.c);
  const tree = useToothTree(c?.specialty);
  const ctx = useDecideCtx();
  const info = useMemo(() => (c && enabled ? stepGroupInfo(c, getSpecialty(c.specialty), tree) : new Map()), [c, tree, enabled]);
  const [off, setOff] = useState<StepRef | null>(null);
  const offeredFor = (ref: StepRef) => info.get(stepGroupKey(ref));

  const said = (text: string, undo: () => void) => toast(text, { tone: 'ok', action: { label: t('common.undo'), run: undo } });

  const itemsFor = (ref: StepRef): MenuItem[] => {
    const here = offeredFor(ref);
    if (!here) return [];
    const items: MenuItem[] = [];
    if (here.canSplit) {
      items.push({
        label: t('cycle.group.splitEach'),
        onSelect: () => {
          const undo = undoIfLast();
          if (splitStepNow(ref, 'each', ctx)) said(t('cycle.group.splitDone', { count: here.teeth.length }), undo);
        },
      });
      items.push({ label: t('cycle.group.splitOff'), onSelect: () => setOff(ref) });
    }
    for (const other of here.joins) {
      items.push({
        label: <span className="min-w-0 break-words">{t('cycle.group.joinWith', { step: say(other.text) })}</span>,
        onSelect: () => {
          const undo = undoIfLast();
          if (joinStepsNow(ref, other, ctx)) said(t('cycle.group.joinDone'), undo);
        },
      });
    }
    return items;
  };
  const has = (ref: StepRef) => {
    const here = offeredFor(ref);
    return !!here && (here.canSplit || here.joins.length > 0);
  };
  const menuFor = (ref: StepRef, opts: MenuForOptions = {}) =>
    has(ref) || opts.extra?.length ? (
      <Menu
        align="end"
        trigger={
          <button
            type="button"
            data-chip-action
            data-group-menu
            aria-label={opts.ariaLabel ?? t('cycle.group.menu', { step: opts.label ?? say(ref.text) })}
            title={opts.ariaLabel ?? t('cycle.group.menu', { step: opts.label ?? say(ref.text) })}
            className={cx('grid size-11 shrink-0 place-items-center rounded-full text-ink-3 outline-none transition-colors duration-150 hover:bg-black/10 hover:text-ink focus-visible:ring-[3px] focus-visible:ring-accent/40 motion-reduce:transition-none', opts.className)}
          >
            <MoreHorizontal className="size-[18px]" aria-hidden />
          </button>
        }
        items={[...(opts.extra ?? []), ...itemsFor(ref).map((item, i) => (i === 0 && opts.extra?.length ? { ...item, separatorBefore: true } : item))]}
      />
    ) : null;

  const dialog = off ? (
    <SplitOffDialog
      step={off}
      teeth={offeredFor(off)?.teeth ?? []}
      onClose={() => setOff(null)}
      onSplit={(chosen) => {
        const undo = undoIfLast();
        if (splitStepNow(off, { off: chosen }, ctx)) said(t('cycle.group.splitOffDone'), undo);
        setOff(null);
      }}
    />
  ) : null;
  return { has, itemsFor, menuFor, dialog };
}

/** "Split off some teeth": the step's teeth as buttons, the ones tapped become a new step right after it. At least one must go and at least one must stay. */
function SplitOffDialog({ step, teeth, onClose, onSplit }: { step: StepRef; teeth: readonly string[]; onClose: () => void; onSplit: (teeth: string[]) => void }) {
  const { say } = useEditorWords();
  const { t } = useTranslation();
  const c = useEditor((s) => s.c);
  const { system } = useCaseTeeth(c);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const ok = chosen.size > 0 && chosen.size < teeth.length;
  const toggle = (f: string) =>
    setChosen((cur) => {
      const next = new Set(cur);
      if (next.has(f)) next.delete(f);
      else next.add(f);
      return next;
    });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('cycle.group.splitOffTitle')}
      description={t('cycle.group.splitOffHint')}
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" disabled={!ok} data-split-off-do onClick={() => onSplit(teeth.filter((f) => chosen.has(f)))}>
            {t('cycle.group.splitOffDo')}
          </Button>
        </>
      }
    >
      <div data-split-off className="flex flex-col gap-3 pt-1">
        <p className="break-words text-[14px] font-semibold text-ink">
          <bdi>{say(step.text)}</bdi>
        </p>
        <div role="group" aria-label={t('cycle.group.splitOffTeeth', { step: say(step.text) })} className="flex flex-wrap gap-2">
          {teeth.map((f) => {
            const on = chosen.has(f);
            return (
              <button
                key={f}
                type="button"
                dir="ltr"
                aria-pressed={on}
                data-split-tooth={f}
                onClick={() => toggle(f)}
                className={cx(
                  'min-h-11 min-w-11 rounded-xl border px-3 text-[14px] font-semibold tabular-nums outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-accent/50 motion-reduce:transition-none',
                  on ? 'border-accent bg-accent text-on-accent' : 'border-line bg-surface text-ink hover:bg-surface-2',
                )}
              >
                {toothText(f, system)}
              </button>
            );
          })}
        </div>
        <p className="min-h-[2.4rem] text-[12.5px] leading-snug text-ink-3" aria-live="polite">
          {ok ? '' : t('cycle.group.splitOffNone')}
        </p>
      </div>
    </Dialog>
  );
}
