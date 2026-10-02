import type { TFunction } from 'i18next';
import type { MonthRef, MonthSummary } from './monthSummary';

/** The words for the monthly summary card and its share text (no patient data is ever involved). */

export interface SummaryRow {
  key: 'created' | 'exported' | 'photos' | 'topSpecialty' | 'formats' | 'busiest' | 'streak';
  label: string;
  value: string;
}

/** "Monday" / "الاثنين" for 0 = Sunday ... 6 = Saturday. */
export function weekdayName(day: number, lang: string): string {
  // 7 January 2024 was a Sunday.
  return new Intl.DateTimeFormat(lang, { weekday: 'long' }).format(new Date(2024, 0, 7 + day));
}

export function monthName(m: MonthRef, lang: string): string {
  return new Intl.DateTimeFormat(lang, { month: 'long' }).format(new Date(m.year, m.month, 1));
}

/**
 * The rows to show: the three counters always, the others only when there is something to say.
 * `specialtyName` turns a specialty id into the dentist's language.
 */
export function summaryRows(s: MonthSummary, t: TFunction, lang: string, specialtyName: (id: string) => string): SummaryRow[] {
  const nf = new Intl.NumberFormat(lang);
  const rows: SummaryRow[] = [
    { key: 'created', label: t('summary.created'), value: nf.format(s.created) },
    { key: 'exported', label: t('summary.exported'), value: nf.format(s.exported) },
    { key: 'photos', label: t('summary.photos'), value: nf.format(s.photos) },
  ];
  if (s.topSpecialty) rows.push({ key: 'topSpecialty', label: t('summary.topSpecialty'), value: specialtyName(s.topSpecialty) });
  if (s.formats.length) rows.push({ key: 'formats', label: t('summary.formats'), value: s.formats.map((f) => t(`exportPage.${f}`)).join(' · ') });
  if (s.busiestWeekday !== null) rows.push({ key: 'busiest', label: t('summary.busiest'), value: weekdayName(s.busiestWeekday, lang) });
  if (s.streak >= 1) rows.push({ key: 'streak', label: t('summary.streak'), value: t('summary.streakValue', { count: s.streak }) });
  return rows;
}

/** Plain text to share: a title and one "label: value" line per row. */
export function summaryShareText(s: MonthSummary, t: TFunction, lang: string, specialtyName: (id: string) => string): string {
  const title = `${t('summary.brand')} · ${t('summary.title', { month: monthName(s.month, lang) })}`;
  return [title, ...summaryRows(s, t, lang, specialtyName).map((r) => `${r.label}: ${r.value}`)].join('\n');
}
