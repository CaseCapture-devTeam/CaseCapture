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
