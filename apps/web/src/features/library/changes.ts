/**
 * A leaf that lets the places that write the library (a saved or deleted template, a used chip, a photo correction) say "the library changed"
 * without importing the sync engine (which imports the stores that import them). The engine registers itself here while it runs; otherwise
 * the call does nothing.
 *
 *  - 'template': a template was saved or deleted (sent about 5 seconds later: it is a deliberate act and worth sharing quickly);
 *  - 'toothOptions': the dentist's own tooth-chart options changed (a deliberate act like a saved template: sent about 5 seconds later);
 *  - 'learning': a chip was used, pinned, hidden or forgotten, a case taught the app new pairs, a photo was corrected, or the learning was reset
 *    (sent about a minute later: these happen all the time and are only a ranking hint).
 */
export type LibraryChangeKind = 'template' | 'learning' | 'toothOptions';

let handler: ((kind: LibraryChangeKind) => void) | null = null;

export function setLibraryChangeHandler(fn: ((kind: LibraryChangeKind) => void) | null): void {
  handler = fn;
}

export function noteLibraryChange(kind: LibraryChangeKind): void {
  handler?.(kind);
}
