import { sameChip } from './chipAlias';

export function esc(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** A doctor/professor title at the start of a name, in English or Arabic ("Dr", "Dr.", "د.", "د/", "دكتور", "الدكتورة", "أ.د"...). */
const DOCTOR_TITLE = /^(?:dr|prof|professor|doctor|assoc|assist|mr|ms|mrs|\u062F|\u062F\u0643\u062A\u0648\u0631\u0629?|\u0627\u0644\u062F\u0643\u062A\u0648\u0631\u0629?|\u0623\.?\u062F|\u0623\u0633\u062A\u0627\u0630|\u0628\u0631\u0648\u0641\u064A\u0633\u0648\u0631)(?![\p{L}])/iu;

/** "Dr. Sara" for an English deck, "د. سارة" for an Arabic one; a name that already starts with a title (either language) is kept as typed. */
export function formatDoctor(s: string, lang: 'en' | 'ar' = 'en'): string {
  s = (s || '').trim();
  if (!s) return '';
  if (DOCTOR_TITLE.test(s)) return s;
  return (lang === 'ar' ? '\u062F. ' : 'Dr. ') + s;
}

/** Arabic count words: 1 سنة, 2 سنتان, 3-10 سنوات, 11+ سنة (and the same for months). */
function arabicCount(n: number, one: string, two: string, few: string, many: string): string {
  if (n === 1) return one;
  if (n === 2) return two;
  if (n >= 3 && n <= 10) return `${n} ${few}`;
  return `${n} ${many}`;
}
const arYears = (n: number) => arabicCount(n, '\u0633\u0646\u0629', '\u0633\u0646\u062A\u0627\u0646', '\u0633\u0646\u0648\u0627\u062A', '\u0633\u0646\u0629');
const arMonths = (n: number) => arabicCount(n, '\u0634\u0647\u0631', '\u0634\u0647\u0631\u0627\u0646', '\u0623\u0634\u0647\u0631', '\u0634\u0647\u0631\u064B\u0627');

/**
 * "12" → "12 years" ("12 سنة" in an Arabic deck); the app's "8 Y 6 M" (from a scanned card) → "8 سنوات و6 أشهر" in Arabic.
 * Anything else is shown as typed. English output is unchanged.
 */
export function formatAge(age: string, lang: 'en' | 'ar' = 'en'): string {
  const a = (age || '').trim();
  if (lang === 'ar') {
    const ym = /^(?:(\d{1,3})\s*Y)?\s*(?:(\d{1,2})\s*M)?$/i.exec(a);
    if (ym && (ym[1] || ym[2])) {
      const parts = [ym[1] ? arYears(+ym[1]) : '', ym[2] ? arMonths(+ym[2]) : ''].filter(Boolean);
      return parts.length === 2 ? `${parts[0]} \u0648${parts[1]}` : parts[0];
    }
    if (/^\d+(\.\d+)?$/.test(a)) return /^\d+$/.test(a) ? arYears(+a) : `${a} \u0633\u0646\u0629`;
    return a;
  }
  return /^\d+(\.\d+)?$/.test(a) ? `${a} years` : a;
}

export function safeFileName(s: string): string {
  return (s || 'case').replace(/[^\p{L}\p{N}\- ]/gu, '').trim().replace(/\s+/g, '_') || 'case';
}

export const uid = (n = 12) => {
  const a = crypto.getRandomValues(new Uint8Array(n));
  return Array.from(a, (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
};

/** Join the parts that have something in them with " · " (a case without a case type shows "Ortho", not "Ortho · "). */
export const dotted = (...parts: (string | null | undefined)[]): string => parts.map((p) => (p ?? '').trim()).filter(Boolean).join(' · ');

/** Same text, ignoring case and spaces; a renamed chip's old and new wording count as the same (see lib/chipAlias). */
export const eqi = (a: string, b: string) => sameChip(a, b);

/** Split typed chip text on commas (English "," and Arabic "،"): "a, b،c" → ["a", "b", "c"]. Empty pieces are dropped. */
export function splitChipText(raw: string): string[] {
  return raw
    .split(/[,،]/)
    .map((x) => x.trim())
    .filter(Boolean);
}

/** "Presented by" for a new case: what the dentist saved in Settings, else the name on their account. */
export function pickDoctorName(saved: string | undefined, accountName: string | undefined): string {
  return (saved ?? '').trim() || (accountName ?? '').trim();
}

/**
 * The name to copy from the account into Settings — only the first time, and only while Settings has no name. Once seeded
 * (or once the dentist has typed their own), it never fills the field again, even if they clear it.
 */
export function doctorToSeed(saved: string | undefined, alreadySeeded: boolean, accountName: string | undefined): string | null {
  if (alreadySeeded || (saved ?? '').trim()) return null;
  return (accountName ?? '').trim() || null;
}

const TITLE_RE = /^(dr|doctor|prof|د|دكتور|دكتورة|الدكتور|الدكتورة|أ\.د)\.?\s+/i;

/** A name without its leading title ("Dr Sara" and "د. سارة" both give the plain name), so "Dr {{name}}" never reads "Dr Dr Sara". */
export function plainName(name: string): string {
  let out = name.trim();
  for (let i = 0; i < 2 && TITLE_RE.test(out); i += 1) out = out.replace(TITLE_RE, '');
  return out || name.trim();
}
