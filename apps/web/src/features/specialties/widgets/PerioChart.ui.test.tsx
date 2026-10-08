import { useState } from 'react';
import { act } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { deleteUserDb, kvSet, openUserDb } from '@/storage/db';
import { PerioChart } from './PerioChart';
import { PERIO_WORDS } from './norms.perio';
import { parsePerioChart, type PerioChartData } from './perio/model';
import { parseToothChart } from './teeth/model';
import { $, $$, button, click, flush, mount, setupDom, typeInto, unmount } from './ui.testkit';
import { setCycle } from '@/test/cycleSwitch';

let latest: PerioChartData | undefined;
let changes = 0;

function Harness({ initial, specialty = 'perio' }: { initial?: unknown; specialty?: string }) {
  const [v, setV] = useState<unknown>(initial);
  latest = parsePerioChart(v);
  return (
    <PerioChart
      value={v}
      onChange={(n) => {
        changes++;
        setV(n);
      }}
      specialty={specialty}
    />
  );
}

const cell = (tooth: string, site: number) => $<HTMLButtonElement>(`[data-site="${tooth}.${site}"]`)!;
const focused = () => (document.activeElement as HTMLElement | null)?.getAttribute('data-site');
const press = (el: Element | null, k: string, init: KeyboardEventInit = {}) => {
  if (!el) throw new Error('press: element not found');
  act(() => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }));
  });
};
/** Types a run of keys, each on whatever cell has the focus (the way a dentist at a keyboard does). */
const typeKeys = (keys: string) => {
  for (const k of keys.split('')) press(document.activeElement, k);
};
const tab = (name: RegExp | string) => $$<HTMLButtonElement>('[role="tab"]').find((t) => (typeof name === 'string' ? t.textContent === name : name.test(t.textContent ?? '')))!;
const summary = () => $('[data-summary]')!.textContent!;

const startCase = (widgets: Record<string, unknown> = {}) => {
  const c = blankCase(getSpecialty('perio'));
  c.widgets = widgets;
  useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved' });
  return c;
};

beforeAll(async () => {
  setupDom();
  await openUserDb('perio-ui-test');
});
afterAll(() => deleteUserDb('perio-ui-test'));
beforeEach(async () => {
  setCycle(false); // the earlier ten-step editor and tap-to-add suggestions; the connected flow has its own tests (features/cases/cycle, Editor.cycle.ui.test.tsx)
  latest = undefined;
  changes = 0;
  await i18n.changeLanguage('en');
  await kvSet('pref.toothNumbering', 'FDI');
  startCase();
});
afterEach(async () => {
  setCycle(null);
  unmount();
  await useEditor.getState().flush();
  useEditor.setState({ c: null, past: [], future: [] });
});

