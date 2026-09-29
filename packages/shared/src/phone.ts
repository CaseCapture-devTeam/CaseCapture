const ARABIC_INDIC_DIGITS: Record<string, string> = {
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
};

/** Replace Arabic-Indic digits with ASCII digits and strip spaces/dashes/parentheses. */
function cleanDigits(input: string): string {
  let out = '';
  for (const ch of input.trim()) {
    if (ch in ARABIC_INDIC_DIGITS) {
      out += ARABIC_INDIC_DIGITS[ch];
    } else if (ch === ' ' || ch === '-' || ch === '(' || ch === ')' || ch === ' ') {
      // drop separators
    } else {
      out += ch;
    }
  }
  return out;
}

const EGYPT_LOCAL_RE = /^01[0125]\d{8}$/;
const INTL_PLUS_RE = /^\+\d{8,15}$/;

/**
 * Normalize a phone number to E.164 form, or return null when it cannot be
 * confidently parsed. Handles Arabic-Indic digits, Egyptian local mobile
 * numbers (01[0125]XXXXXXXX), 00-prefixed international numbers, and
 * already-international `+`-prefixed numbers.
 */
export function normalizePhone(input: string): string | null {
  if (!input) return null;
  const cleaned = cleanDigits(input);
  if (!cleaned) return null;

  if (EGYPT_LOCAL_RE.test(cleaned)) {
    return `+20${cleaned.slice(1)}`;
  }

  if (cleaned.startsWith('00')) {
    const rest = cleaned.slice(2);
    const candidate = `+${rest}`;
    return INTL_PLUS_RE.test(candidate) ? candidate : null;
  }

  if (cleaned.startsWith('+')) {
    return INTL_PLUS_RE.test(cleaned) ? cleaned : null;
  }

  return null;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Distinguish an email address from a phone number/other identifier. */
export function isEmail(value: string): boolean {
  return EMAIL_RE.test(value.trim());
}
