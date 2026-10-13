/**
 * Shared pieces of the tool files (`tools/*.tool.ts`) and their norm files:
 * the three chip makers, the row type of the review document and the function that turns a field into review rows.
 * Nothing clinical lives here; every number and sentence is in the norm files, so the owner reads them in one list
 * (`docs/clinical-norms.md`, generated from them).
 */
import { isNormTable } from './context';
import type { Band, Field, NormValue, NumberField, Sug } from './schema';

/** Which widget a review row belongs to: a tool id (see `registry.ts`; a test checks every row names a registered tool). */
export type NormWidget = string;

export interface NormRow {
  widget: NormWidget;
  key: string;
  measure: string;
  unit: string;
  /** "82 ± 2" or "1–3.5"; empty when the reading has no numeric norm. */
  normal: string;
  /** The rules that give a reading its wording, in the order they are tried. */
  rules: { when: string; text: string; status: string; chips: string[] }[];
  source: string;
  notes: string[];
}

export const problem = (hint: string | readonly string[], text: string): Sug => ({ target: 'problem', hint, text });
export const finding = (text: string, flag = false): Sug => ({ target: 'findings', text, flag });
export const plan = (hint: string, text: string): Sug => ({ target: 'plan', hint, text });

export const num = (n: number) => String(Math.round(n * 1000) / 1000);

const valueText = (n: NormValue) => ('mean' in n ? `${num(n.mean)} ± ${num(n.sd)}` : `${num(n.low)} to ${num(n.high)}`);

export function condText(c: Band['when'], at: Band['at'], norm: NumberField['norm']): string {
  if (at) {
    if (!norm) return at;
    const n = isNormTable(norm) ? norm.general : norm;
    const [lo, hi] = 'mean' in n ? [n.mean - n.sd, n.mean + n.sd] : [n.low, n.high];
    return at === 'low' ? `below ${num(lo)}` : at === 'high' ? `above ${num(hi)}` : `${num(lo)} to ${num(hi)}`;
  }
  const parts: string[] = [];
  if (c?.gte !== undefined) parts.push(`≥ ${num(c.gte)}`);
  if (c?.gt !== undefined) parts.push(`> ${num(c.gt)}`);
  if (c?.lte !== undefined) parts.push(`≤ ${num(c.lte)}`);
  if (c?.lt !== undefined) parts.push(`< ${num(c.lt)}`);
  return parts.join(' and ');
}

export const chipText = (s: Sug) =>
  `${s.target === 'findings' ? 'Findings' : s.target === 'plan' ? `Plan · ${[s.hint].flat().join('/')}` : `Problem · ${[s.hint].flat().join('/')}`}: ${s.text}`;

/**
 * One field as review rows. A repeat gives the rows of the fields inside it (so the owner sees every threshold once), a score gives
 * its bands, a text or tooth picker gives a row only when it has a note to show. `prefix` names the group a row sits in.
 */
export function describeField(widget: NormWidget, f: Field, prefix = ''): NormRow[] {
  const notes: string[] = [...(f.docRules ?? [])];
  const base = { widget, key: f.key, measure: prefix + f.label.en, source: f.source ?? '' };
  switch (f.kind) {
    case 'repeat':
      return f.fields.filter((x) => !x.hidden && (x.kind === 'repeat' || x.source)).flatMap((x) => describeField(widget, x, `${f.itemLabel.en}: `));
    case 'number':
    case 'computed': {
      const norm = f.norm;
      if (norm && isNormTable(norm)) {
        const who = (r: (typeof norm.rules)[number]) => [r.sex, r.ageFrom !== undefined || r.ageTo !== undefined ? `age ${r.ageFrom ?? 0}–${r.ageTo ?? '…'}` : ''].filter(Boolean).join(' ');
        if (norm.adultFrom !== undefined) notes.unshift(`Adult values only: not graded (no band, flag or chip) under ${norm.adultFrom} years or when the patient's age is not on the case; a quiet note says so. For an adult whose sex is not on the case the general norm stands in and is labelled “general norm”.`);
        notes.unshift(`General norm (used when the patient's sex or age is not on the case): ${valueText(norm.general)}. By patient: ${norm.rules.map((r) => `${who(r)} ${valueText(r.norm)}`).join('; ')}.`);
      }
      if (f.kind === 'computed') notes.unshift(f.readOnly ? 'Worked out from other entries; never typed.' : `Calculated from ${f.from.join(' and ')} when left empty${f.key === 'anb' ? ' (ANB = SNA − SNB)' : ''}.`);
      return [
        {
          ...base,
          unit: f.unit ?? '',
          normal: norm ? valueText(isNormTable(norm) ? norm.general : norm) : '',
          rules: (f.bands ?? []).map((b) => ({ when: condText(b.when, b.at, norm), text: b.label.en, status: b.tone ?? b.at ?? '', chips: (b.suggest ?? []).map(chipText) })),
          notes,
        },
      ];
    }
    case 'select':
    case 'proposal':
      if (f.kind === 'select' && f.derive) notes.unshift(`Filled in by itself from the ${f.derive.from.label.en} tool until the dentist picks a value of their own (the pick is kept even when the other tool's numbers change). The limits are that tool's own norms.`);
      return [{ ...base, unit: '', normal: '', rules: f.options.map((o) => ({ when: o.value, text: o.label.en, status: o.tone ?? '', chips: (o.suggest ?? []).map(chipText) })), notes }];
    case 'score':
      return [
        {
          ...base,
          unit: '',
          normal: '',
          rules: f.bands.map((b) => ({ when: condText(b.when, b.at, undefined), text: b.label.en, status: b.tone ?? '', chips: (b.suggest ?? []).map(chipText) })),
          notes: [`Yes/no items, one point each unless said otherwise: ${f.items.map((i) => `${i.label.en}${i.weight && i.weight !== 1 ? ` (${i.weight})` : ''}`).join('; ')}.`, ...notes],
        },
      ];
    case 'toothPicker':
    case 'text':
    case 'date':
    case 'time':
      return [{ ...base, unit: '', normal: '', rules: [], notes }];
  }
}

/** Rows for a whole section list; fields without a source (plain pickers like "shifted to right / left") carry nothing to review. */
export const describeSections = (widget: NormWidget, sections: readonly { fields: readonly Field[] }[]): NormRow[] =>
  sections.flatMap((s) => s.fields.flatMap((f) => (f.hidden ? [] : f.kind === 'repeat' || f.source ? describeField(widget, f) : [])));
