import { useState } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { deleteUserDb, kvDelete, kvSet, openUserDb } from '@/storage/db';
import { ToothChart } from './ToothChart';
import { ToothPlanChart } from './ToothPlanChart';
import type { ChartHost } from './teeth/host';
import { parseToothChart, type ToothChartData } from './teeth/model';
import { parseToothPlan, type ToothPlanData } from './teeth/planModel';
import { resetUsageCache } from './teeth/usage';
import { $, $$, chooseBySearch, click, flush, mount, setupDom, unmount } from './ui.testkit';

/** The two tooth charts outside the case editor: handed a host, they read nothing from the editor, hand every change back as a whole chart, and turn the editor-only parts off. */

const setMedia = (match: (q: string) => boolean) => {
  window.matchMedia = ((q: string) => ({ matches: match(q), media: q, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
};
const tooth = (fdi: string) => $<SVGGElement>(`[data-fdi="${fdi}"]`)!;
const panel = () => $('[data-chart-panel]')!;
const host = (over: Partial<ChartHost> = {}): ChartHost => ({ system: 'FDI', dentition: 'permanent', lang: 'en', ...over });

function Findings({ h, seen }: { h: ChartHost; seen: Array<ToothChartData> }) {
  const [value, setValue] = useState<unknown>(undefined);
  return (
    <ToothChart
      value={value}
      onChange={(v) => {
        seen.push(v as ToothChartData);
        setValue(v);
      }}
      specialty="endo"
      host={h}
    />
  );
}
function Plan({ h, seen }: { h: ChartHost; seen: Array<ToothPlanData> }) {
  const [value, setValue] = useState<unknown>(undefined);
  return (
    <ToothPlanChart
      value={value}
      onChange={(v) => {
        seen.push(v as ToothPlanData);
        setValue(v);
      }}
      specialty="endo"
      host={h}
    />
  );
}

beforeAll(async () => {
  setupDom();
  await openUserDb('chart-host-test');
});
afterAll(() => deleteUserDb('chart-host-test'));
beforeEach(async () => {
  setMedia((q) => q.includes('min-width'));
  await i18n.changeLanguage('en');
  await kvSet('pref.toothNumbering', 'FDI');
  await kvDelete('teeth.usage.findings');
  await kvDelete('teeth.usage.plan');
  resetUsageCache();
  useEditor.setState({ c: null, past: [], future: [] });
});
afterEach(async () => {
  unmount();
  useEditor.setState({ c: null, past: [], future: [] });
  setMedia(() => false);
});

describe('the findings chart with a host', () => {
  it('draws no numbering, dentition or Clear chart controls, opens the same pop-up, and hands back the whole chart', async () => {
    const seen: ToothChartData[] = [];
    const opened = vi.fn();
    mount(<Findings h={host({ onPopup: opened })} seen={seen} />);
    expect($('[data-tooth-chart]')).not.toBeNull();
    expect(document.body.textContent).not.toContain('Numbering');
    expect(document.body.textContent).not.toContain('Dentition');
    click(tooth('16'));
    await flush(30);
    expect(opened).toHaveBeenLastCalledWith(true);
    chooseBySearch(panel(), 'Caries', 'caries');
    await flush(30);
    expect(parseToothChart(seen.at(-1)).teeth['16']?.status).toEqual(['caries']);
    expect(document.body.textContent).not.toContain('Clear chart');
    click($('[data-popup-done]'));
    await flush(30);
    expect(opened).toHaveBeenLastCalledWith(false);
  });

  it('uses the host\'s numbering and says what waits on a tooth, in its name, with a clock', async () => {
    mount(
      <Findings
        h={host({ system: 'Universal', words: { waitingTitle: 'Waiting for the lead', waitingNone: 'Nothing waiting on this tooth', pill: 'Waiting for the lead' }, waiting: { '16': { add: ['caries'], by: ['Dr Sara'], label: 'waiting for the lead', line: 'Dr Sara: adds Caries' } } })}
        seen={[]}
      />,
    );
    expect(tooth('16').getAttribute('aria-label')).toContain('waiting for the lead');
    expect(tooth('16').getAttribute('aria-label')).toContain('(FDI 16)');
    expect($('[data-tooth-badge="waiting"]')).not.toBeNull();
    click(tooth('16'));
    await flush(30);
    // the story box has a row for what waits, with the host's words, and a quiet one for a tooth with nothing waiting
    expect($('[data-story-waiting]', panel())!.textContent).toContain('Dr Sara: adds Caries');
    click(tooth('26'));
    await flush(30);
    expect($('[data-tooth-story]', panel())!.textContent).toContain('Nothing waiting on this tooth');
  });

  it('the host\'s footnote sits in the pop-up\'s footer', async () => {
    mount(<Findings h={host({ footnote: 'A quiet line' })} seen={[]} />);
    click(tooth('16'));
    await flush(30);
    expect($('[data-popup-footnote]')!.textContent).toBe('A quiet line');
  });
});

describe('the planning chart with a host', () => {
  it('reads the findings underneath, the language and the progress from the host, never from the open case of the editor', async () => {
    // an editor case with other findings, in Arabic: the host must not see it
    const stale = blankCase(getSpecialty('endo'));
    stale.output = { ...stale.output, lang: 'ar' };
    stale.widgets = { teeth: { formatVersion: 1, system: 'Palmer', dentition: 'primary', teeth: { '55': { status: ['caries'] } } } };
    useEditor.setState({ c: stale, photos: [], past: [], future: [], save: 'saved' });
    const seen: ToothPlanData[] = [];
    mount(
      <Plan
        h={host({
          widgets: { teeth: { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { '36': { status: ['missing'] } } } },
          progress: new Map([['46', 'done' as const]]),
        })}
        seen={seen}
      />,
    );
    expect(tooth('36').getAttribute('aria-label')).toContain('missing');
    expect($('[data-fdi="55"]')).toBeNull();
    expect($('[data-tooth-badge="done"]')).not.toBeNull();
    // no dentition control, no plan chips strip, no copy-extraction button
    expect(document.body.textContent).not.toContain('Dentition');
    expect($('section[data-suggestions]')).toBeNull();
    click(tooth('16'));
    await flush(30);
    chooseBySearch(panel(), 'Crown', 'crown');
    await flush(30);
    expect(parseToothPlan(seen.at(-1)).teeth['16']?.plan).toEqual(['crown']);
    // the editor's case was not touched: nothing was committed there
    expect(useEditor.getState().c!.widgets.teethPlan).toBeUndefined();
    expect(useEditor.getState().past).toHaveLength(0);
    expect(document.body.textContent).not.toContain('Clear chart');
  });

  it('tells the host when its pop-up opens and closes', async () => {
    const opened = vi.fn();
    mount(<Plan h={host({ onPopup: opened })} seen={[]} />);
    click(tooth('16'));
    await flush(30);
    expect(opened).toHaveBeenLastCalledWith(true);
    click($('[data-popup-done]'));
    await flush(30);
    expect(opened).toHaveBeenLastCalledWith(false);
    expect($$('[data-tooth-popup]')).toHaveLength(0);
  });

  it('a pop-up still open when the chart goes away is closed for the host too (the session ends)', async () => {
    const opened = vi.fn();
    mount(<Plan h={host({ onPopup: opened })} seen={[]} />);
    click(tooth('16'));
    await flush(30);
    unmount();
    expect(opened).toHaveBeenLastCalledWith(false);
  });
});