describe('the four surfaces', () => {
  it('shows tabs for upper buccal, upper palatal, lower lingual, lower buccal and a per-tooth tab, and one surface at a time', () => {
    mount(<Harness />);
    expect($$('[role="tab"]').map((t) => t.textContent)).toEqual(['Upper buccal', 'Upper palatal', 'Lower lingual', 'Lower buccal', 'Per tooth']);
    expect($('[role="tablist"]')!.className).toContain('overflow-x-auto'); // the tabs scroll sideways on a phone
    expect(tab('Upper buccal').getAttribute('aria-selected')).toBe('true');
    expect($$('[data-grid]')).toHaveLength(1);
    expect($('[data-grid="UB"]')).toBeTruthy();
    expect($$('[data-site]')).toHaveLength(14 * 3); // 28 teeth on the chart, 14 on an arch, 3 sites each
    click(tab('Lower lingual'));
    expect($$('[data-grid]')).toHaveLength(1);
    expect($('[data-grid="LL"]')).toBeTruthy();
    expect($('[data-grid="UB"]')).toBeNull();
  });

  it('draws teeth as the viewer sees them (patient’s right on the left) and says which way the entry runs', () => {
    mount(<Harness />);
    const labels = (g: string) => $$('[data-tooth]', $(`[data-grid="${g}"]`)!).map((e) => e.getAttribute('data-tooth'));
    expect(labels('UB').slice(0, 3)).toEqual(['17', '16', '15']);
    expect(labels('UB').at(-1)).toBe('27');
    expect($('[data-order]')!.textContent).toBe('Order: patient’s right to left');
    expect($('[data-grid]')!.getAttribute('dir')).toBe('ltr');
    click(tab('Upper palatal'));
    expect($('[data-order]')!.textContent).toBe('Order: patient’s left to right');
    click(tab('Lower buccal'));
    expect($('[data-order]')!.textContent).toBe('Order: patient’s left to right');
    click(tab('Lower lingual'));
    expect($('[data-order]')!.textContent).toBe('Order: patient’s right to left');
  });

  it('moves between tabs with the arrow keys', () => {
    mount(<Harness />);
    press(tab('Upper buccal'), 'ArrowRight');
    expect(tab('Upper palatal').getAttribute('aria-selected')).toBe('true');
    press(tab('Upper palatal'), 'ArrowLeft');
    press(tab('Upper buccal'), 'ArrowLeft'); // wraps round to the last tab
    expect(tab('Per tooth').getAttribute('aria-selected')).toBe('true');
  });

  it('numbers the teeth in the dentist’s system', async () => {
    await kvSet('pref.toothNumbering', 'Universal');
    mount(<Harness />);
    await flush();
    expect($$('[data-tooth]', $('[data-grid]')!).slice(0, 2).map((e) => e.textContent)).toEqual(['2', '3']);
    expect(latest!.system).toBeUndefined(); // nothing is stored until the dentist enters something
    click(cell('17', 2));
    press(cell('17', 2), '4');
    expect(latest!.system).toBe('Universal');
  });
});

