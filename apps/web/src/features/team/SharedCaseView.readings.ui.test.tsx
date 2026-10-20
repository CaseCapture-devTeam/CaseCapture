import { Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { WidgetTable } from '@/features/specialties/widgets/tool';
import type { SharedCase } from './store';
import { flush, harness, plugSampleStore, resetTeamTest, setLanguage, setTeams } from './testKit';
import { forgetSeenMemory } from './seen';
import { ToolReadings, readingItems } from './view/readings';
import SharedCaseView from './SharedCaseView';

/**
 * The readings of a clinical tool on the team page are drawn like the form's rows, read-only: the value in dark ink, the status pill, the tinted start edge for what is
 * outside the norm, the count and the jump in the tool's header, and the "All | Outside the norm" switch for a long tool. A table that is not a list of readings keeps its table.
 */

const h = harness();
const page = (
  <Routes>
    <Route path="/cases/shared/:id" element={<SharedCaseView />} />
    <Route path="/cases/shared" element={<div>list page</div>} />
  </Routes>
);

// Nine numbers with a norm: SNA 86 high (amber), ANB 10 high and marked (red), SND 76 and NLA 102 inside the norm. Standard (adult) norms.
const widgets = { ceph: { formatVersion: 1, sna: 86, snb: 76, snd: 76, wits: 6, fma: 32, snmp: 40, lafh: 60, u1sn: 118, impa: 100, nla: 102 } };
const withReadings = (c: SharedCase): SharedCase => ({ ...c, body: { ...c.body, widgets } });

const rows = () => h.all('[data-testid="clinical-tools"] [data-tool="ceph"] [data-row]');
const rowOf = (word: RegExp) => rows().find((r) => word.test(r.textContent ?? ''));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await setLanguage('en');
  setTeams(true);
  forgetSeenMemory();
});
afterEach(async () => {
  await h.unmount();
  resetTeamTest();
  await setLanguage('en');
});

