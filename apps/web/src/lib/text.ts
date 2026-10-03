import { sameChip } from './chipAlias';

export function esc(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export function formatDoctor(s: string): string {
  s = (s || '').trim();
  if (!s) return '';
  if (/^(dr|prof|professor|doctor|assoc|assist|mr|ms|mrs|د\.?|دكتور|أ\.د)\b\.?/i.test(s)) return s;
  return 'Dr. ' + s;
}

/** "12" → "12 years"; anything else is shown as typed. */
export function formatAge(age: string): string {
  const a = (age || '').trim();
  return /^\d+(\.\d+)?$/.test(a) ? `${a} years` : a;
}

export function safeFileName(s: string): string {
  return (s || 'case').replace(/[^\p{L}\p{N}\- ]/gu, '').trim().replace(/\s+/g, '_') || 'case';
}

export const uid = (n = 12) => {
  const a = crypto.getRandomValues(new Uint8Array(n));
  return Array.from(a, (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');
};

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
