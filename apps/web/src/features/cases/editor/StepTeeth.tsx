import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil, Plus, Sparkles } from 'lucide-react';
import { useEditor } from '@/app/stores';
import type { CaseRecord } from '@/domain/types';
import { Button } from '@/ui/primitives';
import { Dialog } from '@/ui/overlays';
import { useNumberingPreference } from '@/features/specialties/widgets/ToothChart';
import { QuickSelect } from '@/features/specialties/widgets/teeth/QuickSelect';
import { MouthChart } from '@/features/specialties/widgets/teeth/MouthChart';
import { mouthRows } from '@/features/specialties/widgets/teeth/mouthMap';
import { compareFdi, dentitionNeeded, parseToothText, toothName, toothText, type Dentition, type NumberingSystem } from '@/features/specialties/widgets/teeth/numbering';
import { groupTextOf, groupWordingsOf } from '@/features/specialties/widgets/teeth/toothGroups';
import type { Lang } from '@/features/specialties/widgets/schema';
import { planChartContext } from '@/features/specialties/widgets/teeth/planContext';
import { parseToothPlan } from '@/features/specialties/widgets/teeth/planModel';
import { treeFor } from '@/features/specialties/widgets/teeth/options.store';
import type { StageView, StepView } from '../journey';
import { suggestStepTeeth } from '../suggestStepTeeth';
import { changeStepTeeth } from './journeyActions';
import { useEditorWords } from './useEditorWords';

/**
 * Teeth on the steps of a stage. A step names the teeth it is about (the patient page then shows them as a chart the patient can tap). The line
 * under a step reads "Teeth: 16, 26" in the numbering of the case's tooth chart; the dialog picks them on the same chart as the tooth charts
 * (several at once), offers the teeth the step's own words and the plan chart point at ("Use 16, 26") and can take them all off.
 */

/** The numbering and dentition the picker uses: the case's tooth charts when they say, else the dentist's saved numbering. */
export function useCaseTeeth(c: CaseRecord | null): { system: NumberingSystem; dentition: Dentition } {
  const [pref] = useNumberingPreference();
  return useMemo(() => {
    const widgets = c?.widgets;
    const ctx = planChartContext(widgets, parseToothPlan(widgets?.teethPlan, treeFor(c ?? undefined)), pref, 'permanent', treeFor(c ?? undefined));
    return { system: ctx.system, dentition: ctx.dentition };
  }, [c, pref]);
}

/** The step a new set of teeth goes to by default: the one still to do first, else the last one (the same rule as for photos). */
const nowStep = (steps: readonly StepView[]): StepView | undefined => steps.find((s) => s.status === 'planned') ?? steps[steps.length - 1];

/** "16, 26" in the given numbering (the digits and letters of a tooth number never mirror: the caller sets `dir="ltr"`). */
export const teethText = (fdis: readonly string[], system: NumberingSystem): string => fdis.map((f) => toothText(f, system)).join(', ');

/** The order the teeth stand in each arch, from the patient's right to left (FDI, permanent then primary). */
const ARCHES: readonly (readonly string[])[] = [
  ['18', '17', '16', '15', '14', '13', '12', '11', '21', '22', '23', '24', '25', '26', '27', '28'],
  ['48', '47', '46', '45', '44', '43', '42', '41', '31', '32', '33', '34', '35', '36', '37', '38'],
  ['55', '54', '53', '52', '51', '61', '62', '63', '64', '65'],
  ['85', '84', '83', '82', '81', '71', '72', '73', '74', '75'],
];

/**
 * PROTOTYPE (calm Track): the teeth of a step as short runs along each arch: "13–23 · 43–33" instead of twelve numbers. Teeth next to each other in the arch become one run;
 * the arches are kept apart. A tooth that is in no arch list is added as it is.
 */
export function teethRange(fdis: readonly string[], system: NumberingSystem): string {
  const set = new Set(fdis);
  const parts: string[] = [];
  for (const arch of ARCHES) {
    // the teeth of this arch by their place in it; a run may jump over ONE missing tooth (an extracted premolar): "16–26" still says where the braces go
    const at = arch.map((f, i) => (set.has(f) ? i : -1)).filter((i) => i >= 0);
    const groups: number[][] = [];
    for (const i of at) {
      const g = groups[groups.length - 1];
      if (g && i - g[g.length - 1]! <= 2) g.push(i);
      else groups.push([i]);
    }
    const runs = groups.map((g) => (g.length > 2 ? `${toothText(arch[g[0]!]!, system)}–${toothText(arch[g[g.length - 1]!]!, system)}` : g.map((i) => toothText(arch[i]!, system)).join(', ')));
    if (runs.length) parts.push(runs.join(', '));
  }
  const known = new Set(ARCHES.flat());
  const rest = fdis.filter((f) => !known.has(f));
  if (rest.length) parts.push(teethText(rest, system));
  return parts.join(' · ');
}

