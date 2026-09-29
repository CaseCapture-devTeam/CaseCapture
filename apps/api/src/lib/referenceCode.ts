import { randomInt } from 'node:crypto';

/** Crockford base32: no I, L, O or U, so a code read aloud or from a screenshot cannot be confused. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export const REFERENCE_CODE_RE = /^CC-[0-9A-HJKMNP-TV-Z]{5}$/;

/** A payment reference the dentist writes in the transfer note, e.g. CC-7F3K2. Uses a cryptographic RNG. */
export function generateReferenceCode(): string {
  let code = '';
  for (let i = 0; i < 5; i++) code += ALPHABET[randomInt(ALPHABET.length)];
  return `CC-${code}`;
}
