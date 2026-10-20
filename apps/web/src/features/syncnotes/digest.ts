import { EXCLUDED_FIELDS, EXCLUDED_WIDGETS } from './diff';
import { isObj } from './model';

/**
 * The fingerprint of the part of a case that notes carry. The sending device puts it in every batch (worked out on the case AFTER the batch); a receiver that has applied exactly the same
 * notes as the sender must hold the same fingerprint, or something went wrong (a note lost, a rule that disagrees, a change made some other way): then it asks Google Drive for the whole case.
 *
 * "Empty" is the same as "absent" here (an empty object or list is left out): taking a point away from a record that then stays an empty record is the same case.
 */

function canon(x: unknown): string | null {
  if (x === undefined || typeof x === 'function' || typeof x === 'symbol') return null;
  if (x === null || typeof x !== 'object') {
    if (typeof x === 'number' && !Number.isFinite(x)) return 'null';
    return JSON.stringify(x);
  }
  if (Array.isArray(x)) {
    if (x.length === 0) return null;
    const parts: string[] = [];
    for (const item of x) parts.push(canon(item) ?? 'null');
    return `[${parts.join(',')}]`;
  }
  if (!isObj(x)) return null;
  const keys = Object.keys(x).sort();
  const parts: string[] = [];
  for (const k of keys) {
    const c = canon(x[k]);
    if (c !== null) parts.push(`${JSON.stringify(k)}:${c}`);
  }
  return parts.length === 0 ? null : `{${parts.join(',')}}`;
}

/** The note-carrying part of a case as one canonical text (keys sorted, empty things left out, lists in order). */
export function canonicalCase(doc: unknown): string {
  if (!isObj(doc)) return '';
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(doc)) if (!EXCLUDED_FIELDS.has(k)) out[k] = doc[k];
  if (isObj(out.widgets)) out.widgets = Object.fromEntries(Object.entries(out.widgets).filter(([k]) => !EXCLUDED_WIDGETS.has(k)));
  return canon(out) ?? '';
}

/** FNV-1a over the UTF-16 units of a text: 32 bits, fast, no dependency. */
export function hash32(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export const digestOf = (doc: unknown): number => hash32(canonicalCase(doc));
