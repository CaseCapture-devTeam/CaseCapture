import {
  OWN_FIELD_LIMIT,
  OWN_LABEL_MAX,
  OWN_OPTIONS_MAX,
  OWN_OPTIONS_MIN,
  OWN_OPTION_MAX,
  OWN_UNIT_MAX,
  type ClinicalConfig,
  type ToolSetting,
} from '@/features/specialties/widgets/clinicalConfig';
import { applySettings, bandId, editableFields, normEdges } from '@/features/specialties/widgets/customSchema';
import { compareNorm, condMatches, round, type Cond, type ComputedField, type NumberField, type WidgetSchema } from '@/features/specialties/widgets/schema';
import { eqi } from '@/lib/text';

/**
 * Checking a template's clinical section. A section with a problem is not saved (like any other section of the template); the Settings tab
 * shows each problem next to the field it belongs to, found by its `path`.
 */

export interface ClinicalIssue {
  /**
   * `clinical.<toolId>.own.<n>.label`, `clinical.<toolId>.norm.<key>`, `clinical.<toolId>.band.<key>.<bandId>`,
   * `clinical.<toolId>.field.<key>` … (the Settings tab finds its field by this path).
   */
  path: string;
  code:
    | 'empty'
    | 'long'
    | 'duplicate'
    | 'few'
    | 'many'
    | 'badNumber'
    | 'badRange'
    | 'badSpread'
    | 'tooMany'
    /** A norm or limit outside what the field accepts (its allowed range). */
    | 'outOfRange'
    /** More digits than the field shows. */
    | 'precision'
    /** The limits of a field's bands no longer follow each other in the order they are checked. */
    | 'order'
    /** A limit that is the edge of the normal range was changed without the normal range (or the other way round). */
    | 'mismatch'
    /** A band that flags a reading can no longer be reached by any value. */
    | 'unreachable';
}

const tidy1 = (s: string) => s.replace(/\s+/g, ' ').trim();

type NumericField = NumberField | ComputedField;
const LIMITS = ['gt', 'gte', 'lt', 'lte'] as const;

/** The index of the band that is shown for a value: the first that fits (a band with a `given` condition is not part of this check). */
function firstBand(f: NumericField, v: number): number {
  const cmp = f.norm && !('general' in f.norm) ? compareNorm(v, f.norm) : undefined;
  return (f.bands ?? []).findIndex((b) => !b.given && (b.when ? condMatches(b.when, v) : b.at !== undefined && cmp?.at === b.at));
}

/** Values worth trying for a field: its range ends, every limit and norm edge, and the points around and between them. */
function samples(f: NumericField): number[] {
  const pts = new Set<number>([f.min, f.max]);
  for (const b of f.bands ?? []) for (const k of LIMITS) if (b.when?.[k] !== undefined) pts.add(b.when[k]!);
  if (f.norm && !('general' in f.norm)) {
    const e = normEdges(f.norm);
    pts.add(e.lo);
    pts.add(e.hi);
  }
  const sorted = [...pts].filter((p) => p >= f.min && p <= f.max).sort((a, b) => a - b);
  const out = new Set<number>(sorted);
  for (let i = 0; i + 1 < sorted.length; i++) {
    out.add((sorted[i]! + sorted[i + 1]!) / 2);
    out.add(Math.min(sorted[i]! + 1e-4, f.max));
    out.add(Math.max(sorted[i + 1]! - 1e-4, f.min));
  }
  return [...out];
}

const reachable = (f: NumericField): Set<number> => new Set(samples(f).map((v) => firstBand(f, v)).filter((i) => i >= 0));

const limitsOf = (b: { when?: Cond }): [string, number][] => (b.when ? LIMITS.filter((k) => b.when![k] !== undefined).map((k): [string, number] => [k, b.when![k]!]) : []);

