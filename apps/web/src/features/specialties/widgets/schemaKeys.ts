/**
 * The "shape" of a tool's schema: every field key, its kind and the values it accepts. Two uses:
 *   1. a committed baseline (`schemaKeys.baseline.json`) that proves the keys of a shipped tool never move;
 *   2. the rule a later Settings tab must obey: a schema may only ADD keys and options, never rename or delete them
 *      (`additiveViolations`), because every stored case refers to them.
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
}

export interface SchemaShape {
  version: number;
  fields: Record<string, FieldShape>;
}

function shapeOf(f: Field): FieldShape {
  const out: FieldShape = { kind: f.kind };
  if (f.kind === 'select' || f.kind === 'proposal') out.options = f.options.map((o) => o.value).sort();
  if (f.kind === 'score') out.items = f.items.map((i) => i.key).sort();
  if (f.kind === 'repeat') out.children = Object.fromEntries(f.fields.map((c) => [c.key, shapeOf(c)]));
  return out;
}

/** Keys (in sorted order, so the JSON is stable) of every field of a schema, sections ignored. */
export function schemaShape(def: WidgetSchema): SchemaShape {
  const entries = def.sections.flatMap((s) => s.fields.map((f): [string, FieldShape] => [f.key, shapeOf(f)]));
  return { version: def.version, fields: Object.fromEntries(entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) };
}

function compare(path: string, before: FieldShape, after: FieldShape | undefined, out: string[]) {
  if (!after) {
    out.push(`${path}: removed or renamed`);
    return;
  }
  if (before.kind !== after.kind) out.push(`${path}: kind changed from ${before.kind} to ${after.kind}`);
  for (const o of before.options ?? []) if (!after.options?.includes(o)) out.push(`${path}: option "${o}" removed or renamed`);
  for (const i of before.items ?? []) if (!after.items?.includes(i)) out.push(`${path}: item "${i}" removed or renamed`);
  for (const [k, child] of Object.entries(before.children ?? {})) compare(`${path}.${k}`, child, after.children?.[k], out);
}

/** What changed between a shipped schema and its next version that is NOT an addition. Empty = the next version only adds. */
export function additiveViolations(before: SchemaShape, after: SchemaShape): string[] {
  const out: string[] = [];
  if (after.version < before.version) out.push(`version went down from ${before.version} to ${after.version}`);
  for (const [k, f] of Object.entries(before.fields)) compare(k, f, after.fields[k], out);
  return out;
}
