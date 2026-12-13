import { scrubText, shortHash } from '@casecapture/shared';

/**
 * Scrubbing for problem reports. {@link scrubText} (shared with the server, which repeats it) masks e-mails, addresses, long digit runs, long keys and 12-character ids.
 * On top of it, an error message the app wrote itself is made safer still: text in quotes that is not a plain name of something in the code (`reading 'length'`) and every run of
 * Arabic letters are masked, because the only place a patient's name could have slipped into an error message is as quoted text or as Arabic text.
 */

const QUOTED = /(["'`])([^"'`]{1,200})\1/g;
const IDENTIFIER = /^[A-Za-z_$][\w$.-]{0,40}$/;
const ARABIC_RUN = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]+(?:\s+[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]+)*/g;

/** The text of an error message or a detail line, safe to keep. */
export function scrubMessage(input: unknown, max = 200): string {
  const first = typeof input === 'string' ? input : input instanceof Error ? input.message : String(input ?? '');
  const masked = first.replace(QUOTED, (_all, q: string, inner: string) => (IDENTIFIER.test(inner) ? `${q}${inner}${q}` : `${q}[text]${q}`)).replace(ARABIC_RUN, '[text]');
  return scrubText(masked, max);
}

/**
 * A short code the app itself made (`timeout_drive`, `server_503`, `rate_limited`): lower-case words with underscores, nothing else. Anything that does not look like one becomes `other`,
 * so a stray text (a name, a number) can never travel in a field that is meant to hold a code.
 */
export function codeWord(input: unknown, fallback = 'other'): string {
  return typeof input === 'string' && /^[a-z][a-z0-9_]{0,39}$/.test(input) ? input : fallback;
}

/** A name such as `TypeError`: letters and digits only, 40 at most. */
export function safeName(input: unknown, fallback = 'Error'): string {
  const text = typeof input === 'string' ? input.replace(/[^A-Za-z0-9_]/g, '').slice(0, 40) : '';
  return text || fallback;
}

/** A page address as a pattern: `/cases/ab12cd34ef56/edit` -> `/cases/:id/edit`. Only the path, never a query or a fragment. */
export function routePattern(pathname: string): string {
  const parts = pathname.split(/[?#]/)[0]!.split('/').slice(0, 6);
  return (
    parts
      .map((seg) => (seg.length >= 8 && /\d/.test(seg) ? ':id' : /^\d+$/.test(seg) ? ':n' : seg.length > 24 ? ':id' : seg.replace(/[^A-Za-z0-9_.-]/g, '')))
      .join('/')
      .slice(0, 80) || '/'
  );
}

/** The names of the components in a React component stack (`at Foo (file...)`): names only, at most 6. */
export function componentNames(stack: unknown): string[] {
  if (typeof stack !== 'string') return [];
  const out: string[] = [];
  for (const line of stack.split('\n')) {
    const m = /^\s*at\s+([A-Z][A-Za-z0-9_$]{0,40})/.exec(line);
    if (m) out.push(m[1]!);
    if (out.length >= 6) break;
  }
  return out;
}

/** A signature part for an error: a stable 6-character hash of the message with every number made a `#`, so the same mistake with other numbers is one group. */
export function messageKey(message: string): string {
  return shortHash(scrubMessage(message, 200).replace(/\d+/g, '#'));
}