/** The problems with the edited norms and limits of ONE tool, found against its standard schema. */
function checkEdits(schema: WidgetSchema, t: ToolSetting): ClinicalIssue[] {
  const out: ClinicalIssue[] = [];
  if (!t.edits) return out;
  const eff = applySettings(schema, t).plain;
  const std = new Map(schema.sections.flatMap((s) => [...s.fields]).map((f) => [f.key, f] as const));
  const mine = new Map(eff.sections.flatMap((s) => [...s.fields]).map((f) => [f.key, f] as const));
  const info = new Map(editableFields(schema).map((f) => [f.key, f] as const));
  for (const [key, e] of Object.entries(t.edits)) {
    const ed = info.get(key);
    const sf = std.get(key) as NumericField | undefined;
    const ef = mine.get(key) as NumericField | undefined;
    if (!ed || !sf || !ef) continue; // an edit that no longer matches is named by `staleEdits` and ignored
    const exact = (n: number) => Math.abs(round(n, ed.decimals) - n) < 1e-9;
    const inside = (n: number) => n >= ed.min && n <= ed.max;
    const mark = out.length;

    const n = e.norm;
    const normPath = `clinical.${t.id}.norm.${key}`;
    if (n && ed.norm && !ed.normLocked) {
      const nums = 'mean' in n ? [n.mean, n.sd] : [n.low, n.high];
      const anchor = 'mean' in n ? [n.mean] : [n.low, n.high];
      if (nums.every(Number.isFinite)) {
        if (!anchor.every(inside)) out.push({ path: normPath, code: 'outOfRange' });
        else if (!nums.every(exact)) out.push({ path: normPath, code: 'precision' });
      }
    }
    for (const [id, lim] of Object.entries(e.bands ?? {})) {
      const band = ed.bands.find((b) => b.id === id) ?? ed.bands.find((b) => String(b.index) === id);
      if (!band) continue;
      const path = `clinical.${t.id}.band.${key}.${band.id}`;
      const nums = Object.values(lim).filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
      if (!nums.every(inside)) out.push({ path, code: 'outOfRange' });
      else if (!nums.every(exact)) out.push({ path, code: 'precision' });
    }
    if (out.length > mark) continue; // the numbers themselves are wrong: the checks below would only repeat it

    // the limits keep their order: what was below another limit in the standard is not above it now (the first band that fits wins)
    const stdPts = (sf.bands ?? []).flatMap((b) => limitsOf(b));
    const effPts = (ef.bands ?? []).flatMap((b) => limitsOf(b));
    const swapped = stdPts.some(([, a], i) => stdPts.some(([, b], j) => a < b && effPts[i]![1] > effPts[j]![1] + 1e-9));
    if (swapped) out.push({ path: `clinical.${t.id}.field.${key}`, code: 'order' });

    // a limit that is the edge of the normal range moves together with it
    if (ed.norm && !ed.normLocked && sf.norm && ef.norm && !('general' in sf.norm) && !('general' in ef.norm)) {
      const se = normEdges(sf.norm);
      const ee = normEdges(ef.norm);
      let broken = false;
      (sf.bands ?? []).forEach((b, i) => {
        if (!b.when || b.given) return;
        for (const [k, v] of limitsOf(b)) {
          const edge = Math.abs(v - se.lo) < 1e-9 ? ee.lo : Math.abs(v - se.hi) < 1e-9 ? ee.hi : undefined;
          const now = ef.bands?.[i]?.when?.[k as keyof Cond];
          if (edge !== undefined && now !== undefined && Math.abs(now - edge) > 1e-9) broken = true;
        }
      });
      if (broken) out.push({ path: normPath, code: 'mismatch' });
    }

    // a band that flags a reading must still be reachable by some value
    const before = reachable(sf);
    const after = reachable(ef);
    (sf.bands ?? []).forEach((b, i) => {
      if (b.tone === 'flag' && !b.given && before.has(i) && !after.has(i)) {
        out.push({ path: `clinical.${t.id}.band.${key}.${b.when ? bandId(b.when) : `at${i}`}`, code: 'unreachable' });
      }
    });
  }
  return out;
}