describe('the readings of a tool on the team page', () => {
  it('draws one row per reading: ONE signal (the pill with its word) for what is outside the norm, no tinted bar beside it, and nothing at all for a reading inside its norm', async () => {
    plugSampleStore(withReadings);
    await h.mount(page, '/cases/shared/sample-1?tab=diagnose');
    await flush(400);
    await h.openFolds();
    await flush(100);
    expect(rows().length).toBeGreaterThanOrEqual(9);
    // outside the norm, mild: amber, an up arrow word
    const sna = rowOf(/^SNA/)!;
    expect(sna.getAttribute('data-abnormal')).toBe('true');
    // no tinted edge: the pill is the only signal (it used to be a bar AND a pill that said the same twice)
    expect(sna.hasAttribute('data-tone')).toBe(false);
    expect(h.all('[data-tool="ceph"] [data-row][data-tone]')).toHaveLength(0);
    expect(sna.querySelector('[data-status="high"]')?.textContent).toBe('High');
    // the value is plain dark ink with its unit, the norm is quiet text, the sentence is its own line
    expect(sna.querySelector('.cc-r-value')?.textContent).toBe('86°');
    expect(sna.querySelector('[data-norm]')?.textContent).toMatch(/82 ± 2/);
    expect(sna.querySelector('.cc-r-read')?.textContent).toMatch(/Protrusive maxilla/);
    // far outside: still one pill with its word
    expect(h.all('[data-tool="ceph"] [data-row][data-abnormal="true"]').length).toBeGreaterThan(0);
    // inside the norm: no pill and no tint, never counted as outside
    const snd = rowOf(/^SND/)!;
    expect(snd.getAttribute('data-abnormal')).toBeNull();
    expect(snd.querySelector('[data-status]')).toBeNull();
    // colour is never the only signal: every row outside the norm says its status in words, once
    for (const r of rows().filter((x) => x.getAttribute('data-abnormal') === 'true')) {
      expect(r.querySelectorAll('[data-status]')).toHaveLength(1);
      expect(r.querySelector('[data-status]')?.textContent).toMatch(/\S/);
    }
    // the rows are the read-only form of the editor's row: the layout asks for its calm narrow form
    expect(sna.hasAttribute('data-readonly')).toBe(true);
  });

  it('says how many are outside the norm in the tool header, and the jump chip moves the focus to the next one', async () => {
    plugSampleStore(withReadings);
    await h.mount(page, '/cases/shared/sample-1?tab=diagnose');
    await flush(400);
    await h.openFolds();
    await flush(100);
    const abnormal = h.all('[data-tool="ceph"] [data-row][data-abnormal="true"]');
    expect(abnormal.length).toBeGreaterThan(3);
    const chip = h.q('[data-tool="ceph"] [data-jump]')!;
    expect(chip.textContent).toBe(`${abnormal.length} outside the norm`);
    await h.click(chip);
    expect(document.activeElement).toBe(abnormal[0]);
    await h.click(chip);
    expect(document.activeElement).toBe(abnormal[1]);
  });

  it('a long tool offers "All | Outside the norm": the review keeps only the rows outside the norm, and the chip becomes a plain count', async () => {
    plugSampleStore(withReadings);
    await h.mount(page, '/cases/shared/sample-1?tab=diagnose');
    await flush(400);
    await h.openFolds();
    await flush(100);
    const sw = h.q('[data-tool="ceph"] [data-review-switch]')!;
    expect(sw).not.toBeNull();
    const all = rows().length;
    expect(rowOf(/^SND/)).toBeDefined();
    const outsideBtn = [...sw.querySelectorAll('button')].find((b) => /Outside the norm/.test(b.textContent ?? ''))!;
    await h.click(outsideBtn);
    expect(rows().length).toBeLessThan(all);
    expect(rowOf(/^SND/)).toBeUndefined();
    expect(rowOf(/^Nasolabial/)).toBeUndefined();
    expect(rows().every((r) => r.getAttribute('data-abnormal') === 'true')).toBe(true);
    expect(h.q('[data-tool="ceph"] [data-jump]')).toBeNull();
    expect(h.q('[data-tool="ceph"] [data-outside-count]')?.textContent).toMatch(/outside the norm/);
    await h.click([...sw.querySelectorAll('button')].find((b) => b.textContent === 'All'));
    expect(rows().length).toBe(all);
  });

  it('a short tool has no switch (fewer than eight readings) but still counts what is outside the norm', async () => {
    plugSampleStore((c) => ({ ...c, body: { ...c.body, widgets: { ceph: { formatVersion: 1, sna: 86, snb: 80 } } } }));
    await h.mount(page, '/cases/shared/sample-1?tab=diagnose');
    await flush(400);
    await h.openFolds();
    await flush(100);
    expect(h.q('[data-tool="ceph"] [data-review-switch]')).toBeNull();
    expect(h.q('[data-tool="ceph"] [data-jump]')).not.toBeNull();
  });

  it('is read in Arabic: the words of the pill and the sentence are Arabic, nothing is left untranslated', async () => {
    await setLanguage('ar');
    plugSampleStore(withReadings);
    await h.mount(page, '/cases/shared/sample-1?tab=diagnose');
    await flush(400);
    await h.openFolds();
    await flush(100);
    const first = rows().find((r) => r.getAttribute('data-abnormal') === 'true')!;
    expect(first.querySelector('[data-status]')?.textContent).toMatch(/[؀-ۿ]/);
    expect(h.body()).not.toMatch(/\{\{|widgets\./);
    expect(h.q('[data-tool="ceph"] [data-jump]')?.textContent).toMatch(/[؀-ۿ]/);
  });
});

describe('a table that is not a list of readings', () => {
  const plain: WidgetTable = { head: ['Site', 'Depth', 'Note'], rows: [['16 mesial', { text: '7 mm', flag: true }, 'bleeding'], ['16 distal', '3 mm', '']] };

  it('keeps its table: values in dark ink, a flagged cell on a soft red ground with its flag icon', async () => {
    await h.mount(<ToolReadings id="perio" name="Periodontal chart" tables={[{ suffix: '', table: plain }]} lang="en" />);
    expect(h.q('[data-tool="perio"] table')).not.toBeNull();
    expect(h.all('[data-tool="perio"] [data-row]')).toHaveLength(0);
    const cells = h.all('[data-tool="perio"] td');
    expect(cells[0]!.className).toContain('text-ink');
    expect(cells[0]!.className).not.toContain('text-ink-2');
    const flagged = h.q('[data-tool="perio"] td .bg-danger-soft');
    expect(flagged?.textContent).toBe('7 mm');
    expect(flagged?.querySelector('svg')).not.toBeNull();
    // no readings, so no count and no switch
    expect(h.q('[data-tool="perio"] [data-jump]')).toBeNull();
  });

  it('a long reading prints as a statement (small, lighter), a number stays big; the value and its norm share one calm layout', async () => {
    const table: WidgetTable = {
      readings: true,
      head: ['Measure', 'Value', 'Norm', 'Reading'],
      rows: [
        ['Growth stage', 'CS4 · pubertal: peak growth passed in the last 1–2 years', '', { text: '' }],
        ['SNA', '82°', '82 ± 2°', { text: '' }],
      ],
    };
    await h.mount(<ToolReadings id="ceph" name="Cephalometric analysis" tables={[{ suffix: '', table }]} lang="en" />);
    const [long, short] = h.all('[data-tool="ceph"] [data-row]');
    const value = (row: Element | undefined) => row!.querySelector('.cc-r-value > span')!;
    expect(value(long).className).toContain('text-[14px]');
    expect(value(long).className).toContain('font-semibold');
    expect(value(long).className).not.toContain('font-bold');
    expect(value(short).className).toContain('text-[17px]');
    expect(long!.hasAttribute('data-readonly') && short!.hasAttribute('data-readonly')).toBe(true);
  });

  it('a cell with only the old `flag` reads as before, and readingItems tells rows, group headings and notes apart', () => {
    const table: WidgetTable = {
      readings: true,
      head: ['Measure', 'Value', 'Interpretation'],
      rows: [
        [{ text: 'Site 1', head: true }, { text: '', head: true }, { text: '', head: true }],
        ['Width', { text: '5 mm', flag: true }, { text: 'Narrow', flag: true }],
        ['Check', '', { text: 'Review the bone', flag: true }],
      ],
    };
    const items = readingItems(table);
    expect(items.map((i) => i.kind)).toEqual(['head', 'row', 'note']);
    // an old cell (only `flag`) counts as outside the norm, in red
    expect(items[1]).toMatchObject({ kind: 'row', tone: 'danger' });
    expect(items[2]).toMatchObject({ kind: 'note', flag: true, text: 'Review the bone' });
  });
});
