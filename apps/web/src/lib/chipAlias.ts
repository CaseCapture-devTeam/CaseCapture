/**
 * Suggestion chips that were RENAMED. A chip is identified by its text (stored cases hold the text, learned suggestions and the
 * "hidden" mark are filed under the lower-cased text, templates and published content carry it in their lists), so a rename would
 * otherwise show the old and the new wording as two different chips, bring back one the dentist dismissed, and lose its usage.
 *
 * This table says that an old wording and the current one are the SAME chip. It is only ever read, never written into stored data:
 * a case keeps the words it was saved with, and nothing needs a migration. Keys are the old wording, lower-cased and trimmed.
 * Add a line here whenever a chip is renamed; never remove one.
 */
export const CHIP_ALIASES: Readonly<Record<string, string>> = {
  // The licensed screening tool's name was replaced by plain wording (the sleep screening record counts the same factors).
  'stop-bang ≥ 3': 'OSA risk factors ≥ 3',
  'stop-bang >= 3': 'OSA risk factors ≥ 3',
};

const norm = (v: string): string => v.trim().toLowerCase();

/** The text to compare chips by: lower-cased, and an old wording mapped to the current one. */
export function chipKey(value: string): string {
  const k = norm(value);
  const now = CHIP_ALIASES[k];
  return now !== undefined ? norm(now) : k;
}

/** Are these two texts the same chip (ignoring case, and treating a renamed chip's old and new wording as one)? */
export const sameChip = (a: string, b: string): boolean => chipKey(a) === chipKey(b);

/** The current wording of a chip: the new text for a renamed one, otherwise the text as it is. */
export function currentChipText(value: string): string {
  const now = CHIP_ALIASES[norm(value)];
  return now !== undefined ? now : value;
}

/** Every spelling that means the same chip as `value` (itself first), so stored records filed under an old spelling can be found. */
export function chipSpellings(value: string): string[] {
  const key = chipKey(value);
  const out = [value];
  const add = (s: string) => {
    if (!out.some((x) => norm(x) === norm(s))) out.push(s);
  };
  for (const [old, now] of Object.entries(CHIP_ALIASES)) if (norm(now) === key) { add(now); add(old); }
  return out;
}

/** A list of chip texts in their current wording, with a chip that now appears twice (old and new spelling) kept once, in its first place. */
export function currentChipList(list: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of list) {
    const k = chipKey(v);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(currentChipText(v));
  }
  return out;
}