describe('typing depths: auto-advance in the standard charting order', () => {
  it('a digit stores the depth and moves to the next site, tooth after tooth, and the chart is left focused on the new site', () => {
    mount(<Harness />);
    click(cell('17', 2));
    expect(focused()).toBeNull(); // clicking selects; a click does not need to take the focus
    cell('17', 2).focus();
    typeKeys('534');
    expect(latest!.teeth['17'].pd).toEqual([4, 3, 5, null, null, null]); // typed DB, B, MB
    expect(focused()).toBe('16.2'); // on to the next tooth’s distal site
    typeKeys('2');
    expect(latest!.teeth['16'].pd[2]).toBe(2);
    expect(focused()).toBe('16.1');
    expect(cell('16', 1).getAttribute('data-active')).toBe('true');
    expect(cell('17', 2).getAttribute('data-pd')).toBe('5');
  });

  it('crosses the midline on the patient’s left half in the opposite site order (MB, B, DB)', () => {
    mount(<Harness />);
    cell('11', 2).focus();
    typeKeys('333'); // tooth 11 on the patient’s right: DB, B, MB, then over the midline to 21
    expect(focused()).toBe('21.0');
    typeKeys('424');
    expect(latest!.teeth['21'].pd).toEqual([4, 2, 4, null, null, null]);
    expect(focused()).toBe('22.0');
  });

  it('the upper palatal surface runs back the other way and starts at the patient’s left', () => {
    mount(<Harness />);
    click(tab('Upper palatal'));
    cell('27', 5).focus();
    typeKeys('123');
    expect(latest!.teeth['27'].pd).toEqual([null, null, null, 3, 2, 1]); // DP, P, MP
    expect(focused()).toBe('26.5');
  });

  it('stays on the last site at the end of the surface', () => {
    mount(<Harness />);
    cell('27', 2).focus();
    typeKeys('7');
    expect(latest!.teeth['27'].pd[2]).toBe(7);
    expect(focused()).toBe('27.2');
    typeKeys('8');
    expect(latest!.teeth['27'].pd[2]).toBe(8);
  });

  it('+ then a digit gives 10–15; a number above 15 is refused; + again cancels', () => {
    mount(<Harness />);
    cell('17', 2).focus();
    typeKeys('+2');
    expect(latest!.teeth['17'].pd[2]).toBe(12);
    expect(focused()).toBe('17.1');
    typeKeys('+9');
    expect(latest!.teeth['17']?.pd[1]).toBeNull(); // 19 is refused and nothing moves
    expect(focused()).toBe('17.1');
    typeKeys('++6');
    expect(latest!.teeth['17'].pd[1]).toBe(6);
    typeKeys('+');
    expect($('[data-now]')!.textContent).toContain('10+');
  });

  it('B marks bleeding on the current site and stays there; B again takes it off; Space does the same', () => {
    mount(<Harness />);
    cell('17', 2).focus();
    typeKeys('b');
    expect(latest!.teeth['17'].bop).toEqual([2]);
    expect(focused()).toBe('17.2');
    expect(cell('17', 2).hasAttribute('data-bop')).toBe(true);
    expect(cell('17', 2).getAttribute('aria-label')).toContain('bleeding');
    typeKeys('B');
    expect(latest!.teeth['17']).toBeUndefined();
    typeKeys(' ');
    expect(latest!.teeth['17'].bop).toEqual([2]);
    typeKeys('6'); // depth and bleeding on one site
    expect(latest!.teeth['17'].pd[2]).toBe(6);
    expect(latest!.teeth['17'].bop).toEqual([2]);
  });

  it('Enter and Shift+Enter walk the charting order without changing anything', () => {
    mount(<Harness />);
    cell('17', 2).focus();
    press(document.activeElement, 'Enter');
    expect(focused()).toBe('17.1');
    press(document.activeElement, 'Enter');
    press(document.activeElement, 'Enter');
    expect(focused()).toBe('16.2');
    press(document.activeElement, 'Enter', { shiftKey: true });
    expect(focused()).toBe('17.0');
    expect(changes).toBe(0);
  });

  it('the arrow keys move across the drawn row (left to right on screen), Home and End jump to the ends', () => {
    mount(<Harness />);
    cell('17', 2).focus();
    press(document.activeElement, 'ArrowRight');
    expect(focused()).toBe('17.1');
    press(document.activeElement, 'ArrowLeft');
    press(document.activeElement, 'ArrowLeft'); // already at the first
    expect(focused()).toBe('17.2');
    press(document.activeElement, 'End');
    expect(focused()).toBe('27.2');
    press(document.activeElement, 'Home');
    expect(focused()).toBe('17.2');
    // the palatal tab is charted right to left but the arrow keys still follow what is on screen
    click(tab('Upper palatal'));
    cell('17', 5).focus();
    press(document.activeElement, 'ArrowRight');
    expect(focused()).toBe('17.4');
  });

  it('Backspace clears the depth under the cursor; on an empty site it steps back and clears that one; Delete clears in place', () => {
    mount(<Harness initial={{ teeth: { '17': { pd: [5, 4, 3, null, null, null] } } }} />);
    cell('17', 1).focus();
    press(document.activeElement, 'Backspace');
    expect(latest!.teeth['17'].pd).toEqual([5, null, 3, null, null, null]);
    expect(focused()).toBe('17.1');
    press(document.activeElement, 'Backspace'); // empty: back to DB and clear it
    expect(latest!.teeth['17'].pd).toEqual([5, null, null, null, null, null]);
    expect(focused()).toBe('17.2');
    press(document.activeElement, 'Delete');
    expect(latest!.teeth['17'].pd[2]).toBeNull();
    expect(focused()).toBe('17.2');
  });

  it('colours amber from 4 mm and red from 6 mm, and the number is always shown too', () => {
    mount(<Harness initial={{ teeth: { '17': { pd: [3, 4, 6, null, null, null] }, '16': { pd: [5, 7, null, null, null, null] } } }} />);
    expect(cell('17', 0).className).not.toMatch(/bg-warn-soft|bg-danger/); // site 0 (MB) is 3 mm
    expect(cell('17', 0).textContent).toBe('3');
    expect(cell('17', 1).className).toContain('bg-warn-soft'); // 4
    expect(cell('17', 2).className).toContain('bg-danger'); // 6
    expect(cell('17', 2).textContent).toBe('6');
    expect(cell('16', 0).className).toContain('bg-warn-soft'); // 5
    expect(cell('16', 1).className).toContain('bg-danger'); // 7
  });

  it('every cell has a spoken name with tooth, site, depth and bleeding; only one cell is in the tab order', () => {
    mount(<Harness initial={{ teeth: { '17': { pd: [3, 4, 6, null, null, null], bop: [2] } } }} />);
    expect(cell('17', 2).getAttribute('aria-label')).toBe('Tooth 17, DB: 6 mm, bleeding');
    expect(cell('17', 0).getAttribute('aria-label')).toBe('Tooth 17, MB: 3 mm');
    expect(cell('16', 2).getAttribute('aria-label')).toBe('Tooth 16, DB: not probed');
    expect($$('[data-site]').filter((c) => c.tabIndex === 0)).toHaveLength(1);
  });
});

