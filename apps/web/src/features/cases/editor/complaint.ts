/**
 * The chief complaint is one free-text field. Suggestion chips are shortcuts into it: a chip is "on" when its phrase
 * is one of the comma-separated parts of the text, tapping it adds the phrase, tapping again removes just that part.
 */

const SPLIT = /[,،]/;
const norm = (s: string) => s.trim().toLowerCase();

const parts = (text: string) =>
  text
    .split(SPLIT)
    .map((p) => p.trim())
    .filter(Boolean);

/** Is `phrase` one of the parts of the complaint text? (case-insensitive, ignores surrounding spaces) */
export function ccHas(text: string, phrase: string): boolean {
  const want = norm(phrase);
  return !!want && parts(text).some((p) => norm(p) === want);
}

/** Add the phrase when it is missing, remove it when it is there. `ar` joins with the Arabic comma. */
export function ccToggle(text: string, phrase: string, ar = false): { text: string; added: boolean } {
  const want = norm(phrase);
  const sep = ar ? '، ' : ', ';
  if (ccHas(text, phrase)) return { text: parts(text).filter((p) => norm(p) !== want).join(sep), added: false };
  const cur = text.trim().replace(/[,،]\s*$/, '');
  return { text: cur ? `${cur}${sep}${phrase.trim()}` : phrase.trim(), added: true };
}
