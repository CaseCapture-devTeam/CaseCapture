import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { BUILTIN_TREE } from './builtinTree';
import { ChartSummary, splitName, type SummaryRow } from './ChartSummary';
import { teethChips, type ToothChartData } from './model';
import { $, $$, button, click, mount, setupDom, unmount } from '../ui.testkit';

const rows: SummaryRow[] = [
  { id: 'caries.deep', root: 'Caries', sub: 'deep', teeth: ['12', '11', '21', '22'], chips: ['12', '11', '21', '22'] },
  { id: 'missing', root: 'Missing', teeth: ['18'], chips: ['18'] },
];

const show = (over: Partial<Parameters<typeof ChartSummary>[0]> = {}) => {
  const onSelect = vi.fn();
  const onClear = vi.fn();
  mount(<ChartSummary side="findings" heading="Recorded" rows={rows} rowAttr="data-status" clearLabel="Clear chart" onClear={onClear} onSelect={onSelect} {...over} />);
  return { onSelect, onClear };
};

beforeAll(setupDom);
beforeEach(async () => {
  await i18n.changeLanguage('en');
});
afterEach(() => {
  unmount();
  document.documentElement.dir = 'ltr';
});
afterAll(() => i18n.changeLanguage('en'));

describe('splitName', () => {
  it('splits a path into its root and the rest from the tree, in both languages', () => {
    expect(splitName(BUILTIN_TREE.findings, undefined, 'caries', 'en')).toEqual({ root: 'Caries' });
    const deep = splitName(BUILTIN_TREE.findings, undefined, 'caries.deep', 'en');
    expect(deep).toEqual({ root: 'Caries', sub: 'deep' });
    const ar = splitName(BUILTIN_TREE.findings, undefined, 'caries.deep', 'ar');
    expect(ar.root).not.toBe('Caries');
    expect(ar.sub).toBeTruthy();
  });

  it('keeps every word after the root together on the second line', () => {
    const s = splitName(BUILTIN_TREE.findings, undefined, 'caries.surface.mesial', 'en');
    expect(s.root).toBe('Caries');
    expect(s.sub).toBe('by surface · mesial');
  });

  it('names an option the tree no longer knows from the chart’s own snapshot', () => {
    const s = splitName(BUILTIN_TREE.findings, { u_gone0001: { en: 'Wedge defect', ar: 'عيب إسفيني' } }, 'u_gone0001', 'en');
    expect(s).toEqual({ root: 'Wedge defect' });
  });
});

