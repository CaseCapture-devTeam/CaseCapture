import { describe, expect, it } from 'vitest';
import type { DeckContext } from '@/features/export/context';
import { fullestWidgets } from '@/features/export/preview/fixtures';
import { widgetPages } from './slides';

const ctx = (widgets: Record<string, unknown>, lang: 'en' | 'ar' = 'en'): DeckContext =>
  ({ c: { patient: { name: '', cc: '', fileNo: '', dob: '', gender: '', age: '' }, widgets, output: { lang } }, sp: { widgets: Object.keys(widgets) } }) as unknown as DeckContext;

const cell = (c: unknown): string => (typeof c === 'string' ? c : (c as { text: string }).text);

describe('a list of teeth is a compact table, a row per tooth', () => {
  it('32 carious teeth are a few slides, not 32, and every tooth and every recorded value is on them', () => {
    const data = fullestWidgets(['cariesRecord']).cariesRecord as { teeth: Record<string, unknown>[] };
    expect(data.teeth).toHaveLength(32);
    const pages = widgetPages(ctx({ cariesRecord: data }), 'cariesRecord');
    expect(pages.length).toBeGreaterThan(1);
    expect(pages.length).toBeLessThanOrEqual(10);
    const rows = pages.flatMap((p) => p.table.rows);
    expect(rows).toHaveLength(32);
    expect(new Set(rows.map((r) => cell(r[0]))).size).toBe(32); // "Tooth 11" … "Tooth 48"
    const head = pages[0].table.head;
    for (const h of ['Surfaces', 'Lesion activity', 'Planned management', 'Material']) expect(head.join('|')).toContain(h);
    // no recorded value is dropped: a row has a cell for every column and none of them is empty for a fully filled tooth
    for (const r of rows) expect(r.slice(1, head.length).every((c) => cell(c).length > 0)).toBe(true);
  });

  it('only the columns somebody filled in are shown, and the heading column says which tooth', () => {
    const pages = widgetPages(ctx({ pedoPulp: { formatVersion: 1, teeth: [{ id: 'a', tooth: ['74'], treatment: 'pulpotomy' }, { id: 'b', tooth: ['85'], treatment: 'pulpectomy', restoration: 'zirconia' }] } }), 'pedoPulp');
    expect(pages).toHaveLength(1);
    expect(pages[0].table.head).toHaveLength(3); // tooth, treatment, restoration
    expect(pages[0].table.rows.map((r) => cell(r[0]))).toEqual(['Tooth 74: Pulpotomy', 'Tooth 85: Pulpectomy']);
    const ar = widgetPages(ctx({ pedoPulp: { formatVersion: 1, teeth: [{ id: 'a', tooth: ['74'], treatment: 'pulpotomy' }] } }, 'ar'), 'pedoPulp');
    expect(cell(ar[0].table.rows[0][0])).toBe('السن 74: بتر اللب');
  });

  it('the sleep titration log is one row per visit', () => {
    const data = fullestWidgets(['sleepScreen']).sleepScreen as { titrationLog: unknown[] };
    expect(data.titrationLog).toHaveLength(12);
    const pages = widgetPages(ctx({ sleepScreen: data }), 'sleepScreen');
    const log = pages.filter((p) => p.suffix?.startsWith('Titration log'));
    expect(log.length).toBeGreaterThan(0);
    expect(log.flatMap((p) => p.table.rows)).toHaveLength(12);
    expect(log[0].table.rows[0].map(cell)[0]).toBe('Visit 1');
  });
});
