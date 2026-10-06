import type { LabelWording, PlainWords, WordingMap } from './types.js';

/**
 * The key a chip's plain-words twin is filed under: the chip's text, trimmed and lower-cased.
 *
 * This mirrors ONLY the plain normalisation of the web app's `chipKey` (apps/web/src/lib/chipAlias.ts). It does NOT apply that file's
 * rename table (CHIP_ALIASES): shared must not import from the web app. A caller that may hold a chip saved under an OLD wording should
 * pass it through the web app's `currentChipText` first; every entry here is filed under the chip's CURRENT wording.
 */
export function wordingKey(text: string): string {
  return text.trim().toLowerCase();
}

/** One line of a specialty's wording file: the chip exactly as the dentist sees it, its English twin and its Arabic twin. */
export type WordingRow = readonly [chip: string, en: string, ar: string];

/**
 * Build a specialty's `WordingMap` from readable rows (the chip text is written as it appears in the app; the key is made here).
 * A chip written twice is a mistake in the wording file, so it throws instead of silently keeping one.
 */
export function wordingMap(rows: readonly WordingRow[]): WordingMap {
  const map: WordingMap = {};
  for (const [chip, en, ar] of rows) {
    const key = wordingKey(chip);
    if (Object.hasOwn(map, key)) throw new Error(`Patient wording: the chip "${chip}" is written twice`);
    const words: PlainWords = { en, ar };
    map[key] = words;
  }
  return map;
}

/** The labels of one specialty: every steps column label (stage names) and every plan row label, each with its plain English and Arabic. */
export function labelWording(parts: { stages: readonly WordingRow[]; planRows: readonly WordingRow[] }): LabelWording {
  return { stage: wordingMap(parts.stages), planRow: wordingMap(parts.planRows) };
}