describe('ChartSummary', () => {
  it('is one bordered list with a hairline between the rows, a heading and a clear button', () => {
    const { onClear } = show();
    expect($('h4')!.textContent).toBe('Recorded');
    const list = $('ul')!;
    expect(list.className).toContain('border');
    expect(list.className).toContain('rounded-xl');
    expect(list.className).toContain('divide-y');
    expect($$('li', list)).toHaveLength(2);
    expect($$('li li', list)).toHaveLength(0); // no nested cards
    click(button('Clear chart'));
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('puts the root in bold and the kind on its own line, only for a branch', () => {
    show();
    const deep = $('[data-status="caries.deep"]')!;
    const lines = $$('span.block', deep);
    expect(lines.map((l) => l.textContent)).toEqual(['Caries', 'deep']);
    expect(lines[0].className).toContain('font-semibold');
    expect(lines[1].className).toContain('text-ink-3');
    expect($$('span.block', $('[data-status="missing"]')!).map((l) => l.textContent)).toEqual(['Missing']);
  });

  it('draws the option’s own symbol at the start of the row', () => {
    show();
    expect($('[data-occlusal-swatch="caries.deep"]', $('[data-status="caries.deep"]')!)).toBeTruthy();
    expect($('[data-occlusal-swatch="missing"]', $('[data-status="missing"]')!)).toBeTruthy();
  });

  it('counts the teeth and shows one chip per tooth, in chart order, in a left-to-right wrapping row', () => {
    show();
    const row = $('[data-status="caries.deep"]')!;
    expect($('[data-summary-count]', row)!.textContent).toBe('4');
    const chips = $('[data-summary-teeth]', row)!;
    expect($$('span', chips).map((c) => c.textContent)).toEqual(['12', '11', '21', '22']);
    expect(chips.getAttribute('dir')).toBe('ltr');
    expect(chips.className).toContain('flex-wrap');
    expect($('[data-summary-count]', row)!.className).toContain('tabular-nums');
  });

  it('wraps a long list of teeth inside the row instead of widening it', () => {
    const all = Array.from({ length: 28 }, (_, i) => String(11 + i));
    show({ rows: [{ id: 'caries', root: 'Caries', teeth: all, chips: all }] });
    const chips = $('[data-summary-teeth]')!;
    expect($$('span', chips)).toHaveLength(28);
    expect(chips.className).toContain('flex-wrap');
    expect(chips.className).toContain('min-w-0');
    expect(chips.className).toContain('col-start-2'); // below the name, never under the symbol
  });

  it('is one button per row that hands over exactly the teeth of the row', () => {
    const { onSelect } = show();
    const b = $<HTMLButtonElement>('[data-status="caries.deep"] button')!;
    expect(b.type).toBe('button');
    expect(b.className).toContain('min-h-11');
    expect(b.className).toContain('w-full');
    click(b);
    expect(onSelect).toHaveBeenCalledWith(['12', '11', '21', '22']);
    click($('[data-status="missing"] button'));
    expect(onSelect).toHaveBeenLastCalledWith(['18']);
  });

  it('names the row for a screen reader, with plurals', () => {
    show();
    expect(button('Caries · deep: 4 teeth, 12, 11, 21, 22. Select these teeth')).toBeTruthy();
    expect(button('Missing: 1 tooth, 18. Select this tooth')).toBeTruthy();
    expect($('ul')!.getAttribute('aria-live')).toBe('polite');
  });

  it('names the row in Arabic with the right plural form and keeps the chips left to right', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    const mk = (n: number): SummaryRow => {
      const teeth = Array.from({ length: n }, (_, i) => String(11 + i));
      return { id: `x${n}`, root: 'تسوس', teeth, chips: teeth };
    };
    show({ rows: [mk(1), mk(2), mk(3), mk(11), mk(100)] });
    const labels = $$('li > button').map((b) => b.getAttribute('aria-label')!);
    expect(labels[0]).toContain('سن واحد، 11. حدّد هذا السن');
    expect(labels[1]).toContain('سنّان، 11، 12. حدّد هذين السنّين');
    expect(labels[2]).toContain('3 أسنان، 11، 12، 13');
    expect(labels[3]).toContain('11 سنًّا');
    expect(labels[4]).toContain('100 سن، ');
    for (const l of labels) expect(l).not.toMatch(/\{\{|summaryRow/);
    expect($$('[data-summary-teeth]').every((c) => c.getAttribute('dir') === 'ltr')).toBe(true);
    expect($$('li > button').every((b) => /text-start/.test(b.className))).toBe(true);
  });

  it('prints Palmer numbering as the chart does, notes included', () => {
    const data = { formatVersion: 1, system: 'Palmer', dentition: 'permanent', teeth: { 16: { status: ['other'], note: 'wait' }, 26: { status: ['other'] } } } as unknown as ToothChartData;
    const chips = teethChips(data, { status: 'other', teeth: ['16', '26'] });
    expect(chips).toEqual(['UR6 (wait)', 'UL6']);
    show({ rows: [{ id: 'other', root: 'Other', teeth: ['16', '26'], chips }] });
    expect($$('[data-summary-teeth] span').map((c) => c.textContent)).toEqual(['UR6 (wait)', 'UL6']);
    expect(button('Other: 2 teeth, UR6 (wait), UL6. Select these teeth')).toBeTruthy();
  });

  it('draws no list when there is nothing to list, and the plan variant carries its own attributes', () => {
    show({ rows: [] });
    expect($('ul')).toBeNull();
    unmount();
    show({ side: 'plan', rowAttr: 'data-plan-summary-item', listAttr: 'data-plan-summary', rows: [{ id: 'crown', root: 'Crown', teeth: ['16'], chips: ['16'] }] });
    expect($('[data-plan-summary]')).toBeTruthy();
    expect($('[data-plan-summary-item="crown"] [data-occlusal-swatch="crown"]')).toBeTruthy();
  });
});