/**
 * Track: the step's name without the teeth at its end, because the badge beside it already says them (owner 2026-12-02: "keep the chip, remove the written one").
 * "Tooth movement · space closure: 13, 12, 11" reads "Tooth movement · space closure"; so do "Exposure · bonding and traction: UR3", "Aligners: 16–26" and
 * "Crown: full mouth". Only what is shown changes: the stored name keeps its teeth for slides, the patient page and the PDF. A name whose end is not teeth stays whole.
 */
export const nameWithoutTeeth = (name: string, fdis: readonly string[] = []): string => {
  const at = name.lastIndexOf(':');
  if (at <= 0) return name;
  const head = name.slice(0, at).trim();
  const tail = name.slice(at + 1).trim().toLowerCase();
  if (!head || !tail) return name;
  const group = fdis.length > 0 && groupWordingsOf(fdis).some((w) => w.toLowerCase() === tail);
  if (group) return head;
  // tooth codes in any numbering (16, UR3, ULA, 8, A), joined by commas, a run dash or a middle dot
  const run = /^[0-9A-Za-z]{1,3}(?:\s*[,–·-]\s*[0-9A-Za-z]{1,3})*$/.test(tail);
  if (!run || fdis.length === 0) return name;
  const wanted = new Set(fdis);
  const codes = tail.split(/[,–·-]/).map((c) => c.trim()).filter(Boolean);
  if (!codes.length) return name;
  // only a tail that is exactly these step's teeth goes: "Recall: 3" keeps its 3 when the step's teeth are not 3 in any numbering
  const theirs = codes.every((c) => [parseToothText(c, 'FDI'), parseToothText(c, 'Universal'), parseToothText(c, 'Palmer')].some((f) => f && wanted.has(f)));
  return theirs ? head : name;
};

/**
 * Does the step's name already say its teeth (a step made from the plan is called "Extraction: 16", or "Crown: full mouth" when the teeth are a group)? Then they need not
 * be said again next to it.
 */
export const teethInName = (text: string, fdis: readonly string[], system: NumberingSystem): boolean => {
  const name = text.toLowerCase();
  return name.includes(teethText(fdis, system).toLowerCase()) || groupWordingsOf(fdis).some((w) => name.includes(w.toLowerCase()));
};

/** The teeth of a step in a few words: the group they are ("Full mouth"), else the numbers ("16, 26"). `group` tells which, so the caller keeps numbers left to right. */
export function teethWords(fdis: readonly string[], opts: { system: NumberingSystem; dentition: Dentition; lang: Lang }): { text: string; group: boolean } {
  const group = groupTextOf(fdis, opts.dentition, opts.lang);
  return group ? { text: group, group: true } : { text: teethText(fdis, opts.system), group: false };
}

/** The quiet line under a step: "Teeth: 16, 26" with a pencil, or an "Add teeth" button when the step has none. */
export function StepTeethLine({ step, system, dentition, onEdit }: { step: StepView; system: NumberingSystem; dentition?: Dentition; onEdit: () => void }) {
  const { t, i18n } = useTranslation();
  const { say } = useEditorWords();
  if (!step.teeth.length) {
    return (
      <Button size="sm" variant="ghost" icon={<Plus className="size-4" aria-hidden />} onClick={onEdit} className="pointer-coarse:min-h-11" data-step-teeth-add={step.key}>
        {t('journey.teeth.add')}
      </Button>
    );
  }
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  const words = dentition ? teethWords(step.teeth, { system, dentition, lang }) : { text: teethText(step.teeth, system), group: false };
  return (
    <div className="flex min-w-0 items-center gap-1.5 text-[12.5px] text-ink-2" data-step-teeth={step.key}>
      <span className="shrink-0 font-semibold">{t('journey.teeth.label')}</span>
      <span dir={words.group ? undefined : 'ltr'} className="min-w-0 truncate font-bold tabular-nums text-ink" title={step.teeth.map((f) => toothName(f, lang)).join(', ')}>
        {words.text}
      </span>
      <button
        type="button"
        onClick={onEdit}
        aria-label={t('journey.teeth.edit', { step: say(step.text) })}
        title={t('journey.teeth.editShort')}
        className="grid size-9 shrink-0 place-items-center rounded-lg text-ink-3 hover:bg-surface-2 hover:text-ink focus-visible:ring-[3px] focus-visible:ring-accent/30 pointer-coarse:size-11"
      >
        <Pencil className="size-3.5" aria-hidden />
      </button>
    </div>
  );
}