/**
 * The problems in a clinical section. `schemaOf` gives a tool's standard schema (when it is loaded) for the checks of the edited norms and
 * limits (inside the field's range, in order, still reachable); without it only the checks that need no schema are made.
 */
export function validateClinical(cfg: ClinicalConfig | undefined, schemaOf?: (toolId: string) => WidgetSchema | undefined): ClinicalIssue[] {
  const out: ClinicalIssue[] = [];
  if (!cfg) return out;
  for (const t of cfg.tools) {
    const own = t.own ?? [];
    if (own.filter((o) => !o.retired).length > OWN_FIELD_LIMIT) out.push({ path: `clinical.${t.id}.own`, code: 'tooMany' });
    const labels: string[] = [];
    own.forEach((o, n) => {
      if (o.retired) return; // a retired field is out of the way: no name is asked of it
      const base = `clinical.${t.id}.own.${n}`;
      const label = tidy1(o.label);
      if (!label) out.push({ path: `${base}.label`, code: 'empty' });
      else if (label.length > OWN_LABEL_MAX) out.push({ path: `${base}.label`, code: 'long' });
      else if (labels.some((l) => eqi(l, label))) out.push({ path: `${base}.label`, code: 'duplicate' });
      labels.push(label);
      if (o.kind === 'number' && o.unit && tidy1(o.unit).length > OWN_UNIT_MAX) out.push({ path: `${base}.unit`, code: 'long' });
      if (o.kind === 'choice') {
        const all = o.options ?? [];
        const names: string[] = [];
        let blank = false;
        all.forEach((c, m) => {
          if (c.retired) return;
          const name = tidy1(c.label);
          if (!name) {
            blank = true;
            out.push({ path: `${base}.options.${m}`, code: 'empty' });
          } else if (name.length > OWN_OPTION_MAX) out.push({ path: `${base}.options.${m}`, code: 'long' });
          else if (names.some((x) => eqi(x, name))) out.push({ path: `${base}.options.${m}`, code: 'duplicate' });
          names.push(name);
        });
        if (all.filter((c) => !c.retired).length < OWN_OPTIONS_MIN && !blank) out.push({ path: `${base}.options`, code: 'few' });
        if (all.length > OWN_OPTIONS_MAX) out.push({ path: `${base}.options`, code: 'many' });
      }
    });
    for (const [key, e] of Object.entries(t.edits ?? {})) {
      const n = e.norm;
      if (n) {
        if ('mean' in n) {
          if (!Number.isFinite(n.mean) || !Number.isFinite(n.sd)) out.push({ path: `clinical.${t.id}.norm.${key}`, code: 'badNumber' });
          else if (!(n.sd > 0)) out.push({ path: `clinical.${t.id}.norm.${key}`, code: 'badSpread' });
        } else if (!Number.isFinite(n.low) || !Number.isFinite(n.high)) out.push({ path: `clinical.${t.id}.norm.${key}`, code: 'badNumber' });
        else if (!(n.low < n.high)) out.push({ path: `clinical.${t.id}.norm.${key}`, code: 'badRange' });
      }
      for (const [band, lim] of Object.entries(e.bands ?? {})) {
        const values = Object.values(lim);
        const path = `clinical.${t.id}.band.${key}.${band}`;
        if (values.some((v) => typeof v !== 'number' || !Number.isFinite(v))) out.push({ path, code: 'badNumber' });
        else {
          const lo = lim.gt ?? lim.gte;
          const hi = lim.lt ?? lim.lte;
          if (lo !== undefined && hi !== undefined && !(lo < hi)) out.push({ path, code: 'badRange' });
        }
      }
    }
    const schema = t.edits ? schemaOf?.(t.id) : undefined;
    if (schema) out.push(...checkEdits(schema, t));
  }
  return out;
}

/** The labels a dentist typed, tidied the way they are stored and shown (spaces collapsed). */
export const tidyLabel = tidy1;
