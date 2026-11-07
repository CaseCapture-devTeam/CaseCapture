/** Pure helpers of the review list: which rows start ticked, how typed numbers are read and checked, which alternatives are offered. */
import type { CephKey, CephReading } from '@/features/photos/cephParse';
import { CEPH_SCHEMA } from '../tools/cephSchema';
import { formatNumber, parseNumber } from '../schema';

export type CephField = NonNullable<ReturnType<typeof fieldOf>>;

const FIELDS = new Map(
  CEPH_SCHEMA.sections.flatMap((s) => s.fields.flatMap((f) => (f.kind === 'number' || f.kind === 'computed' ? [[f.key as CephKey, f] as const] : []))),
);

/** The widget's definition of a measurement (abbreviation, name, unit, range, decimals). */
export function fieldOf(key: CephKey) {
  return FIELDS.get(key);
}

/** Two values that print the same at the widget's precision. */
export const sameValue = (a: number, b: number): boolean => Math.abs(a - b) < 0.05;

/**
 * THE rule for what starts ticked. Only a reading that was double-checked (exact PDF text, two agreeing reads or arithmetic), whose
 * name was matched exactly, with nothing to warn about, into a field that is empty now. Everything else starts unticked, and a
 * "replace" row (the field already has a value) is never pre-ticked.
 */
export function shouldPreTick(r: CephReading, now: number | undefined): boolean {
  return r.verified !== 'none' && r.labelMatch === 'exact' && r.flags.length === 0 && now === undefined;
}

export type Entry = { state: 'empty' } | { state: 'invalid' } | { state: 'valid'; value: number };

/** What the dentist typed: empty, not a number / outside the field's range, or a number. Accepts "82,5", "−3", "–3". */
export function readEntry(text: string, key: CephKey): Entry {
  if (text.trim() === '') return { state: 'empty' };
  const n = parseNumber(text);
  const f = fieldOf(key);
  if (n === undefined || !f) return { state: 'invalid' };
  if (n < f.min || n > f.max) return { state: 'invalid' };
  return { state: 'valid', value: n };
}

/** A value as the input shows it (no unit; the decimals of the field). */
export function entryText(value: number, key: CephKey): string {
  return formatNumber(value, fieldOf(key)?.decimals ?? 1);
}

/** The other values a reading may hold (best first) that are not the one shown now. */
export function chipValues(r: CephReading | undefined, shown: number | undefined): number[] {
  if (!r) return [];
  const out: number[] = [];
  for (const v of [r.value, ...(r.alternatives ?? [])]) {
    if (shown !== undefined && sameValue(v, shown)) continue;
    if (!out.some((o) => sameValue(o, v))) out.push(v);
  }
  return out;
}

/** The measurements to list: those of the analyses in use, anything else the report held, and rows moved by the dentist. */
export function wantedKeys(keys: readonly CephKey[], parse: { readings: readonly CephReading[] } | undefined, extra: Iterable<CephKey> = []): CephKey[] {
  return [...new Set<CephKey>([...keys, ...(parse?.readings.map((r) => r.key) ?? []), ...extra])].filter((k) => fieldOf(k));
}

/** What a row's text means now: the number it holds (if valid), and how it compares with what the widget has. */
export function rowStatus(text: string, key: CephKey, now: number | undefined) {
  const entry = readEntry(text, key);
  const value = entry.state === 'valid' ? entry.value : undefined;
  const unchanged = value !== undefined && now !== undefined && sameValue(now, value);
  const replace = value !== undefined && now !== undefined && !unchanged;
  return { entry, value, unchanged, replace };
}