describe('recession', () => {
  const rec = (tooth: string, side: string) => $<HTMLInputElement>(`input[aria-label="Tooth ${tooth}, ${side} recession in millimetres"]`)!;

  it('one input per tooth for the side on show; a typed 0 is stored (it is an answer), blank clears', () => {
    mount(<Harness />);
    typeInto(rec('16', 'buccal'), '0');
    expect(latest!.teeth['16'].recB).toBe(0);
    typeInto(rec('16', 'buccal'), '3');
    expect(latest!.teeth['16'].recB).toBe(3);
    typeInto(rec('16', 'buccal'), '');
    expect(latest!.teeth['16']).toBeUndefined();
    expect(rec('16', 'buccal').getAttribute('dir')).toBe('ltr');
    expect(rec('16', 'buccal').inputMode).toBe('text'); // a minus sign has to be typeable
  });

  it('the palatal and lingual tabs write the other side; letters and values over 15 are not taken', () => {
    mount(<Harness />);
    click(tab('Upper palatal'));
    typeInto(rec('16', 'palatal'), '2');
    expect(latest!.teeth['16']).toMatchObject({ recL: 2 });
    expect(latest!.teeth['16'].recB).toBeUndefined();
    typeInto(rec('16', 'palatal'), '2x');
    expect(latest!.teeth['16'].recL).toBe(2);
    typeInto(rec('16', 'palatal'), '99');
    expect(latest!.teeth['16'].recL).toBe(2);
    click(tab('Lower lingual'));
    expect(rec('36', 'lingual')).toBeTruthy();
  });
});

describe('a margin above the cemento-enamel junction', () => {
  const rec = (tooth: string, side: string) => $<HTMLInputElement>(`input[aria-label="Tooth ${tooth}, ${side} recession in millimetres"]`)!;

  it('is typed with a minus sign and stored as a negative number; a lone minus waits, and -0 is 0', () => {
    mount(<Harness />);
    typeInto(rec('16', 'buccal'), '-');
    expect(latest!.teeth['16']).toBeUndefined();
    typeInto(rec('16', 'buccal'), '-2');
    expect(latest!.teeth['16'].recB).toBe(-2);
    typeInto(rec('16', 'buccal'), '-11');
    expect(latest!.teeth['16'].recB).toBe(-2); // further above the CEJ than the chart accepts
    typeInto(rec('16', 'buccal'), '-0');
    expect(Object.is(latest!.teeth['16'].recB, 0)).toBe(true);
  });
});

