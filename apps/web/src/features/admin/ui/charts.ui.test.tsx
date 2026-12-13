import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { BarChart } from './BarChart';
import { FunnelChart } from './FunnelChart';
import { HeatGrid } from './HeatGrid';

let root: Root | null = null;
let host: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
});

async function show(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(node));
  return host;
}

const cellsOf = (el: HTMLElement) => [...el.querySelectorAll('svg rect')].filter((r) => (r.getAttribute('fill') ?? '').startsWith('var(--heat-') || r.getAttribute('fill') === 'none');

describe('BarChart', () => {
  const items = [
    { key: 'a', label: 'Cairo', value: 30 },
    { key: 'b', label: 'Giza', value: 15, hint: '2 dentists' },
  ];

  it('draws one row per item with its value written out, and a hidden table with the same numbers', async () => {
    const el = await show(<BarChart items={items} lang="en" title="By governorate" description="Number of dentists" />);
    expect(el.querySelectorAll('li')).toHaveLength(2);
    expect(el.textContent).toContain('Cairo');
    expect(el.textContent).toContain('30');
    const rows = [...el.querySelectorAll('table tbody tr')].map((r) => r.textContent);
    expect(rows).toEqual(['Cairo30', 'Giza15 (2 dentists)']);
    expect(el.querySelector('table caption')?.textContent).toBe('By governorate');
    expect(el.querySelector('figure')?.getAttribute('aria-labelledby')).toBeTruthy();
    // the picture is hidden from screen readers (the table says it all) and the bars are scaled to the biggest value
    expect(el.querySelector('ul')?.getAttribute('aria-hidden')).toBe('true');
    const widths = [...el.querySelectorAll('li svg rect:nth-child(2)')].map((r) => Number(r.getAttribute('width')));
    expect(widths).toEqual([100, 50]);
  });

  it('mirrors the bars in a right-to-left page', async () => {
    const el = await show(<BarChart items={items} lang="ar" title="t" />);
    expect(el.querySelector('li svg')?.getAttribute('class')).toContain('rtl:-scale-x-100');
  });

  it('says so when there is nothing to show (no items, or only zeros)', async () => {
    const el = await show(<BarChart items={[]} lang="en" title="Empty" />);
    expect(el.textContent).toContain('Nothing to show for this period yet.');
    expect(el.querySelector('svg')).toBeNull();
    act(() => root?.unmount());
    host?.remove();
    const el2 = await show(<BarChart items={[{ key: 'a', label: 'A', value: 0 }]} lang="en" title="Zeros" />);
    expect(el2.textContent).toContain('Nothing to show');
  });
});

describe('FunnelChart', () => {
  const steps = [
    { key: 'registered', label: 'Registered', count: 10, ofPrevious: null, ofStart: 1 },
    { key: 'created_case', label: 'Created a first case', count: 6, ofPrevious: 0.6, ofStart: 0.6 },
    { key: 'exported', label: 'Exported a first case', count: 3, ofPrevious: 0.5, ofStart: 0.3 },
  ];

  it('shows every step with count and percentages, centred bars that narrow, and a table', async () => {
    const el = await show(<FunnelChart steps={steps} lang="en" title="Funnel" />);
    const items = el.querySelectorAll('ol li');
    expect(items).toHaveLength(3);
    expect(items[1]!.textContent).toContain('Created a first case');
    expect(items[1]!.textContent).toContain('60%');
    expect(items[2]!.textContent).toContain('30% of all who registered');
    expect(items[2]!.textContent).toContain('50% of the step before');
    expect(items[0]!.textContent).not.toContain('of the step before');
    const bars = [...el.querySelectorAll('ol li svg rect:nth-child(2)')];
    expect(bars.map((b) => Number(b.getAttribute('width')))).toEqual([100, 60, 30]);
    expect(bars.map((b) => Number(b.getAttribute('x')))).toEqual([0, 20, 35]); // centred
    const table = [...el.querySelectorAll('table tbody tr')].map((r) => [...r.children].map((c) => c.textContent));
    expect(table[2]).toEqual(['Exported a first case', '3', '30%', '50%']);
    expect(table[0]![3]).toBe('—');
  });

  it('is an empty message when nobody registered', async () => {
    const el = await show(<FunnelChart steps={steps.map((s) => ({ ...s, count: 0 }))} lang="en" title="Funnel" />);
    expect(el.textContent).toContain('Nothing to show');
    expect(el.querySelector('ol')).toBeNull();
  });
});

