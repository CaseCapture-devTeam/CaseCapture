/**
 * Shared pieces of the norm files (`norms.ts`, `norms.perio.ts`, `norms.implant.ts`, `norms.endo.ts`, `norms.more.ts`):
 * the three chip makers, the row type of the review document and the function that turns a field into review rows.
 * Nothing clinical lives here; every number and sentence is in the norm files, so the owner reads them in one list
 * (`docs/clinical-norms.md`, generated from them).
 */
import type { Band, Field, NumberField, Sug } from './schema';

/** Which widget a review row belongs to. */
export type NormWidget =
  | 'ceph'
  | 'orthoAnalysis'
  | 'perioChart'
  | 'implantSite'
  | 'canals'
  | 'shade'
  | 'medicalRisk'
  | 'pedoRisk'
  | 'smileDesign'
  | 'tmdExam'
  | 'sleepScreen';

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

export function condText(c: Band['when'], at: Band['at'], norm: NumberField['norm']): string {
  if (at) {
    if (!norm) return at;
    const [lo, hi] = 'mean' in norm ? [norm.mean - norm.sd, norm.mean + norm.sd] : [norm.low, norm.high];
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
      return f.fields.filter((x) => x.kind === 'repeat' || x.source).flatMap((x) => describeField(widget, x, `${f.itemLabel.en}: `));
    case 'number':
    case 'computed': {
      const norm = f.norm;
      if (f.kind === 'computed') notes.unshift(f.readOnly ? 'Worked out from other entries of the same group; never typed.' : `Calculated from ${f.from.join(' and ')} when left empty${f.key === 'anb' ? ' (ANB = SNA − SNB)' : ''}.`);
      return [
        {
          ...base,
          unit: f.unit ?? '',
          normal: norm ? ('mean' in norm ? `${num(norm.mean)} ± ${num(norm.sd)}` : `${num(norm.low)} to ${num(norm.high)}`) : '',
          rules: (f.bands ?? []).map((b) => ({ when: condText(b.when, b.at, norm), text: b.label.en, status: b.tone ?? b.at ?? '', chips: (b.suggest ?? []).map(chipText) })),
          notes,
        },
      ];
    }
    case 'select':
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
      return [{ ...base, unit: '', normal: '', rules: [], notes }];
  }
}

/** Rows for a whole section list; fields without a source (plain pickers like "shifted to right / left") carry nothing to review. */
export const describeSections = (widget: NormWidget, sections: readonly { fields: readonly Field[] }[]): NormRow[] =>
  sections.flatMap((s) => s.fields.flatMap((f) => (f.kind === 'repeat' || f.source ? describeField(widget, f) : [])));
