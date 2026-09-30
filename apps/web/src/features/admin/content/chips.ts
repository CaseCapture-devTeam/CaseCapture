/**
 * The pure operations behind the chip editor (add, split, dedupe, rename, move, remove). No React here, so the rules
 * are easy to test: the component only calls these and shows what came back.
 */

export const lc = (s: string): string => s.trim().toLowerCase();

/** Tidy one typed value: trim the ends and collapse runs of spaces/newlines inside it. */
export const tidy = (s: string): string => s.replace(/\s+/g, ' ').trim();

/**
 * Split typed or pasted text into separate values. A comma (English or Arabic), a semicolon or a new line ends a value.
 * With `lines` true only new lines and tabs split (used when a comma may belong to the text).
 */
export function splitInput(raw: string, lines = false): string[] {
  const parts = lines ? raw.split(/[\r\n\t]+/) : raw.split(/[,،;؛\r\n\t]+/);
  return parts.map(tidy).filter((p) => p.length > 0);
}

/** Indexes of the second and later copies of a value (case-insensitive). Those are what the checker flags. */
export function duplicateIndexes(values: readonly string[]): Set<number> {
  const seen = new Set<string>();
  const out = new Set<number>();
  values.forEach((v, i) => {
    const k = lc(v);
    if (!k) return;
    if (seen.has(k)) out.add(i);
    seen.add(k);
  });
  return out;
}

export interface AddResult {
  next: string[];
  added: number;
  /** Values skipped because the list already had them (or they appeared twice in the input). */
  duplicates: number;
  /** Values skipped because they were longer than allowed. */
  tooLong: number;
  /** Values skipped because the list is full. */
  overflow: number;
}

/** Add values to the end of a list, skipping duplicates, over-long values and anything past the list limit. */
export function addChips(list: readonly string[], incoming: readonly string[], opts: { maxLen: number; maxItems?: number }): AddResult {
  const next = [...list];
  const seen = new Set(list.map(lc));
  const res: AddResult = { next, added: 0, duplicates: 0, tooLong: 0, overflow: 0 };
  for (const raw of incoming) {
    const v = tidy(raw);
    if (!v) continue;
    if (v.length > opts.maxLen) res.tooLong += 1;
    else if (seen.has(lc(v))) res.duplicates += 1;
    else if (opts.maxItems !== undefined && next.length >= opts.maxItems) res.overflow += 1;
    else {
      next.push(v);
      seen.add(lc(v));
      res.added += 1;
    }
  }
  return res;
}

export type RenameResult = { ok: true; next: string[] } | { ok: false; reason: 'empty' | 'too_long' | 'duplicate' };

/** Change one value. A value another item already has is refused (only changing the letter case of itself is fine). */
export function renameAt(list: readonly string[], index: number, value: string, maxLen: number): RenameResult {
  const v = tidy(value);
  if (!v) return { ok: false, reason: 'empty' };
  if (v.length > maxLen) return { ok: false, reason: 'too_long' };
  if (list.some((x, i) => i !== index && lc(x) === lc(v))) return { ok: false, reason: 'duplicate' };
  const next = [...list];
  next[index] = v;
  return { ok: true, next };
}

/** Would this value make a duplicate? (For the inline "already in the list" hint.) */
export const isDuplicate = (list: readonly string[], value: string, ignoreIndex?: number): boolean => {
  const k = lc(value);
  return k.length > 0 && list.some((x, i) => i !== ignoreIndex && lc(x) === k);
};

/** Move one item a step earlier (-1) or later (+1). Out-of-range moves return a copy of the list unchanged. */
export function moveItem<T>(list: readonly T[], index: number, dir: -1 | 1): T[] {
  const to = index + dir;
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) return [...list];
  const next = [...list];
  const [item] = next.splice(index, 1);
  next.splice(to, 0, item as T);
  return next;
}

export function removeAt<T>(list: readonly T[], index: number): T[] {
  return list.filter((_, i) => i !== index);
}

/** Put a value back at a position (for "Undo"). Skipped when the list already has it. */
export function insertAt(list: readonly string[], index: number, value: string): string[] {
  if (isDuplicate(list, value)) return [...list];
  const next = [...list];
  next.splice(Math.min(Math.max(index, 0), next.length), 0, value);
  return next;
}

/** Alt+Arrow moves a chip. In a right-to-left page the left arrow means "later", so it flips. 0 = not a move key. */
export function keyMoveDelta(key: string, rtl: boolean): -1 | 1 | 0 {
  if (key !== 'ArrowLeft' && key !== 'ArrowRight') return 0;
  const left = key === 'ArrowLeft';
  return left !== rtl ? -1 : 1;
}

/** React keys that stay stable when chips move: the text, plus a counter for the (flagged) duplicate copies. */
export function chipKeys(values: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return values.map((v) => {
    const k = lc(v);
    const n = seen.get(k) ?? 0;
    seen.set(k, n + 1);
    return n === 0 ? k : `${k}#${n}`;
  });
}
