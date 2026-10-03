/**
 * Confirmations of the gum chart that went out of date: the grade or the extent the dentist accepted, while the suggestion has since
 * moved (the pockets, the bone loss or the patient's risk factors changed). Nothing is changed here; the export step warns about it.
 */
import { EXTENT_OPTIONS, GRADE_OPTIONS } from '../norms.perio';
import { both, type L10n } from '../schema';
import type { StaleProposal, WidgetExportContext } from '../tool';
import { readContextFor } from '../registry';
import { assessPerio } from './staging';
import { perioContext } from './table';

const labelOf = (options: readonly { value: string; label: L10n }[], value: string): L10n => options.find((o) => o.value === value)?.label ?? both(value);

export function perioStale(raw: unknown, ctx: WidgetExportContext): StaleProposal[] {
  const { data, teeth } = perioContext(raw, ctx.c);
  const a = assessPerio(data, teeth, undefined, ctx.rc ?? readContextFor(ctx.c));
  const out: StaleProposal[] = [];
  const check = (stored: typeof data.grade, suggested: string | undefined, field: L10n, options: readonly { value: string; label: L10n }[]) => {
    if (stored?.decision === 'accepted' && suggested !== undefined && stored.value !== suggested) {
      out.push({ field, accepted: labelOf(options, stored.value), suggested: labelOf(options, suggested) });
    }
  };
  check(data.grade, a.gradeProposal.suggested?.value, both('Periodontitis grade', 'درجة التهاب دواعم السن'), GRADE_OPTIONS);
  check(data.extentPattern, a.extentProposal.suggested?.value, both('Extent of periodontitis', 'امتداد التهاب دواعم السن'), EXTENT_OPTIONS);
  return out;
}