describe('HeatGrid', () => {
  const rows = [
    { key: 'r0', label: 'Mon' },
    { key: 'r1', label: 'Tue' },
  ];
  const cols = [
    { key: 'c0', label: '0' },
    { key: 'c1', label: '1' },
    { key: 'c2', label: '2' },
  ];
  const values = [
    [4, 0, 2],
    [1, null, 0],
  ];
  const describe = (r: number, c: number, v: number | null) => `${rows[r]!.label} ${cols[c]!.label}: ${v === null ? 'later' : v}`;

  async function grid() {
    return show(<HeatGrid rows={rows} cols={cols} values={values} describe={describe} title="Activity" cellText={(r, c) => String(values[r]![c])} />);
  }

  it('colours cells by size, draws "not yet" cells empty, and prints numbers in cells', async () => {
    const el = await grid();
    const fills = cellsOf(el).map((r) => r.getAttribute('fill'));
    expect(fills).toEqual(['var(--heat-4)', 'var(--heat-0)', 'var(--heat-2)', 'var(--heat-1)', 'none', 'var(--heat-0)']);
    expect(el.querySelector('svg')?.textContent).toContain('4');
    // always left to right, whatever the page direction
    expect(el.querySelector('figure')?.getAttribute('dir')).toBe('ltr');
  });

  it('has a hidden table of every cell, with "Not yet" where the week has not happened', async () => {
    const el = await grid();
    const rowsText = [...el.querySelectorAll('table tbody tr')].map((r) => [...r.children].map((c) => c.textContent));
    expect(rowsText[0]).toEqual(['Mon', 'Mon 0: 4', 'Mon 1: 0', 'Mon 2: 2']);
    expect(rowsText[1]![2]).toBe('Not yet');
    expect([...el.querySelectorAll('table thead th')].map((h) => h.textContent)).toEqual(['0', '1', '2']);
  });

  it('is one keyboard stop: arrow keys move through the cells, announce them and show a tooltip; Escape clears', async () => {
    const el = await grid();
    const stop = el.querySelector('[role="group"]') as HTMLElement;
    expect(stop.tabIndex).toBe(0);
    expect(stop.getAttribute('aria-label')).toContain('Activity');
    expect(el.querySelectorAll('[tabindex="0"]')).toHaveLength(1);

    const press = (key: string) => act(() => void stop.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));
    press('ArrowRight'); // first press picks the first cell
    expect(el.querySelector('[role="status"]')?.textContent).toBe('Mon 0: 4');
    press('ArrowRight');
    press('ArrowDown');
    expect(el.querySelector('[role="status"]')?.textContent).toBe('Tue 1: later'); // a not-yet cell can be read too
    expect(el.textContent).toContain('Tue 1: later'); // tooltip
    press('Escape');
    expect(el.querySelector('[role="status"]')?.textContent).toBe('');
  });

  it('shows the same tooltip on hover or tap', async () => {
    const el = await grid();
    const cell = el.querySelectorAll('svg g g')[2]!;
    await act(async () => cell.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(el.querySelector('[role="status"]')?.textContent).toBe('Mon 2: 2');
  });

  it('says so when there is no data (all zero), instead of an empty frame', async () => {
    const el = await show(<HeatGrid rows={rows} cols={cols} values={[[0, 0, 0], [0, 0, 0]]} describe={describe} title="Activity" />);
    expect(el.textContent).toContain('Nothing to show');
    expect(el.querySelector('svg')).toBeNull();
  });

  it('scrolls inside its own box on a narrow screen (a minimum width, an overflow container)', async () => {
    const el = await grid();
    const box = el.querySelector('[role="group"]') as HTMLElement;
    expect(box.style.minWidth).toBe(`${80 + 3 * 34}px`);
    expect(box.parentElement?.className).toContain('overflow-x-auto');
  });
});