describe('the number pad', () => {
  const pad = () => $('[data-pad]')!;
  const key4 = (name: string | RegExp) => button(name, pad())!;

  it('has 44 px keys, is hidden on a mouse screen and shown on a touch screen, with a switch for the first', () => {
    mount(<Harness />);
    expect(pad().className).toContain('hidden pointer-coarse:grid');
    expect(pad().getAttribute('dir')).toBe('ltr');
    for (const b of $$<HTMLButtonElement>('button', pad())) expect(b.className).toContain('min-h-12');
    click(button('Number pad', document.body)!);
    expect(pad().className).toContain(' grid');
    expect(pad().className).not.toContain('hidden');
    expect(button('Number pad', document.body)!.getAttribute('aria-pressed')).toBe('true');
  });

  it('digits enter a depth and advance like the keyboard does', () => {
    mount(<Harness />);
    click(cell('17', 2));
    click(key4('5'));
    click(key4('3'));
    expect(latest!.teeth['17'].pd).toEqual([null, 3, 5, null, null, null]);
    expect(cell('17', 0).getAttribute('data-active')).toBe('true');
    expect($('[data-now]')!.textContent).toBe('Now: tooth 17, MB');
  });

  it('starts at the first site of the surface when nothing is chosen, and 10+ then a digit gives 10–15', () => {
    mount(<Harness />);
    click(key4('6'));
    expect(latest!.teeth['17'].pd[2]).toBe(6);
    click(key4('Add 10 to the next digit'));
    expect(key4('Add 10 to the next digit').getAttribute('aria-pressed')).toBe('true');
    click(key4('4'));
    expect(latest!.teeth['17'].pd[1]).toBe(14);
    expect(key4('Add 10 to the next digit').getAttribute('aria-pressed')).toBe('false');
  });

  it('BOP toggles bleeding on the current site; the clear key clears it and steps back; previous / next move without changing', () => {
    mount(<Harness />);
    click(cell('17', 2));
    click(key4('Toggle bleeding on probing'));
    expect(latest!.teeth['17'].bop).toEqual([2]);
    click(key4('Next site'));
    click(key4('Next site'));
    expect(cell('17', 0).getAttribute('data-active')).toBe('true');
    click(key4('Previous site'));
    expect(cell('17', 1).getAttribute('data-active')).toBe('true');
    click(key4('4'));
    expect(latest!.teeth['17'].pd[1]).toBe(4);
    click(key4('Clear this site')); // on MB (empty): back to B and clear it
    expect(latest!.teeth['17'].pd[1]).toBeNull();
  });
});

describe('teeth that are not there', () => {
  it('skips teeth the tooth chart marks missing: no cells for them, and the path jumps over them', () => {
    startCase({ teeth: { formatVersion: 1, teeth: { '16': { status: ['missing'] }, '36': { status: ['implant'] } } } });
    mount(<Harness />);
    expect($$('[data-site^="16."]')).toHaveLength(0);
    expect($$('[data-site]')).toHaveLength(13 * 3);
    cell('17', 2).focus();
    typeKeys('333');
    expect(focused()).toBe('15.2'); // 16 is skipped
    click(tab('Lower lingual'));
    expect($$('[data-site^="36."]')).toHaveLength(0);
  });

  it('third molars join the chart only when switched on', () => {
    mount(<Harness />);
    expect($$('[data-site^="18."]')).toHaveLength(0);
    click($$<HTMLInputElement>('input[type="checkbox"]').find((c) => c.closest('label')!.textContent === 'Include third molars')!);
    expect(latest!.thirdMolars).toBe(true);
    expect($$('[data-site^="18."]')).toHaveLength(3);
    expect($$('[data-site]')).toHaveLength(16 * 3);
  });
});

