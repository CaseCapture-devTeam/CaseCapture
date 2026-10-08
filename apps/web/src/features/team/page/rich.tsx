import { Fragment } from 'react';

/**
 * A sentence with a few bold words. A translated sentence cannot carry markup safely, so the words to bold are wrapped in two private marker characters
 * (`bold`) before they go into the sentence, and `Rich` turns the marked text into <strong> pieces. `plain` gives the same sentence without the markers
 * (for a screen reader's label). Names typed by colleagues pass through as text: nothing here ever builds HTML.
 */

const OPEN = '';
const CLOSE = '';
const MARKERS = /[]/g;
const BOLD = /([^]*)/;

/** Mark `s` as bold inside a sentence. A marker character inside `s` itself (it can only come from a colleague's text) is dropped first. */
export const bold = (s: string): string => `${OPEN}${s.replace(MARKERS, '')}${CLOSE}`;

/** The text with the bold markers removed. */
export const plain = (s: string): string => s.replace(MARKERS, '');

export function Rich({ text }: { text: string }) {
  return (
    <>
      {text.split(BOLD).map((p, i) =>
        p.startsWith(OPEN) ? (
          <strong key={i} className="font-semibold text-ink">
            {plain(p)}
          </strong>
        ) : (
          <Fragment key={i}>{p.replace(MARKERS, '')}</Fragment>
        ),
      )}
    </>
  );
}
