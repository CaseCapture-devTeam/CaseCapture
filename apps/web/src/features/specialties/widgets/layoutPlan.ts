/**
 * Which fields of a section sit together. Reads only the layout hints of the schema (`FieldLayout`): a unit is either one field on its
 * own, or a few neighbours that read as one thing (right / left, upper / lower, a value and its side). Pure: no React, no storage.
 */
import type { Field } from './schema';

export interface LayoutUnit {
  /** `single`: one field, laid out by its kind. `pair`: two or more fields drawn side by side in one panel, never split across rows. */
  kind: 'single' | 'pair';
  fields: Field[];
}

/** Group the (already visible) fields of a section into units, in their schema order. Never reorders and never drops a field. */
export function planUnits(fields: readonly Field[]): LayoutUnit[] {
  const out: LayoutUnit[] = [];
  let pairId: string | undefined;
  for (const f of fields) {
    const last = out[out.length - 1];
    const lay = f.layout;
    // a field that belongs with another one joins the unit that ends with it
    if (lay?.with && last && last.fields.some((x) => x.key === lay.with)) {
      last.kind = 'pair';
      last.fields.push(f);
      continue;
    }
    // neighbours with the same pair id join the open pair
    if (lay?.pair && last && pairId === lay.pair && last.kind === 'pair') {
      last.fields.push(f);
      continue;
    }
    if (lay?.pair) {
      out.push({ kind: 'pair', fields: [f] });
      pairId = lay.pair;
    } else {
      out.push({ kind: 'single', fields: [f] });
      pairId = undefined;
    }
  }
  // a pair that kept only one visible member (the other is hidden or in an analysis that is off) is just a field
  return out.map((u) => (u.fields.length < 2 ? { kind: 'single', fields: u.fields } : u));
}