/** The picker. `initialKey` is the step to start from (the one still to do first when not given). */
export function StepTeethDialog({ stage, open, onOpenChange, initialKey }: { stage: StageView; open: boolean; onOpenChange: (o: boolean) => void; initialKey?: string }) {
  const { t } = useTranslation();
  const { say } = useEditorWords();
  const c = useEditor((s) => s.c);
  const { system, dentition: chartDentition } = useCaseTeeth(c);
  const [key, setKey] = useState('');
  const [draft, setDraft] = useState<ReadonlySet<string>>(new Set());

  const start = (k: string) => {
    setKey(k);
    setDraft(new Set(stage.steps.find((s) => s.key === k)?.teeth ?? []));
  };
  // Every time the dialog opens it starts from the chosen (or the "now") step, with that step's teeth.
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) start(initialKey ?? nowStep(stage.steps)?.key ?? '');
  }
  const step = stage.steps.find((s) => s.key === key) ?? nowStep(stage.steps);
  const suggestion = useMemo(() => (step && c ? suggestStepTeeth(step.text, c) : []), [step, c]);
  const missing = suggestion.filter((f) => !draft.has(f));
  const dentition = useMemo(() => {
    const needed = dentitionNeeded([...draft]);
    return chartDentition === 'mixed' || needed === chartDentition ? chartDentition : 'mixed';
  }, [chartDentition, draft]);

  const rows = useMemo(() => mouthRows(dentition), [dentition]);
  const pickTooth = (fdi: string) =>
    setDraft((cur) => {
      const next = new Set(cur);
      if (next.has(fdi)) next.delete(fdi);
      else next.add(fdi);
      return next;
    });
  const label = (fdi: string) => t('widgets.teeth.toothAria', { n: system === 'FDI' ? fdi : `${toothText(fdi, system)} (FDI ${fdi})` });
  const sorted = [...draft].sort(compareFdi);

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('journey.teeth.dialogTitle')}
      description={t('journey.teeth.dialogHint')}
      size="xl"
      footer={
        <>
          <Button variant="ghost" disabled={draft.size === 0} onClick={() => setDraft(new Set())} data-step-teeth-clear>
            {t('journey.teeth.clear')}
          </Button>
          <Button onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!step}
            data-step-teeth-done
            onClick={() => {
              if (step) changeStepTeeth(stage.id, step.text, sorted);
              onOpenChange(false);
            }}
          >
            {t('journey.teeth.done')}
          </Button>
        </>
      }
    >
      <div data-step-teeth-dialog className="flex flex-col gap-4 pt-1">
        {stage.steps.length > 1 && (
          <label className="flex flex-col gap-1.5">
            <span className="text-[13px] font-semibold text-ink-2">{t('journey.photos.step')}</span>
            <select value={step?.key ?? ''} onChange={(e) => start(e.target.value)} className="h-11 w-full rounded-[10px] border border-line bg-surface px-3 pe-8 text-[14px] text-ink">
              {stage.steps.map((s) => (
                <option key={s.key} value={s.key}>
                  {say(s.text)}
                </option>
              ))}
            </select>
          </label>
        )}
        {stage.steps.length === 1 && step && <p className="text-[14px] font-semibold text-ink">{say(step.text)}</p>}

        {missing.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-accent/40 bg-accent-soft/50 p-3" data-step-teeth-suggestion>
            <Sparkles className="size-4 shrink-0 text-accent-text" aria-hidden />
            <span className="text-[13px] text-ink-2">{t('journey.teeth.suggested')}</span>
            <Button size="sm" variant="secondary" className="pointer-coarse:min-h-11" onClick={() => setDraft((cur) => new Set([...cur, ...missing]))}>
              <span dir="ltr">{t('journey.teeth.use', { teeth: teethText(missing, system) })}</span>
            </Button>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <p className="text-[13.5px] font-semibold text-ink" aria-live="polite">
            {draft.size ? (
              <>
                {t('journey.teeth.selected', { count: draft.size })} <span dir="ltr" className="tabular-nums">{teethText(sorted, system)}</span>
              </>
            ) : (
              t('journey.teeth.none')
            )}
          </p>
          {/* the footer has its own Clear */}
          <QuickSelect rows={rows} selected={draft} onSelect={(teeth) => setDraft(new Set(teeth))} onClear={() => setDraft(new Set())} withClear={false} />
        </div>

        <div className="rounded-xl border border-line bg-surface-2 p-2 sm:p-3" data-tooth-chart>
          <MouthChart
            dentition={dentition}
            system={system}
            selected={draft}
            label={label}
            onPick={pickTooth}
            onRange={(teeth) => setDraft((cur) => new Set([...cur, ...teeth]))}
            quadrants={{ onSelect: (teeth) => setDraft(new Set(teeth)) }}
            groupLabels={{ upper: t('widgets.teeth.upperTeeth'), lower: t('widgets.teeth.lowerTeeth') }}
          />
        </div>
      </div>
    </Dialog>
  );
}
