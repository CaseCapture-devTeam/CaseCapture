import { useMemo } from 'react';
import { Users } from 'lucide-react';
import { Segmented } from '@/ui/primitives';
import { useTranslation } from 'react-i18next';
import { optionScope, rootOf, type OptionScope } from '@casecapture/shared';
import { OptionPicker, type MouthMode } from '@/features/specialties/widgets/teeth/OptionPicker';
import { useToothTree } from '@/features/specialties/widgets/teeth/options.store';
import { OcclusalSwatch } from '@/features/specialties/widgets/teeth/MouthChart';
import { buildMouthPicks } from '@/features/specialties/widgets/teeth/mouthItems';
import { retireWholeItem, saveWholeItem } from '@/features/specialties/widgets/teeth/ownItems';
import { useToothOptions } from '@/features/specialties/widgets/teeth/mine.store';
import { wholeOf } from '@/features/specialties/widgets/toothOptionsConfig';
import type { OtherPick, RankedSuggestion } from './otherPlan';
import type { Growth } from './problemTreatments';

export interface ProblemPickerProps {
  specialty: string;
  /** The specialty's plan rows (the rows an item writes into, and the groups of a specialty that has no catalogue of its own). */
  plan: ReadonlyArray<{ label: string; presets: readonly string[] }>;
  /** "You use most" for these problems: his own habits first, then the starter list; `answers` says how many of the ticked problems a treatment answers. */
  suggested: readonly RankedSuggestion[];
  /** Several problems are ticked together. */
  many: boolean;
  total: number;
  /** The treatments the problems hold now (any of them). `item`: a tooth treatment of the chart that was chosen for them (see `ProblemPlanItem`). */
  chosen: ReadonlyArray<OtherPick & { item?: string }>;
  /** Every ticked problem holds it. */
  pressed: (p: OtherPick) => boolean;
  /** Only some of the ticked problems hold it ("2 of 3"). */
  partial: (p: OtherPick) => string | undefined;
  onToggle: (p: OtherPick) => void;
  /** A TOOTH treatment (`scope` tooth or both) was tapped and no ticked problem holds it yet: the pop-up asks which teeth. */
  onAskTeeth: (itemId: string, scope: OptionScope) => void;
  /** A tooth treatment every ticked problem holds was tapped again: it comes off them (and off the chart). */
  onRemoveTooth: (itemId: string) => void;
  /** The "Add your own" form is open (the pop-up then gives it the whole height). */
  onForm?: (open: boolean) => void;
  /** Orthodontics: the Growing | Adult switch above "You use most" (`value` missing = not asked yet). Missing prop = no switch. */
  growth?: { value: Growth | undefined; onChange: (g: Growth) => void };
}

/**
 * The choices of "Choose a treatment" for problems that are not on a tooth: the SAME `OptionPicker` as the tooth pop-up, over the SAME tree (the one treatment catalogue: Crown,
 * Scaling, Extraction ... and, inside Orthodontics, the whole-mouth groups Appliance, Extraction pattern, Anchorage ...). What a tap does depends on the treatment's scope: a
 * whole-mouth treatment is written at once as round 31 and 32 do (plan line, step, link); a tooth treatment first asks which teeth (the parent shows the question), then is written as
 * the tooth chart writes it. This file only translates between the picker's ids and what the case holds.
 */
export function ProblemPicker({ specialty, plan, suggested, many, total, chosen, pressed, partial, onToggle, onAskTeeth, onRemoveTooth, onForm, growth }: ProblemPickerProps) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language.startsWith('ar') ? 'ar' : 'en';
  const tree = useToothTree(specialty);
  const mine = useToothOptions((s) => s.mine);
  const own = wholeOf(mine);
  // picks that are not tooth treatments of the chart (the whole-mouth ones, the dentist's own, words written by hand) are named through the plan-row words they write
  const extra = useMemo(() => [...chosen.filter((p) => !p.item), ...suggested.map((s) => ({ row: s.row, value: s.value }))], [chosen, suggested]);
  const extraKey = extra.map((p) => `${p.row}|${p.value}`).join('\n');
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `extraKey` stands for `extra`
  const picks = useMemo(() => buildMouthPicks({ plan, own, extra }), [plan, own, extraKey]);
  const idOfChosen = (p: OtherPick & { item?: string }) => p.item ?? picks.idOf(p);
  const heldIds = [...new Set(chosen.filter(pressed).map(idOfChosen))];

  const rootLabel = (id: string) => {
    const root = tree.plan.find((n) => n.id === rootOf(id));
    return root?.children?.length ? root.label[lang] || root.label.en : picks.rowOf(id);
  };
  const mouth: MouthMode = {
    used: suggested.map((s) => {
      const id = picks.idOf({ row: s.row, value: s.value });
      return { id, sub: rootLabel(id), ...(many && s.answers > 0 ? { badge: { text: t('cycle.other.answers', { count: s.answers }), aria: t('cycle.other.answersAria', { count: s.answers, total }) } } : {}) };
    }),
    partial: (id) => {
      const p = chosen.find((x) => idOfChosen(x) === id) ?? picks.pickOf(id);
      return p ? partial(p) : undefined;
    },
    words: { onThis: t('cycle.other.onThis'), onThese: t('cycle.other.onThese'), alreadyHeld: t('cycle.other.alreadyHeld') },
    form: {
      rows: picks.rows,
      rowOf: (editId) => (editId ? picks.rowOfOwn(editId) : picks.fallbackRow),
      save: (draft, row, editId) => saveWholeItem(draft, row || picks.fallbackRow, editId),
      retire: retireWholeItem,
    },
    ...(onForm ? { onForm } : {}),
    ...(growth
      ? {
          aboveUsed: (
            <div data-growth-switch className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="flex items-center gap-1.5 text-[12.5px] font-bold text-ink-2">
                <Users className="size-4 text-accent-text" aria-hidden />
                {t('cycle.other.growth.label')}
              </span>
              <Segmented
                size="sm"
                value={(growth.value ?? '') as Growth}
                onChange={growth.onChange}
                options={[
                  { value: 'growing', label: t('cycle.other.growth.growing') },
                  { value: 'adult', label: t('cycle.other.growth.adult') },
                ]}
              />
            </div>
          ),
        }
      : {}),
  };
  const marks = { tree, labels: picks.labels };
  return (
    <OptionPicker
      nodes={tree.plan}
      labels={picks.labels}
      lang={lang}
      side="plan"
      specialty={specialty}
      main={[]}
      teethCount={total}
      held={heldIds}
      onToggle={(id) => {
        const scope = optionScope(tree.plan, id);
        // a tooth treatment: tapping it again takes it off; a new tap asks which teeth. Everything else is written as the plan-row words it stands for.
        if (scope !== 'mouth' && !picks.pickOf(id)) {
          if (heldIds.includes(id)) onRemoveTooth(id);
          else onAskTeeth(id, scope);
          return;
        }
        const p = chosen.find((x) => idOfChosen(x) === id) ?? picks.pickOf(id);
        if (p) onToggle(p);
      }}
      swatch={(id) => <OcclusalSwatch side="plan" id={id} marks={marks} className="size-8 shrink-0" />}
      scopeKey={`${total}|${growth?.value ?? ''}`}
      mouth={mouth}
    />
  );
}
