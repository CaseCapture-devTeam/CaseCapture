import { uid } from '@/lib/text';

/**
 * Ids of options made by a person (the owner in the console, a dentist in My templates): a root is `u_` + 8 base36 characters, a
 * sub-option is its parent's id + a dot + one more such word. They never change after creation; a chart stores the leaf id.
 */
export const newOptionWord = (): string => `u_${uid(8)}`;

/** A fresh id that is not in `taken`, under `parentId` (or a root). */
export function newOptionId(taken: ReadonlySet<string>, parentId?: string, word: () => string = newOptionWord): string {
  for (let i = 0; i < 50; i++) {
    const id = parentId ? `${parentId}.${word()}` : word();
    if (!taken.has(id)) return id;
  }
  // 36^8 possibilities: reaching this means the random source is broken, so fail loudly rather than reuse an id.
  throw new Error('Could not make a new option id');
}