describe('per tooth', () => {
  const row = (fdi: string) => $(`[data-pertooth] [data-tooth="${fdi}"]`)!;

  it('marking a tooth missing writes it into the shared tooth chart (one record), skips it on the chart, and Present undoes it', () => {
    mount(<Harness />);
    click(tab('Per tooth'));
    click(button('Mark tooth 16 missing', row('16'))!);
    const chart = () => parseToothChart(useEditor.getState().c!.widgets.teeth);
    expect(chart().teeth['16'].status).toEqual(['missing']);
    expect(row('16').textContent).toContain('Missing');
    click(tab('Upper buccal'));
    expect($$('[data-site^="16."]')).toHaveLength(0);
    click(tab('Per tooth'));
    click(button('Mark tooth 16 present', row('16'))!);
    expect(chart().teeth['16']).toBeUndefined();
    // the tooth chart keeps what else it had
    useEditor.getState().update((d) => {
      d.widgets = { teeth: { formatVersion: 1, system: 'Palmer', dentition: 'permanent', teeth: { '26': { status: ['caries'] } } } };
    });
    click(button('Mark tooth 16 missing', row('16'))!);
    const w = useEditor.getState().c!.widgets.teeth as { system: string; teeth: Record<string, { status: string[] }> };
    expect(w.system).toBe('Palmer');
    expect(w.teeth['26'].status).toEqual(['caries']);
    expect(w.teeth['16'].status).toEqual(['missing']);
  });

  it('a tooth the chart holds as a KIND of missing (extracted, say) is missing too, and Present takes that kind off', () => {
    startCase({ teeth: { formatVersion: 1, teeth: { '16': { status: ['missing.extracted'] }, '26': { status: ['caries'] } } } });
    mount(<Harness />);
    click(tab('Per tooth'));
    expect(row('16').textContent).toContain('Missing');
    expect($$('[data-site^="16."]')).toHaveLength(0);
    click(button('Mark tooth 16 present', row('16'))!);
    const chart = parseToothChart(useEditor.getState().c!.widgets.teeth);
    expect(chart.teeth['16']).toBeUndefined();
    expect(chart.teeth['26'].status).toEqual(['caries']);
  });

  it('a tooth the chart shows as an implant or a pontic is “not charted” without a switch', () => {
    startCase({ teeth: { teeth: { '36': { status: ['implant'] } } } });
    mount(<Harness />);
    click(tab('Per tooth'));
    expect(row('36').textContent).toContain('Not charted');
    expect(button(/Mark tooth 36/, row('36'))).toBeNull();
    expect(button(/Mark tooth 36/, row('36'))).toBeNull();
  });

  it('sets mobility for any tooth, furcation only for molars and upper premolars, and plaque', () => {
    mount(<Harness />);
    click(tab('Per tooth'));
    click(button('Tooth 16 mobility grade 2')!);
    click(button('Tooth 16 furcation degree III')!);
    expect(latest!.teeth['16']).toMatchObject({ mob: 2, fur: 3 });
    expect(button(/Tooth 11 furcation/)).toBeNull();
    expect(button(/Tooth 14 furcation/)).toBeTruthy(); // upper premolar
    expect(button(/Tooth 34 furcation/)).toBeNull(); // lower premolar
    click(button('Tooth 16 mobility grade 0')!);
    expect(latest!.teeth['16'].mob).toBeUndefined();
    const plaque = $$<HTMLInputElement>('input[type="checkbox"]', row('11'))[0];
    click(plaque);
    expect(latest!.teeth['11'].plaque).toBe(true);
  });
});

