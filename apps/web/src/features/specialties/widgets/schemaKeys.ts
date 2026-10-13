/**
 * The "shape" of a tool's schema: every field key, its kind and the values it accepts. Two uses:
 *   1. a committed baseline (`schemaKeys.baseline.json`) that proves the keys of a shipped tool never move;
 *   2. the rule a later Settings tab must obey: a schema may only ADD keys and options, never rename or delete them
 *      (`additiveViolations`), because every stored case refers to them.
 * Besides keys and options the shape records what else a saved case depends on: the entry range of a number (a later version may
 * widen it, never narrow it), a field that was hidden (only for a proposal that took its place), the older key a proposal reads, the
 * analysis sets and the sets that are on by default (these may only grow, by a set that is new).
 * Pure: no React, no storage.
 */
import type { Field, WidgetSchema } from './schema';

export interface FieldShape {
  kind: Field['kind'];
  /** Option values of a choice or proposal. */
  options?: string[];
  /** Item keys of a yes/no score. */
  items?: string[];
  /** The fields of a repeat group, by key. */
  children?: Record<string, FieldShape>;
  /** The entry range of a number: a later version may widen it, never narrow it (a saved value could stop fitting). */
  min?: number;
  max?: number;
  /** Not drawn in the form or the exports any more (it keeps parsing). Only allowed when a proposal took its place (`legacyKey`). */
  hidden?: true;
  /** A proposal that reads an older key of the same group while it has no value of its own. */
  legacyKey?: string;
}

export interface SchemaShape {
  version: number;
  fields: Record<string, FieldShape>;
  /** The analysis sets (id → the fields each holds) and the ones that are on until the dentist chooses. */
  sets?: Record<string, string[]>;
  defaultSets?: string[];
}

function shapeOf(f: Field): FieldShape {
  const out: FieldShape = { kind: f.kind };
  if (f.kind === 'select' || f.kind === 'proposal') out.options = f.options.map((o) => o.value).sort();
  if (f.kind === 'score') out.items = f.items.map((i) => i.key).sort();
  if (f.kind === 'repeat') out.children = Object.fromEntries(f.fields.map((c) => [c.key, shapeOf(c)]));
  if (f.kind === 'number' || f.kind === 'computed') {
    out.min = f.min;
    out.max = f.max;
  }
  if (f.hidden) out.hidden = true;
  if (f.kind === 'proposal' && f.legacyKey) out.legacyKey = f.legacyKey;
  return out;
}

/** Keys (in sorted order, so the JSON is stable) of every field of a schema, sections ignored. */
export function schemaShape(def: WidgetSchema): SchemaShape {
  const entries = def.sections.flatMap((s) => s.fields.map((f): [string, FieldShape] => [f.key, shapeOf(f)]));
  const fields = Object.fromEntries(entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  if (!def.sets) return { version: def.version, fields };
  return {
    version: def.version,
    fields,
    sets: Object.fromEntries(def.sets.map((x) => [x.id, [...x.fields].sort()])),
    defaultSets: [...(def.defaultSets ?? [def.sets[0].id])].sort(),
  };
}

function compare(path: string, before: FieldShape, after: FieldShape | undefined, siblings: Record<string, FieldShape>, out: string[]) {
  if (!after) {
    out.push(`${path}: removed or renamed`);
    return;
  }
  if (before.kind !== after.kind) out.push(`${path}: kind changed from ${before.kind} to ${after.kind}`);
  for (const o of before.options ?? []) if (!after.options?.includes(o)) out.push(`${path}: option "${o}" removed or renamed`);
  for (const i of before.items ?? []) if (!after.items?.includes(i)) out.push(`${path}: item "${i}" removed or renamed`);
  // a range may only get wider: a value saved under the old range must still fit
  if (before.min !== undefined && after.min !== undefined && after.min > before.min) out.push(`${path}: minimum raised from ${before.min} to ${after.min} (saved values could stop fitting)`);
  if (before.max !== undefined && after.max !== undefined && after.max < before.max) out.push(`${path}: maximum lowered from ${before.max} to ${after.max} (saved values could stop fitting)`);
  // a field may be hidden only because a proposal now reads it (legacyKey): otherwise its saved values would vanish from the exports
  const key = path.split('.').pop();
  if (after.hidden && !before.hidden && !Object.values(siblings).some((s) => s.legacyKey === key)) out.push(`${path}: hidden with no proposal that reads it (legacyKey)`);
  if (before.legacyKey !== undefined && after.legacyKey !== before.legacyKey) out.push(`${path}: legacyKey "${before.legacyKey}" dropped or changed (old values would stop reading)`);
  for (const [k, child] of Object.entries(before.children ?? {})) compare(`${path}.${k}`, child, after.children?.[k], after.children ?? {}, out);
}

/** What changed between a shipped schema and its next version that is NOT an addition. Empty = the next version only adds. */
export function additiveViolations(before: SchemaShape, after: SchemaShape): string[] {
  const out: string[] = [];
  if (after.version < before.version) out.push(`version went down from ${before.version} to ${after.version}`);
  for (const [k, f] of Object.entries(before.fields)) compare(k, f, after.fields[k], after.fields, out);
  // analysis sets: none may go, none may lose a measurement, and the sets that are on by default stay the same (old cases show what they showed)
  for (const [id, fields] of Object.entries(before.sets ?? {})) {
    const now = after.sets?.[id];
    if (!now) out.push(`set "${id}": removed or renamed`);
    else for (const f of fields) if (!now.includes(f)) out.push(`set "${id}": measurement "${f}" removed from the set`);
  }
  // The sets that are on by default may only GROW, and only by a set that is new (it has no history in saved cases): a default set going off, or
  // an analysis that already existed being switched on by default, would make old cases show other analyses.
  if (before.defaultSets) {
    const now = after.defaultSets ?? [];
    const lost = before.defaultSets.filter((id) => !now.includes(id));
    const switchedOn = now.filter((id) => !before.defaultSets!.includes(id) && id in (before.sets ?? {}));
    if (lost.length || switchedOn.length) {
      out.push(`default sets changed from [${before.defaultSets.join(', ')}] to [${now.join(', ')}] (old cases would show other analyses)`);
    }
  }
  return out;
}
