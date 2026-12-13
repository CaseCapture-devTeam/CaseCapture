import { describe, expect, it } from 'vitest';
import type { DeckContext } from '@/features/export/context';
import { fullestWidgets } from '@/features/export/preview/fixtures';
import { TOOLS, TOOL_IDS } from './registry';
import { UNITS_AR, formatNumber, localUnit, normText, type Field } from './schema';
import { widgetPages } from './slides';

const unitsOf = (fields: readonly Field[]): string[] => fields.flatMap((f) => (f.kind === 'repeat' ? unitsOf(f.fields) : (f.kind === 'number' || f.kind === 'computed') && f.unit ? [f.unit] : []));

describe('units are written in the language of the reading', () => {
  it('a number with its unit: Arabic names the unit in Arabic; symbols and English stay as they are', () => {
    expect(formatNumber(3.5, 1, 'mm')).toBe('3.5 mm');
    expect(formatNumber(3.5, 1, 'mm', 'ar')).toBe('3.5 مم');
    expect(formatNumber(14, 0, 'days', 'ar')).toBe('14 يوم');
    expect(formatNumber(22, 0, 'h', 'ar')).toBe('22 ساعة');
    expect(formatNumber(84, 0, '°', 'ar')).toBe('84°');
    expect(formatNumber(55, 0, '%', 'ar')).toBe('55%');
    expect(formatNumber(5, 0, undefined, 'ar')).toBe('5');
    expect(localUnit('furlongs', 'ar')).toBe('furlongs'); // an unknown unit is shown as it is, never lost
  });

  it('a norm carries its unit too', () => {
    expect(normText({ mean: 4, sd: 1 }, 1, 'mm')).toBe('4 ± 1 mm');
    expect(normText({ mean: 4, sd: 1 }, 1, 'mm', 'ar')).toBe('4 ± 1 مم');
    expect(normText({ low: 35, high: 55 }, 0, 'mm', 'ar')).toBe('35–55 مم');
  });

  it('every unit any tool declares has an Arabic name (or is a symbol)', () => {
    const missing = new Set<string>();
    for (const t of TOOLS) for (const u of unitsOf(t.schema?.sections.flatMap((s) => [...s.fields]) ?? [])) if (u !== '°' && u !== '%' && !UNITS_AR[u]) missing.add(`${t.id}: ${u}`);
    expect([...missing]).toEqual([]);
  });

  it('the Arabic tables of every tool at its fullest hold no English unit word in a value or a norm', () => {
    const ctx = (widgets: Record<string, unknown>): DeckContext =>
      ({ c: { patient: { name: '', cc: '', fileNo: '', dob: '', gender: 'male', age: '30' }, widgets, output: { lang: 'ar' } }, sp: { widgets: [...TOOL_IDS] } }) as unknown as DeckContext;
    const all = fullestWidgets(TOOL_IDS);
    const english = /(?<![A-Za-z])(mm|cm|kg|days|weeks|months|years|pts|min|h)(?![A-Za-z])/;
    const found: string[] = [];
    for (const id of TOOL_IDS) {
      for (const page of widgetPages(ctx(all), id)) {
        for (const row of page.table.rows) {
          // the first column is the label; values and norms are what a unit belongs to
          row.slice(1).forEach((cell) => {
            const text = typeof cell === 'string' ? cell : cell.text;
            if (english.test(text)) found.push(`${id}: ${text}`);
          });
        }
      }
    }
    expect(found).toEqual([]);
  });

  it('the English table is unchanged', () => {
    const ctx = { c: { patient: { name: '', cc: '', fileNo: '', dob: '', gender: '', age: '' }, widgets: { sleepScreen: { formatVersion: 1, neck: 43, weight: 112, height: 175 } }, output: { lang: 'en' } }, sp: { widgets: ['sleepScreen'] } } as unknown as DeckContext;
    const text = JSON.stringify(widgetPages(ctx, 'sleepScreen').map((p) => p.table.rows));
    expect(text).toContain('43 cm');
    expect(text).toContain('112 kg');
  });
});
