import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { ChartSummary, type SummaryRow } from './ChartSummary';
import { MouthChart } from './MouthChart';
import { $, $$, mount, setupDom, unmount } from '../ui.testkit';

/** The read-only form of the chart and its summary: what the team page draws for a colleague. */

const rows: SummaryRow[] = [
  { id: 'caries.deep', root: 'Caries', sub: 'deep', teeth: ['12', '11'], chips: ['12', '11'] },
  { id: 'missing', root: 'Missing', teeth: ['18'], chips: ['18'] },
];

beforeAll(setupDom);
beforeEach(async () => {
  await i18n.changeLanguage('en');
});
afterEach(unmount);
afterAll(() => i18n.changeLanguage('en'));

describe('MouthChart, read only', () => {
  const show = () =>
    mount(
      <MouthChart
        readOnly
        dentition="permanent"
        system="FDI"
        statusOf={(f) => (f === '18' ? ['missing'] : f === '12' ? ['caries.deep'] : [])}
        summaryLabel="Tooth chart: Missing: 18. Caries: 12"
        quadrants={{ onSelect: () => undefined }}
      />,
    );

  it('is one picture with the words for a screen reader, and has no button, no tab stop and no quadrant buttons', () => {
    show();
    const svg = $('svg[data-dentition]')!;
    expect(svg.getAttribute('role')).toBe('img');
    expect(svg.getAttribute('aria-label')).toBe('Tooth chart: Missing: 18. Caries: 12');
    expect($$('[role="button"]')).toHaveLength(0);
    expect($$('[tabindex]')).toHaveLength(0);
    expect($$('button')).toHaveLength(0);
    expect($$('[data-quadrant]')).toHaveLength(0);
    expect($$('[data-hit]')).toHaveLength(0);
  });

  it('still draws every tooth, with what it holds, and stays left to right', () => {
    show();
    expect($$('[data-fdi]')).toHaveLength(32);
    expect($('[data-fdi="18"]')!.getAttribute('aria-pressed')).toBeNull();
    expect($('[data-mouth-chart]')!.getAttribute('dir')).toBe('ltr');
    expect($('[data-fdi="12"] [data-layer="findings"]')).not.toBeNull();
  });

  it('does nothing when a tooth is tapped', () => {
    show();
    $('[data-fdi="12"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect($$('[data-halo]')).toHaveLength(0);
  });
});

describe('MouthChart, read only with pickable teeth', () => {
  const picked: string[] = [];
  const show = (pickable?: (f: string) => boolean, listen = true) =>
    mount(<MouthChart readOnly dentition="permanent" system="FDI" summaryLabel="Progress" pickable={pickable} onPick={listen ? (f) => void picked.push(f) : undefined} label={(f) => `Tooth ${f}`} badgeOf={(f) => (f === '16' ? 'done' : f === '26' ? 'now' : undefined)} />);
  const keyOn = (el: Element, key: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  beforeEach(() => void (picked.length = 0));

  it('makes buttons only of the teeth the caller names, named, with the touch area, and no selection state', () => {
    show((f) => f === '16' || f === '26' || f === '36');
    expect($$('[role="button"]').map((e) => e.getAttribute('data-fdi'))).toEqual(['16', '26', '36']);
    expect($('[data-fdi="16"]')!.getAttribute('aria-label')).toBe('Tooth 16');
    expect($('[data-fdi="16"]')!.getAttribute('aria-pressed')).toBeNull();
    expect($('[data-fdi="16"] [data-hit]')).not.toBeNull();
    expect($('[data-fdi="18"] [data-hit]')).toBeNull();
    expect($('[data-fdi="18"]')!.getAttribute('role')).toBeNull();
    expect($$('[tabindex="0"]')).toHaveLength(1);
    expect($$('[tabindex="-1"]')).toHaveLength(2);
    expect($$('button')).toHaveLength(0); // still no quadrant buttons
    expect($('svg[data-dentition]')!.getAttribute('role')).toBe('group'); // buttons inside a picture would be hidden from screen readers
    expect($('[data-fdi="16"] [data-tooth-badge="done"]')).not.toBeNull();
  });

  it('reports a tap and Enter / Space on a pickable tooth, and nothing for the others', () => {
    show((f) => f === '16' || f === '26');
    $('[data-fdi="16"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    $('[data-fdi="18"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    keyOn($('[data-fdi="26"]')!, 'Enter');
    keyOn($('[data-fdi="26"]')!, ' ');
    expect(picked).toEqual(['16', '26', '26']);
  });

  it('walks between the pickable teeth with the arrows and Home, and from one arch to the other', () => {
    show((f) => ['16', '26', '36'].includes(f));
    const at = () => (document.activeElement as HTMLElement | null)?.getAttribute('data-fdi');
    ($('[data-fdi="16"]') as unknown as HTMLElement).focus();
    keyOn($('[data-fdi="16"]')!, 'ArrowRight');
    expect(at()).toBe('26');
    keyOn($('[data-fdi="26"]')!, 'ArrowRight'); // the end of the row: stays
    expect(at()).toBe('26');
    keyOn($('[data-fdi="26"]')!, 'Home');
    expect(at()).toBe('16');
    keyOn($('[data-fdi="16"]')!, 'ArrowDown');
    expect(at()).toBe('36');
    keyOn($('[data-fdi="36"]')!, 'ArrowUp');
    expect(['16', '26']).toContain(at());
  });

  it('stays a plain picture without onPick or without pickable', () => {
    show((f) => f === '16', false);
    expect($$('[role="button"]')).toHaveLength(0);
    expect($('svg[data-dentition]')!.getAttribute('role')).toBe('img');
    unmount();
    show(undefined);
    expect($$('[role="button"]')).toHaveLength(0);
    expect($$('[tabindex]')).toHaveLength(0);
  });

  it('does not start a drag or select anything on pressing a tooth', () => {
    show((f) => f === '16');
    $('[data-fdi="16"]')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect($$('[data-halo]')).toHaveLength(0);
  });
});

describe('ChartSummary, read only', () => {
  const show = () => mount(<ChartSummary readOnly side="findings" heading="Recorded" rows={rows} rowAttr="data-status" />);

  it('lists the rows as plain text with their teeth, with no button and no Clear', () => {
    show();
    expect($('h4')!.textContent).toBe('Recorded');
    expect($$('li')).toHaveLength(2);
    expect($$('button')).toHaveLength(0);
    expect($('[data-status="caries.deep"]')!.textContent).toContain('Caries');
    expect($('[data-status="caries.deep"]')!.textContent).toContain('deep');
    expect($('[data-status="caries.deep"] [data-summary-teeth]')!.textContent).toBe('1211');
    expect($('[data-status="missing"] [data-summary-count]')!.textContent).toBe('1');
  });

  it('keeps the teeth left to right and starts under the name on the right in Arabic', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    show();
    expect($('[data-summary-teeth]')!.getAttribute('dir')).toBe('ltr');
    expect($('[data-summary-teeth]')!.className).toContain('justify-end');
    document.documentElement.dir = 'ltr';
  });
});
