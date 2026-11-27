import i18n from '@/i18n';

/** PROTOTYPE ONLY (version B screens): pick the Arabic or English text by the app language, for words not yet in the translation files. */
export const pt = (en: string, ar: string): string => (i18n.language?.startsWith('ar') ? ar : en);

/** Arabic count words: 1 → one, 2 → two, 3-10 → few (plural), 11+ → many (singular after the number). E.g. arCount(n, 'مشكلة واحدة', 'مشكلتان', 'مشكلات', 'مشكلة'). */
export const arCount = (n: number, one: string, two: string, few: string, many: string): string =>
  n === 1 ? one : n === 2 ? two : n >= 3 && n <= 10 ? `${n} ${few}` : `${n} ${many}`;
