import type { Lang } from '@/features/specialties/widgets/schema';

/** An option on more than this many teeth is written as a count ("Missing teeth: 8") instead of a list of numbers. */
export const COUNT_FORM_OVER = 6;

/** "Missing teeth: 8" (the owner's wording for the common one), else "Wear · erosion: 9 teeth". Arabic: "أسنان" up to ten, "سنًا" above. */
export function countText(label: string, optionId: string, n: number, lang: Lang): string {
  if (lang === 'ar') return `${label}: ${n} ${n <= 10 ? 'أسنان' : 'سنًا'}`;
  return optionId === 'missing' ? `Missing teeth: ${n}` : `${label}: ${n} teeth`;
}
