import { useTranslation } from 'react-i18next';
import { ChevronRight, MessageSquareQuote, Wand2 } from 'lucide-react';
import { useEditor, getSpecialty } from '@/app/stores';
import { useLearning, whyField, topWhy } from '@/features/learning/engine';
import { justifyKey } from '@/domain/types';
import { matchPlanRow } from '@/features/templates/identity';
import { Button, Card, EmptyState, SectionTitle } from '@/ui/primitives';
import { toast } from '@/ui/overlays';
import { ChipInput, type ChipValue } from '@/ui/ChipInput';

/** `embedded`: part of the Plan chapter ("Why this plan"): no page title; the fill button stands alone. */
export function JustifyStep({ embedded = false }: { embedded?: boolean }) {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const sp = getSpecialty(c.specialty);
  const items = c.plan.flatMap((row) =>
    row.label.trim() ? row.values.filter((v) => v.trim()).map((value) => ({ rowId: row.id, label: row.label, value })) : [],
  );

  const autofill = () => {
    const learning = useLearning.getState();
    let count = 0;
    useEditor.getState().update((d) => {
      for (const row of d.plan) {
        if (!row.label.trim()) continue;
        for (const value of row.values) {
          if (!value.trim()) continue;
          const key = justifyKey(row.label, value);
          if ((d.justify[key] || '').trim()) continue;
          const match = matchPlanRow(sp.plan, row.label);
          const guess = topWhy(learning, c.specialty, match?.key ?? row.label, value) ?? match?.why?.[0] ?? '';
          if (guess) {
            d.justify[key] = guess;
            count++;
          }
        }
      }
    });
    if (count) toast(t('justify.filled', { count }));
  };

  if (!items.length) {
    return (
      <div className="flex flex-col gap-6">
        {!embedded && <SectionTitle title={t('steps.justify')} subtitle={t('justify.subtitle')} />}
        <EmptyState icon={<MessageSquareQuote className="size-6" />} title={t('justify.empty')} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {embedded ? (
        <div>
          <Button variant="secondary" size="sm" icon={<Wand2 className="size-4" />} onClick={autofill}>
            {t('justify.autofill')}
          </Button>
        </div>
      ) : (
        <SectionTitle
          title={t('steps.justify')}
          subtitle={t('justify.subtitle')}
          aside={
            <Button variant="secondary" size="sm" icon={<Wand2 className="size-4" />} onClick={autofill}>
              {t('justify.autofill')}
            </Button>
          }
        />
      )}
      <div className="flex flex-col gap-3">
        {items.map((it) => (
          <JustifyItem key={`${it.rowId}:${it.value}`} sp={c.specialty} label={it.label} value={it.value} />
        ))}
      </div>
    </div>
  );
}

/** Several reasons for one point are stored as one text joined by "; " (the slides and checks already read it as text). */
const REASON_SEP = '; ';
export const splitReasons = (text: string): string[] =>
  text
    .split(/\s*[;؛]\s*/)
    .map((r) => r.trim())
    .filter(Boolean);
export const joinReasons = (reasons: readonly string[]): string => reasons.map((r) => r.trim()).filter(Boolean).join(REASON_SEP);

function JustifyItem({ sp, label, value }: { sp: string; label: string; value: string }) {
  const { t } = useTranslation();
  const c = useEditor((s) => s.c)!;
  const spData = getSpecialty(sp);
  const match = matchPlanRow(spData.plan, label);
  const key = justifyKey(label, value);
  const reasons = splitReasons(c.justify[key] ?? '');
  const values: ChipValue[] = reasons.map((text) => ({ text }));
  // Learned reasons stay under the row's first name, so renaming a row in the dentist's template keeps them.
  const field = whyField(sp, match?.key ?? label, value);

  return (
    <Card className="p-4 sm:p-5">
      <div className="mb-2.5 flex items-center gap-1.5 text-[13px] font-semibold">
        <span className="truncate text-ink-2">{label}</span>
        <ChevronRight className="size-3.5 shrink-0 text-ink-3 rtl:rotate-180" />
        <span className="truncate text-ink">{value}</span>
      </div>
      {/* Same chip field as the other steps: pick or type several reasons; this option's own reasons first, then reasons
          used for any other treatment in this specialty (and the plan's curated reasons). */}
      <ChipInput
        field={field}
        presets={match?.why ?? []}
        label={`${label}: ${value}`}
        suggest={{ pool: `${sp}|why.`, poolPresets: spData.plan.flatMap((r) => r.why ?? []) }}
        values={values}
        onChange={(next) =>
          useEditor.getState().update((d) => {
            d.justify[key] = joinReasons(next.map((v) => v.text));
          }, `justify.${key}`)
        }
        placeholder={t('justify.placeholder')}
        reorderable
        editable
      />
    </Card>
  );
}