describe('summary, suggestions and the case', () => {
  it('shows nothing until there are depths, then the numbers, with bleeding and pockets flagged', () => {
    mount(<Harness />);
    expect(summary()).toContain('Enter probing depths');
    cell('17', 2).focus();
    typeKeys('4');
    press(cell('17', 1), 'b');
    typeKeys('2');
    expect(summary()).toContain('Sites probed');
    expect(summary()).toContain('Bleeding on probing');
    expect($('[data-row="sites4"] dd')!.className).toContain('text-danger');
    expect($('[data-row="sites"] dd')!.textContent).toBe('2');
  });

  it('suggests chips from the readings and adds one to the right problem column of the case, once', () => {
    mount(<Harness initial={{ teeth: { '16': { pd: [3, 7, 3, 3, 3, 3], bop: [0, 1, 2, 3, 4, 5], fur: 2 } } }} />);
    const strip = $('section[data-suggestions]')!;
    expect(strip.textContent).toContain('Deep pockets (>5mm)');
    expect(strip.textContent).toContain('Problem list · Clinical findings');
    const chip = $$<HTMLButtonElement>('li > button:first-child', strip).find((b) => b.textContent!.includes('Deep pockets'))!;
    click(chip);
    // perio problem columns: Diagnosis, Risk factors, Clinical findings
    expect(useEditor.getState().c!.problem['2']).toEqual([{ text: 'Deep pockets (>5mm)', hl: false }]);
    expect(chip.getAttribute('aria-pressed')).toBe('true');
    click(chip); // the chip is a toggle: a second tap takes it out of the case again
    expect(useEditor.getState().c!.problem['2']).toEqual([]);
    expect(chip.getAttribute('aria-pressed')).toBe('false');
  });

  it('says what it needs before it will stage: recession', () => {
    mount(<Harness initial={{ teeth: { '16': { pd: [3, 5, 3, 3, 3, 3] }, '26': { pd: [3, 5, 3, 3, 3, 3] } } }} />);
    expect($('[data-row="stage"] dd')!.textContent).toBe(PERIO_WORDS.stageNeedsData.en);
    expect($('[data-row="case"] dd')!.textContent).toContain('needs attachment-level data');
    expect($$('li > button:first-child', $('section[data-suggestions]')!).some((b) => /Stage I/.test(b.textContent!))).toBe(false);
  });

  it('smoking and diabetes modifiers are optional selects that only toggle a stored value', () => {
    mount(<Harness />);
    const group = (name: string) => $$('[role="radiogroup"]').find((g) => g.textContent!.includes(name))!;
    click(button('Smoker, 10 or more a day', group('Smoker'))!);
    expect(latest!.smoking).toBe('heavy');
    click(button('Smoker, 10 or more a day', group('Smoker'))!);
    expect(latest!.smoking).toBeUndefined();
    click(button('Diabetes, HbA1c under 7.0%', group('Diabetes'))!);
    expect(latest!.diabetes).toBe('controlled');
  });

  it('every edit goes through onChange (the case’s undo and autosave) and the input is not mutated', () => {
    const initial = Object.freeze({ formatVersion: 1, teeth: Object.freeze({}) });
    mount(<Harness initial={initial} />);
    cell('17', 2).focus();
    typeKeys('5');
    expect(changes).toBe(1);
    expect(initial).toEqual({ formatVersion: 1, teeth: {} });
  });
});

describe('Arabic and RTL', () => {
  it('speaks Arabic and keeps the grid, the pad and the inputs left-to-right', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    mount(<Harness initial={{ teeth: { '16': { pd: [3, 7, 3, 3, 3, 3], bop: [1] } } }} />);
    expect($$('[role="tab"]').map((t) => t.textContent)).toEqual(['العلوي الشدقي', 'العلوي الحنكي', 'السفلي اللساني', 'السفلي الشدقي', 'لكل سن']);
    expect($('[data-grid]')!.getAttribute('dir')).toBe('ltr');
    expect($('[data-pad]')!.getAttribute('dir')).toBe('ltr');
    expect($('[data-order]')!.textContent).toBe('الترتيب: من يمين المريض إلى يساره');
    expect(cell('16', 1).getAttribute('aria-label')).toBe('السن 16، B: 7 مم، نزف');
    expect($('input[inputmode="numeric"]')!.getAttribute('dir')).toBe('ltr');
    expect($('[data-summary]')!.textContent).toContain('المواضع المفحوصة');
    expect(button('إضافة', document.body)).toBeNull();
    document.documentElement.dir = 'ltr';
  });
});
