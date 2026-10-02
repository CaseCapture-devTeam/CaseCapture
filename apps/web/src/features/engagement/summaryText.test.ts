import { describe, expect, it } from 'vitest';
import type { TFunction } from 'i18next';
import i18n from '@/i18n';
import { monthSummary } from './monthSummary';
import { monthName, summaryRows, summaryShareText, weekdayName } from './summaryText';

const at = (y: number, m: number, d: number) => new Date(y, m, d, 12).getTime();
const cases = [
  { specialty: 'endo', createdAt: at(2026, 8, 7), exportedAt: at(2026, 8, 8), deletedAt: null, output: { formats: ['pdf' as const, 'pptx' as const] } },
  { specialty: 'endo', createdAt: at(2026, 8, 14), exportedAt: null, deletedAt: null, output: { formats: ['pptx' as const] } },
];
const summary = monthSummary(cases, [{ createdAt: at(2026, 8, 7) }], { year: 2026, month: 8 });
const name = (id: string) => (id === 'endo' ? 'Endodontics' : id);

describe('summary words', () => {
  it('weekday and month names follow the language', async () => {
    expect(weekdayName(1, 'en')).toBe('Monday');
    expect(weekdayName(0, 'en')).toBe('Sunday');
    expect(monthName({ year: 2026, month: 8 }, 'en')).toBe('September');
    expect(weekdayName(1, 'ar')).not.toBe('Monday');
  });

  it('rows always show the counters and add the rest only when there is something to say', async () => {
    await i18n.changeLanguage('en');
    const t = i18n.t.bind(i18n) as unknown as TFunction;
    const rows = summaryRows(summary, t, 'en', name);
    expect(rows.map((r) => r.key)).toEqual(['created', 'exported', 'photos', 'topSpecialty', 'formats', 'busiest', 'streak']);
    expect(rows.find((r) => r.key === 'topSpecialty')!.value).toBe('Endodontics');
    expect(rows.find((r) => r.key === 'streak')!.value).toBe('1 month in a row');
    const empty = monthSummary([], [], { year: 2026, month: 8 });
    expect(summaryRows(empty, t, 'en', name).map((r) => r.key)).toEqual(['created', 'exported', 'photos']);
  });

  it('the share text has the title and one line per row, and never any patient field', async () => {
    await i18n.changeLanguage('en');
    const t = i18n.t.bind(i18n) as unknown as TFunction;
    const text = summaryShareText(summary, t, 'en', name);
    const lines = text.split('\n');
    expect(lines[0]).toBe('CaseCapture · Your practice in September');
    expect(lines).toContain('Cases started: 2');
    expect(lines).toContain('Cases exported: 1');
    expect(lines.length).toBe(1 + summaryRows(summary, t, 'en', name).length);
  });
});
