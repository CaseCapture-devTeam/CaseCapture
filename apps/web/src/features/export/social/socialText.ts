import type { Patient } from '@/domain/types';

/**
 * The words on the picture for social media and in its caption. Made from the case's plan, in the case's language, and never carrying anything
 * that names the patient: any word of the patient's name and the file number is taken out of every line before it is drawn or copied.
 */

const LETTER = '\\p{L}\\p{N}';

/** Arabic writes "and", "in", "for", "like" and "the" as a letter or two stuck to the front of the word (لأحمد = for Ahmed): the name goes with them. */
const ARABIC_PREFIX = '(?:[\u0648\u0641\u0628\u0644\u0643]|\u0627\u0644)*';

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The words of the patient's name, and the file number, that must never appear (names of two letters or more; a number of three characters or more). */
export function privateWords(patient: Pick<Patient, 'name' | 'fileNo'>): string[] {
  const words = (patient.name ?? '')
    .split(/[\s,.\-_/]+/)
    .map((w) => w.trim())
    .filter((w) => [...w].length >= 2);
  const file = (patient.fileNo ?? '').trim();
  if ([...file].length >= 3) words.push(file);
  return [...new Set(words)];
}

/** The text without any of the private words (whole words only, any letters), with the spaces tidied. */
export function scrub(text: string, words: readonly string[]): string {
  let out = text;
  for (const w of words) out = out.replace(new RegExp(`(?<![${LETTER}])${ARABIC_PREFIX}${escapeRe(w)}(?![${LETTER}])`, 'giu'), ' ');
  return out.replace(/\s{2,}/g, ' ').replace(/^[\s,;:·\-–]+|[\s,;:·\-–]+$/g, '').trim();
}

/** A step's name cut down to the treatment itself: nothing after a bracket, a colon or a dash (the teeth and the details), at most `max` characters. */
export function treatmentWord(text: string, max = 32): string {
  const head = text.split(/[(:–—·|]| - /)[0] ?? '';
  const clean = head.replace(/\s+/g, ' ').trim();
  if ([...clean].length <= max) return clean;
  return [...clean].slice(0, max - 1).join('').trimEnd() + '…';
}

/** "A, B and C" in the language (the platform knows the "and" of Arabic too); falls back to commas where the platform has no list formatter. */
export function joinWords(items: readonly string[], lang: 'en' | 'ar'): string {
  if (items.length <= 1) return items[0] ?? '';
  try {
    return new Intl.ListFormat(lang, { style: 'long', type: 'conjunction' }).format(items);
  } catch {
    return items.join(lang === 'ar' ? '، ' : ', ');
  }
}

export interface SocialCopy {
  /** The picture's headline: the case type, else the specialty. */
  title: string;
  /** The treatment in plain words ("Whitening and bonding"), or '' when the case has no steps. */
  subtitle: string;
}

export interface SocialSource {
  lang: 'en' | 'ar';
  patient: Pick<Patient, 'name' | 'fileNo'>;
  casetype: string;
  specialtyName: string;
  /** The names of the treatment steps in plan order (skipped ones already left out). */
  steps: readonly string[];
}

/** The longest subtitle: it has one line on the picture. */
export const SUBTITLE_MAX = 60;

/** The title and the treatment line of a case. Never the patient's name, age or file number. */
export function socialCopy(src: SocialSource): SocialCopy {
  const words = privateWords(src.patient);
  const clean = (s: string) => scrub(s, words);
  const titleRaw = clean(src.casetype.trim() || src.specialtyName.trim());
  const title = [...titleRaw].length > 38 ? [...titleRaw].slice(0, 37).join('').trimEnd() + '…' : titleRaw;

  const seen = new Set<string>();
  const picked: string[] = [];
  for (const step of src.steps) {
    const w = clean(step);
    const word = treatmentWord(w);
    const key = word.toLowerCase();
    if (!word || seen.has(key) || key === title.toLowerCase()) continue;
    seen.add(key);
    picked.push(word);
    if (picked.length === 3) break;
  }
  let subtitle = joinWords(picked, src.lang);
  while (picked.length > 1 && [...subtitle].length > SUBTITLE_MAX) {
    picked.pop();
    subtitle = joinWords(picked, src.lang);
  }
  if ([...subtitle].length > SUBTITLE_MAX) subtitle = [...subtitle].slice(0, SUBTITLE_MAX - 1).join('').trimEnd() + '…';
  return { title, subtitle };
}

/**
 * The ready caption: what it is, who made it, and one calm line that promises nothing. The dentist can change it before copying.
 * The clinic and the doctor are the dentist's own (from the branding); nothing here is about the patient.
 */
export function socialCaption(copy: SocialCopy, who: { clinic: string; doctor: string }, lang: 'en' | 'ar'): string {
  const line = lang === 'ar' ? 'كل مريض مختلف. احجز فحصًا لنضع خطة تناسبك.' : 'Every patient is different. Book an exam and we will plan yours.';
  const byline = [who.clinic.trim(), who.doctor.trim()].filter(Boolean).join(' · ');
  return [[copy.title, copy.subtitle].filter(Boolean).join('\n'), byline, line].filter((p) => p.trim()).join('\n\n');
}
