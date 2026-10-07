import { act, useState, type ReactNode } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { deleteUserDb, kvGet, kvSet, openUserDb } from '@/storage/db';
import { ToothChart } from './ToothChart';
import { parseToothChart, type ToothChartData } from './teeth/model';
import { $, $$, button, click, flush, key, mount, setupDom, typeInto, unmount } from './ui.testkit';

let latest: ToothChartData | undefined;

function Harness({ initial, specialty = 'endo', stateExtra }: { initial?: unknown; specialty?: string; stateExtra?: (fdi: string) => ReactNode }) {
  const [v, setV] = useState<unknown>(initial);
  latest = v ? parseToothChart(v) : undefined;
  return <ToothChart value={v} onChange={setV} specialty={specialty} stateExtra={stateExtra} />;
}

const tooth = (fdi: string) => $<HTMLButtonElement>(`[data-fdi="${fdi}"]`)!;
const teeth = () => $$<HTMLButtonElement>('[data-fdi]');
const panel = () => $('[data-chart-panel]')!;
const heading = () => $('[aria-live="polite"]', panel())!.textContent;
const pressed = () => teeth().filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.dataset.fdi);
const quick = (name: string) => button(name, $('[data-quick-select]')!)!;
/** Choose an option by name. A root with sub-options opens its level first; the chip "Just <name>" then sets the root itself. */
const choose = (name: string, within: ParentNode = panel()) => {
  click(button(name, within));
  const just = button(`Just ${name}`, within);
  if (just) {
    click(just);
    click(button('Back to the list', within)); // the picker stays on the level after a tap
  }
};
const mouse = (el: Element, init: MouseEventInit = {}) => act(() => void el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...init })));
const escape = () => act(() => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
const noMatch = (q: string) => ({ matches: false, media: q, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false });
const media = (match: (q: string) => boolean) => {
  window.matchMedia = ((q: string) => ({ ...noMatch(q), matches: match(q) })) as typeof window.matchMedia;
};

beforeAll(async () => {
  setupDom();
  await openUserDb('tooth-chart-test');
});
afterAll(() => deleteUserDb('tooth-chart-test'));
beforeEach(async () => {
  latest = undefined;
  await kvSet('pref.toothNumbering', 'FDI');
  await i18n.changeLanguage('en');
});
afterEach(() => {
  unmount();
  useEditor.setState({ c: null, past: [], future: [] });
  media(() => false);
});

describe('tooth chart', () => {
  it('draws the 32 permanent teeth as focusable buttons, the patient’s right on the viewer’s left', () => {
    mount(<Harness />);
    const all = teeth();
    expect(all).toHaveLength(32);
    expect(all.slice(0, 16).map((b) => b.dataset.fdi)).toEqual(['18', '17', '16', '15', '14', '13', '12', '11', '21', '22', '23', '24', '25', '26', '27', '28']);
    expect(all.slice(16).map((b) => b.dataset.fdi)).toEqual(['48', '47', '46', '45', '44', '43', '42', '41', '31', '32', '33', '34', '35', '36', '37', '38']);
    expect(all.every((b) => b.tagName === 'BUTTON' && b.type === 'button')).toBe(true);
    // one tab stop for the whole chart (roving tabindex)
    expect(all.filter((b) => b.tabIndex === 0)).toHaveLength(1);
    // the chart keeps its physical left-to-right layout in every language
    expect($('[data-tooth-chart] [dir="ltr"]')).toBeTruthy();
    expect(tooth('16').getAttribute('aria-label')).toBe('Tooth 16');
    // every tooth reports whether it is selected
    expect(all.every((b) => b.getAttribute('aria-pressed') === 'false')).toBe(true);
  });

  it('says what to do in one line, has no "select several" button, no popover, and says nothing else around the chart', () => {
    mount(<Harness />);
    expect(heading()).toBe('Tap teeth to record a finding.');
    expect(panel().getAttribute('role')).toBe('region');
    expect(panel().getAttribute('aria-labelledby')).toBe($('[aria-live="polite"]', panel())!.id);
    expect($$('button[aria-pressed]', panel())).toHaveLength(0); // no options until teeth are selected
    expect(button('Select several teeth')).toBeNull();
    expect($('[role="dialog"]')).toBeNull();
    const text = document.body.textContent!;
    expect(text).not.toContain('Seen from the front');
    expect(text).not.toContain('swipe sideways');
    expect(text).not.toContain('Tap a tooth to record');
    // a screen reader still hears which side is which
    expect($('.sr-only', $('[data-tooth-chart]')!)!.textContent).toBe('The patient’s right is on your left.');
  });

  it('shows the picker for one tapped tooth in the panel, sets findings, and names them on the tooth', () => {
    mount(<Harness />);
    click(tooth('16'));
    expect(heading()).toBe('Tooth 16 · upper right first molar');
    expect($('[role="dialog"]')).toBeNull();
    expect(pressed()).toEqual(['16']);
    choose('Caries');
    choose('Crown');
    expect(latest?.teeth['16'].status).toEqual(['caries', 'crown']);
    expect(tooth('16').getAttribute('aria-label')).toBe('Tooth 16: caries, crown');
    expect(button('Caries', panel())!.getAttribute('aria-pressed')).toBe('true');
    // toggling removes
    choose('Caries');
    expect(latest?.teeth['16'].status).toEqual(['crown']);
    expect(tooth('16').getAttribute('aria-label')).toBe('Tooth 16: crown');
  });

  it('offers every finding of the fixed list and a note for "other"', () => {
    mount(<Harness />);
    click(tooth('26'));
    const names = $$('button[aria-pressed]', panel()).map((b) => b.textContent!.trim());
    expect(names).toEqual(['Missing', 'Caries', 'Restoration / filling', 'Root canal treated', 'Crown', 'Bridge abutment', 'Bridge pontic', 'Implant', 'Impacted', 'Extraction planned', 'Mobile', 'Fractured', 'Other (note)']);
    expect($('input', panel())).toBeNull();
    click(button('Other (note)', panel()));
    expect($('input', panel())).toBeTruthy();
    typeInto($('input', panel()) as HTMLInputElement, 'cracked cusp');
    expect(latest!.teeth['26']).toEqual({ status: ['other'], note: 'cracked cusp' });
  });

  it('clears one tooth', () => {
    mount(<Harness initial={{ teeth: { 16: { status: ['caries'] }, 26: { status: ['crown'] } } }} />);
    click(tooth('16'));
    click(button('Clear this tooth', panel()));
    expect(Object.keys(latest!.teeth)).toEqual(['26']);
    expect(button('Clear this tooth', panel())!.disabled).toBe(true); // nothing left on it
  });

  it('selects teeth by tapping them, with no mode to switch on: three taps select three', () => {
    mount(<Harness />);
    for (const f of ['16', '26', '36']) click(tooth(f));
    expect(pressed()).toEqual(['16', '26', '36']);
    expect(heading()).toBe('3 teeth: 16, 26, 36');
    expect($('[role="dialog"]')).toBeNull();
    // a second tap on a selected tooth takes it out again
    click(tooth('26'));
    expect(heading()).toBe('2 teeth: 16, 36');
    click(tooth('16'));
    expect(heading()).toBe('Tooth 36 · lower left first molar');
    click(tooth('36'));
    expect(heading()).toBe('Tap teeth to record a finding.');
  });

  it('applies a finding to all selected teeth, and takes it off all of them again', () => {
    mount(<Harness />);
    for (const f of ['16', '26', '36']) click(tooth(f));
    choose('Missing');
    expect(Object.keys(latest!.teeth).sort()).toEqual(['16', '26', '36']);
    expect(Object.values(latest!.teeth).every((t) => t.status.join() === 'missing')).toBe(true);
    // the selection stays, so a second option can go onto the same teeth
    expect(pressed()).toEqual(['16', '26', '36']);
    choose('Caries');
    expect(latest!.teeth['26'].status).toEqual(['missing', 'caries']);
    // every selected tooth already has it: pressing again removes it from all
    choose('Missing');
    expect(latest!.teeth['26'].status).toEqual(['caries']);
    expect(button('Caries', panel())!.getAttribute('aria-pressed')).toBe('true');
    expect(button('Missing', panel())!.getAttribute('aria-pressed')).toBe('false');
  });

  it('shows an option as held only when ALL the selected teeth hold it, and has no note box for several teeth', () => {
    mount(<Harness initial={{ teeth: { 16: { status: ['caries', 'other'], note: 'x' }, 26: { status: ['caries'] } } }} />);
    click(tooth('16'));
    expect($('input', panel())).toBeTruthy();
    click(tooth('26'));
    expect(button('Caries', panel())!.getAttribute('aria-pressed')).toBe('true');
    expect(button('Other (note)', panel())!.getAttribute('aria-pressed')).toBe('false');
    expect($('input', panel())).toBeNull();
  });

  it('clears all the selected teeth in one undoable update, asking nothing', () => {
    const onChange = vi.fn();
    const Wrapper = () => {
      const [v, setV] = useState<unknown>({ teeth: { 16: { status: ['caries'] }, 26: { status: ['crown'] }, 36: { status: ['implant'] } } });
      latest = parseToothChart(v);
      return <ToothChart value={v} onChange={(x) => (onChange(x), setV(x))} specialty="endo" />;
    };
    mount(<Wrapper />);
    click(tooth('16'));
    click(tooth('26'));
    expect(button('Clear these teeth', panel())).toBeTruthy();
    click(button('Clear these teeth', panel()));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(Object.keys(latest!.teeth)).toEqual(['36']);
    expect($('[role="dialog"]')).toBeNull();
  });

  describe('the selection reset', () => {
    it('starts a new selection with the next tapped tooth once an option was applied', () => {
      mount(<Harness />);
      click(tooth('16'));
      choose('Caries');
      click(tooth('26'));
      expect(pressed()).toEqual(['26']); // 16 is no longer selected, no Clear needed
      choose('Crown');
      expect(latest!.teeth['16'].status).toEqual(['caries']);
      expect(latest!.teeth['26'].status).toEqual(['crown']);
    });

    it('keeps adding teeth while nothing was chosen yet', () => {
      mount(<Harness />);
      click(tooth('16'));
      click(tooth('26'));
      click(tooth('36'));
      expect(pressed()).toEqual(['16', '26', '36']);
      choose('Caries');
      click(tooth('46')); // chosen: this one starts afresh
      expect(pressed()).toEqual(['46']);
    });

    it('also resets after an option was removed, or a note was edited, or the teeth were cleared', () => {
      mount(<Harness initial={{ teeth: { 16: { status: ['caries'] }, 18: { status: ['other'] } } }} />);
      click(tooth('16'));
      choose('Caries'); // removes it
      click(tooth('26'));
      expect(pressed()).toEqual(['26']);
      click(quick('Clear'));
      click(tooth('18'));
      typeInto($('input', panel()) as HTMLInputElement, 'wait');
      click(tooth('28'));
      expect(pressed()).toEqual(['28']);
      click(quick('Clear'));
      click(tooth('18'));
      click(button('Clear this tooth', panel()));
      click(tooth('17'));
      expect(pressed()).toEqual(['17']);
    });

    it('closes the panel when the one tooth that is selected is tapped again after applying', () => {
      mount(<Harness />);
      click(tooth('16'));
      choose('Caries');
      click(tooth('16'));
      expect(pressed()).toEqual([]);
      expect(heading()).toBe('Tap teeth to record a finding.');
    });
  });

  it('Shift + click selects a range along the row from the last tapped tooth', () => {
    mount(<Harness />);
    click(tooth('13'));
    mouse(tooth('16'), { shiftKey: true });
    expect(pressed()).toEqual(['16', '15', '14', '13']);
    mouse(tooth('11'), { shiftKey: true }); // the anchor stays the tooth that was tapped
    expect(pressed()).toEqual(['13', '12', '11', '16', '15', '14'].sort((a, b) => teeth().findIndex((x) => x.dataset.fdi === a) - teeth().findIndex((x) => x.dataset.fdi === b)));
    // a different row: just that tooth is added
    mouse(tooth('46'), { shiftKey: true });
    expect(pressed()).toContain('46');
    expect(pressed()).not.toContain('44');
  });

  it('Shift + arrow extends the selection one tooth at a time from the last tapped tooth', () => {
    mount(<Harness />);
    click(tooth('17'));
    act(() => void tooth('17').focus());
    act(() => void tooth('17').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true, cancelable: true })));
    expect(pressed()).toEqual(['17', '16']);
    act(() => void tooth('16').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true, cancelable: true })));
    expect(pressed()).toEqual(['17', '16', '15']);
    expect(document.activeElement).toBe(tooth('15'));
  });

  describe('quick select', () => {
    it('is a labelled group of Whole mouth, Upper, Lower and Clear in the header', () => {
      mount(<Harness />);
      const group = $('[data-quick-select]')!;
      expect(group.getAttribute('role')).toBe('group');
      expect(group.getAttribute('aria-label')).toBe('Select teeth');
      expect($$('button', group).map((b) => b.textContent)).toEqual(['Whole mouth', 'Upper', 'Lower', 'Clear']);
      expect(quick('Clear').disabled).toBe(true);
      expect($$('button[aria-pressed]', group).every((b) => b.getAttribute('aria-pressed') === 'false')).toBe(true);
    });

    it('Whole mouth, Upper and Lower REPLACE the selection and show as pressed when they match exactly', () => {
      mount(<Harness />);
      click(quick('Whole mouth'));
      expect(pressed()).toHaveLength(32);
      expect(heading()).toBe('Whole mouth');
      expect(quick('Whole mouth').getAttribute('aria-pressed')).toBe('true');
      expect(quick('Clear').disabled).toBe(false);
      click(quick('Upper'));
      expect(pressed()).toEqual(teeth().slice(0, 16).map((b) => b.dataset.fdi));
      expect(heading()).toBe('Upper teeth');
      expect(quick('Upper').getAttribute('aria-pressed')).toBe('true');
      expect(quick('Whole mouth').getAttribute('aria-pressed')).toBe('false');
      click(quick('Lower'));
      expect(pressed()).toEqual(teeth().slice(16).map((b) => b.dataset.fdi));
      expect(heading()).toBe('Lower teeth');
      // one more tooth than the lower arch: nothing is pressed
      click(tooth('16'));
      expect(quick('Lower').getAttribute('aria-pressed')).toBe('false');
    });

    it('tapping the pressed one clears, and Clear empties the selection', () => {
      mount(<Harness />);
      click(quick('Upper'));
      click(quick('Upper'));
      expect(pressed()).toEqual([]);
      click(quick('Whole mouth'));
      click(quick('Clear'));
      expect(pressed()).toEqual([]);
      expect(quick('Clear').disabled).toBe(true);
      expect(heading()).toBe('Tap teeth to record a finding.');
    });

    it('applies a finding to the whole upper arch', () => {
      mount(<Harness />);
      click(quick('Upper'));
      choose('Missing');
      expect(Object.keys(latest!.teeth)).toHaveLength(16);
      expect(latest!.teeth['18'].status).toEqual(['missing']);
      expect(latest!.teeth['48']).toBeUndefined();
    });

    it('follows the dentition: 20 primary teeth, and in a mixed mouth both rows of an arch', () => {
      mount(<Harness initial={{ dentition: 'primary' }} />);
      click(quick('Whole mouth'));
      expect(pressed()).toHaveLength(20);
      click(quick('Upper'));
      expect(pressed()).toEqual(['55', '54', '53', '52', '51', '61', '62', '63', '64', '65']);
      unmount();
      mount(<Harness initial={{ dentition: 'mixed' }} />);
      click(quick('Whole mouth'));
      expect(pressed()).toHaveLength(52);
      click(quick('Upper'));
      expect(pressed()).toHaveLength(26); // 16 permanent + 10 primary
      expect(pressed()).toContain('55');
      expect(pressed()).not.toContain('85');
      expect(quick('Upper').getAttribute('aria-pressed')).toBe('true');
    });

    it('drops selected teeth that a dentition switch hides', () => {
      mount(<Harness initial={{ dentition: 'mixed' }} />);
      click(tooth('55'));
      click(tooth('16'));
      expect(heading()).toBe('2 teeth: 16, 55');
      click(button('Permanent'));
      expect(heading()).toBe('Tooth 16 · upper right first molar');
    });

    it('names a long selection by its first eight teeth and how many more', () => {
      mount(<Harness />);
      click(tooth('18'));
      mouse(tooth('24'), { shiftKey: true });
      expect(heading()).toBe('12 teeth: 18, 17, 16, 15, 14, 13, 12, 11 … +4');
    });
  });

  it('numbers the heading in the chosen system', () => {
    mount(<Harness initial={{ system: 'Universal' }} />);
    click(tooth('16'));
    click(tooth('26'));
    expect(heading()).toBe('2 teeth: 3, 14');
  });

  it('moves between teeth with the arrow keys and Home / End', () => {
    mount(<Harness />);
    const focusOn = () => (document.activeElement as HTMLElement).dataset.fdi;
    act(() => void tooth('18').focus());
    key(tooth('18'), 'ArrowRight');
    expect(focusOn()).toBe('17');
    key(tooth('17'), 'ArrowRight');
    expect(focusOn()).toBe('16');
    key(tooth('16'), 'ArrowDown'); // to the lower arch, same column
    expect(focusOn()).toBe('46');
    key(tooth('46'), 'ArrowUp');
    expect(focusOn()).toBe('16');
    key(tooth('16'), 'ArrowUp'); // nothing above the upper arch
    expect(focusOn()).toBe('16');
    key(tooth('16'), 'End');
    expect(focusOn()).toBe('28');
    key(tooth('28'), 'Home');
    expect(focusOn()).toBe('18');
    key(tooth('18'), 'ArrowLeft'); // stays at the end of the arch
    expect(focusOn()).toBe('18');
    // the focused tooth is the only tab stop
    expect(teeth().filter((b) => b.tabIndex === 0).map((b) => b.dataset.fdi)).toEqual(['18']);
    // moving without Shift selects nothing
    expect(pressed()).toEqual([]);
  });

  it('switches numbering without touching the data, and remembers the choice', async () => {
    mount(<Harness initial={{ teeth: { 16: { status: ['caries', 'crown'] } } }} />);
    const before = JSON.stringify(latest!.teeth);
    click(button('Universal'));
    expect(latest!.system).toBe('Universal');
    expect(JSON.stringify(latest!.teeth)).toBe(before);
    expect(tooth('16').getAttribute('aria-label')).toBe('Tooth 3 (FDI 16): caries, crown');
    expect(tooth('16').textContent).toBe('3');
    click(button('Palmer'));
    expect(tooth('16').getAttribute('aria-label')).toBe('Tooth UR6 (FDI 16): caries, crown');
    expect(tooth('16').textContent).toBe('6');
    expect(JSON.stringify(latest!.teeth)).toBe(before);
    click(button('FDI'));
    expect(tooth('16').textContent).toBe('16');
    click(button('Universal'));
    await flush();
    expect(await kvGet('pref.toothNumbering', '')).toBe('Universal');
  });

  it('starts a new chart in the dentist’s saved numbering', async () => {
    await kvSet('pref.toothNumbering', 'Palmer');
    mount(<Harness />);
    await flush();
    expect(tooth('18').getAttribute('aria-label')).toBe('Tooth UR8 (FDI 18)');
    // and a chart that already has a system keeps its own
    unmount();
    mount(<Harness initial={{ system: 'FDI', teeth: { 16: { status: ['caries'] } } }} />);
    await flush();
    expect(tooth('18').getAttribute('aria-label')).toBe('Tooth 18');
  });

  it('switches dentition: primary teeth appear, and a switch that would hide findings is refused', () => {
    mount(<Harness initial={{ teeth: { 16: { status: ['caries'] } } }} />);
    click(button('Mixed'));
    expect(latest!.dentition).toBe('mixed');
    expect(teeth()).toHaveLength(52);
    expect(tooth('55')).toBeTruthy();
    // a primary tooth with a finding: going back to permanent only is refused
    click(tooth('55'));
    choose('Caries');
    click(button('Permanent'));
    expect(latest!.dentition).toBe('mixed');
    expect(teeth()).toHaveLength(52);
    // and permanent teeth with findings cannot be hidden by "primary" either
    click(button('Primary'));
    expect(latest!.dentition).toBe('mixed');
  });

  it('shows 20 primary teeth for a primary-only chart', () => {
    mount(<Harness initial={{ dentition: 'primary' }} />);
    expect(teeth().map((b) => b.dataset.fdi)).toEqual(['55', '54', '53', '52', '51', '61', '62', '63', '64', '65', '85', '84', '83', '82', '81', '71', '72', '73', '74', '75']);
  });

  it('keeps the chart orientation and speaks Arabic, with no raw keys and none of the removed sentences', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    mount(<Harness initial={{ teeth: { 16: { status: ['caries', 'crown'] } } }} />);
    expect(tooth('16').getAttribute('aria-label')).toBe('السن 16: تسوس، تاج');
    // viewer order is the same as in English: patient's right on the left
    expect(teeth()[0].dataset.fdi).toBe('18');
    expect($('[data-tooth-chart] [dir="ltr"]')!.getAttribute('dir')).toBe('ltr');
    expect(button('بالمر (Palmer)')).toBeTruthy();
    expect(document.body.textContent).toContain('تسوس');
    expect(heading()).toBe('اضغط على الأسنان لتسجيل ما وجدته.');
    expect($('[data-quick-select]')!.getAttribute('aria-label')).toBe('تحديد الأسنان');
    expect($$('button', $('[data-quick-select]')!).map((b) => b.textContent)).toEqual(['الفم كله', 'العلوية', 'السفلية', 'مسح']);
    expect($('.sr-only', $('[data-tooth-chart]')!)!.textContent).toBe('يمين المريض على يسارك.');
    click(tooth('16'));
    expect(heading()).toBe('السن 16 · الرحى الأولى — أعلى اليمين');
    click(tooth('26'));
    expect(heading()).toBe('سنّان: 16, 26');
    click(quick('الفم كله'));
    expect(heading()).toBe('الفم كله');
    click(quick('الفم كله'));
    click(tooth('18'));
    click(tooth('17'));
    click(tooth('13'));
    expect(heading()).toBe('3 أسنان: 18, 17, 13');
    const text = document.body.textContent!;
    expect(text).not.toMatch(/\{\{|widgets\.teeth|toothPlan|undefined/);
    expect(text).not.toContain('مرّر جانبيًا');
    document.documentElement.dir = 'ltr';
  });

  it('summarises the findings and lists the legend', () => {
    mount(<Harness initial={{ teeth: { 18: { status: ['missing'] }, 28: { status: ['missing'] }, 16: { status: ['caries'] }, 36: { status: ['caries'] } } }} />);
    const text = document.body.textContent!;
    expect(text).toContain('Missing:');
    expect(text).toMatch(/Missing:\s*18, 28/);
    expect(text).toMatch(/Caries:\s*16, 36/);
    expect($$('li').length).toBeGreaterThanOrEqual(13);
  });

  it('puts no summary list under an empty chart: the one-line hint is the only text', () => {
    mount(<Harness />);
    expect($('[data-status]')).toBeNull();
    expect(button('Clear chart')).toBeNull();
    expect(document.body.textContent).not.toContain('Recorded');
  });

  it('on a phone the panel is simply under the chart: no bottom sheet', () => {
    media((q) => q.includes('max-width: 639px'));
    mount(<Harness />);
    click(tooth('36'));
    expect($('[role="dialog"]')).toBeNull();
    expect(heading()).toBe('Tooth 36 · lower left first molar');
    choose('Implant');
    expect(latest!.teeth['36'].status).toEqual(['implant']);
    // the panel follows the chart in the page
    expect(($('[data-tooth-chart]')!.compareDocumentPosition(panel()) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true);
  });

  it('scrolls the panel into view gently when teeth are tapped, and without animation for reduced motion', () => {
    const spy = vi.fn();
    Element.prototype.scrollIntoView = spy;
    mount(<Harness />);
    expect(spy).not.toHaveBeenCalled();
    click(tooth('16'));
    expect(spy).toHaveBeenLastCalledWith({ block: 'nearest', behavior: 'smooth' });
    media((q) => q.includes('prefers-reduced-motion'));
    click(tooth('26'));
    expect(spy).toHaveBeenLastCalledWith({ block: 'nearest', behavior: 'auto' });
    Element.prototype.scrollIntoView = () => undefined;
  });

  it('the grid fits its box from lg and keeps 44 px teeth and a sideways scroll below it', () => {
    mount(<Harness />);
    const frame = $('[data-tooth-chart]')!;
    expect(frame.className).toContain('overflow-x-auto');
    expect(frame.firstElementChild!.className).toContain('min-w-[736px]');
    expect(frame.firstElementChild!.className).toContain('lg:min-w-0');
    for (const b of teeth()) {
      expect(b.className).toContain('max-lg:min-w-11');
      expect(b.className).toContain('lg:min-w-0');
      expect(b.className).toContain('min-h-[88px]');
      expect(b.className).not.toMatch(/(^| )min-w-11/);
    }
  });

  describe('keyboard and focus', () => {
    it('puts the panel right after the grid in the tab order, and keeps the focus on an option after choosing it', () => {
      mount(<Harness />);
      click(tooth('16'));
      const chip = button('Other (note)', panel())!;
      act(() => void chip.focus());
      click(chip);
      expect(document.activeElement).toBe(chip);
      const order = $$('button, input', document.body).filter((b) => (b as HTMLElement).tabIndex >= 0);
      const lastTooth = order.filter((b) => (b as HTMLElement).dataset.fdi).length;
      expect(lastTooth).toBe(1); // one tab stop in the grid
      expect(order.indexOf(chip)).toBeGreaterThan(order.findIndex((b) => (b as HTMLElement).dataset.fdi));
    });

    it('Escape on the top level clears the selection and returns the focus to the last tapped tooth', () => {
      mount(<Harness />);
      click(tooth('16'));
      click(tooth('26'));
      act(() => void button('Caries', panel())!.focus());
      escape();
      expect(pressed()).toEqual([]);
      expect(heading()).toBe('Tap teeth to record a finding.');
      expect(document.activeElement).toBe(tooth('26'));
    });

    it('Escape does nothing with nothing selected', () => {
      mount(<Harness />);
      const ev = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      act(() => void document.dispatchEvent(ev));
      expect(ev.defaultPrevented).toBe(false);
    });

    it('Escape inside a deeper level only goes back one level; the next Escape clears', () => {
      mount(<Harness />);
      click(tooth('16'));
      click(button('Caries', panel()));
      expect($('nav', panel())).toBeTruthy();
      escape();
      expect($('nav', panel())).toBeNull();
      expect(pressed()).toEqual(['16']);
      escape();
      expect(pressed()).toEqual([]);
    });

    it('Escape is ignored while the focus is in something else on top (another dialog)', () => {
      mount(<Harness />);
      click(tooth('16'));
      const other = document.createElement('button');
      document.body.appendChild(other);
      other.focus();
      escape();
      expect(pressed()).toEqual(['16']);
      other.remove();
    });
  });
});

describe('tooth chart: the story of a tooth', () => {
  /** An open case whose charts and journey say something about tooth 16. */
  const openCase = (over: (c: ReturnType<typeof blankCase>) => void = () => undefined) => {
    const c = blankCase(getSpecialty('ortho'));
    c.steps = { '0': [{ text: 'Extractions', hl: false }, { text: 'Bond upper', hl: false }], '1': [{ text: 'Space closure', hl: false }] };
    c.widgets.teeth = { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { 16: { status: ['caries.deep'] }, 26: { status: ['missing'] } } };
    c.widgets.teethPlan = { formatVersion: 1, teeth: { 16: { plan: ['rct', 'crown.zirconia'] } } };
    c.journey = { v: 1, marks: { 'p:0|extractions': { s: 'done', at: 5 } }, teeth: { 'p:0|extractions': ['16'], 'p:0|bond upper': ['16'], 'p:1|space closure': ['16'] } };
    over(c);
    useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved' });
    return c;
  };
  const story = () => $('[data-tooth-story]', panel());

  it('shows found, planned, the steps with ticks, and where the tooth stands', () => {
    openCase();
    mount(<Harness initial={useEditor.getState().c!.widgets.teeth} />);
    click(tooth('16'));
    const s = story()!;
    expect(s.textContent).toContain('Found: Caries · deep');
    expect(s.textContent).toContain('Planned: Root canal, Crown · zirconia');
    expect(s.textContent).toContain('Steps: 1 of 3 done');
    const steps = $$('[data-story-step]', s);
    expect(steps.map((li) => li.textContent!.replace(/^(Done|Not done): /, ''))).toEqual(['Extractions', 'Bond upper', 'Space closure']);
    expect($$('svg', steps[0]).length).toBe(1);
    expect(steps[0].textContent).toContain('Done');
    expect(steps[1].textContent).toContain('Not done');
    expect($('[data-story-state] > span', s)!.textContent).toBe('In progress');
    expect($('[data-story-state]', s)!.getAttribute('data-story-state')).toBe('now');
    // the story comes before the choices
    expect(s.compareDocumentPosition($('[data-option="caries"]', panel())!) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  });

  it('says Finished when every step of the tooth is done, and Planned when only the plan is there', () => {
    openCase((c) => {
      c.journey = { v: 1, marks: { 'p:0|extractions': { s: 'done', at: 5 } }, teeth: { 'p:0|extractions': ['16'] } };
    });
    mount(<Harness initial={useEditor.getState().c!.widgets.teeth} />);
    click(tooth('16'));
    expect($('[data-story-state] > span')!.textContent).toBe('Finished');
    expect(story()!.textContent).toContain('Steps: 1 of 1 done');
    unmount();
    openCase((c) => {
      c.journey = undefined;
    });
    mount(<Harness initial={useEditor.getState().c!.widgets.teeth} />);
    click(tooth('16'));
    expect($('[data-story-state] > span')!.textContent).toBe('Planned');
    expect(story()!.textContent).not.toContain('Steps');
  });

  it('shows only the lines the tooth has: a tooth with just a finding has no state chip', () => {
    openCase();
    mount(<Harness initial={useEditor.getState().c!.widgets.teeth} />);
    click(tooth('26'));
    expect(story()!.textContent).toContain('Found: Missing');
    expect(story()!.textContent).not.toContain('Planned');
    expect(story()!.textContent).not.toContain('Steps');
    expect($('[data-story-state]')).toBeNull();
  });

  it('has no story block for a tooth with no finding, no plan and no step, for several teeth, or without an open case', () => {
    openCase();
    mount(<Harness initial={useEditor.getState().c!.widgets.teeth} />);
    click(tooth('36'));
    expect(story()).toBeNull();
    click(tooth('16'));
    expect(story()).toBeNull(); // two teeth
    unmount();
    useEditor.setState({ c: null });
    mount(<Harness initial={{ teeth: { 16: { status: ['caries'] } } }} />);
    click(tooth('16'));
    expect(story()).toBeNull();
    expect(button('Caries', panel())).toBeTruthy(); // the choices are there all the same
  });

  it('renders what the host passes for the state slot, after the state chip, for the selected tooth', () => {
    openCase();
    mount(<Harness initial={useEditor.getState().c!.widgets.teeth} stateExtra={(fdi) => <button data-extra>Mark {fdi} finished</button>} />);
    click(tooth('16'));
    const chip = $('[data-story-state] > span')!;
    const extra = $('[data-extra]')!;
    expect(extra.textContent).toBe('Mark 16 finished');
    expect(chip.compareDocumentPosition(extra) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    click(tooth('26')); // a tooth with no state: no slot
    expect($('[data-extra]')).toBeNull();
  });

  it('writes the story in Arabic', async () => {
    await i18n.changeLanguage('ar');
    openCase();
    mount(<Harness initial={useEditor.getState().c!.widgets.teeth} />);
    click(tooth('16'));
    const s = story()!.textContent!;
    expect(s).toContain('الموجود: تسوس · عميق');
    expect(s).toContain('المخطط:');
    expect(s).toContain('الخطوات: 1 من 3');
    expect($('[data-story-state] > span')!.textContent).toBe('قيد التنفيذ');
    expect(s).not.toMatch(/\{\{|widgets\.teeth/);
  });
});

describe('tooth chart: branches of an option', () => {
  const opt = (id: string, within: ParentNode) => $<HTMLButtonElement>(`[data-option="${id}"]`, within)!;

  it('opens the kinds of an option in the panel and names the chosen kind on the tooth, the root chip and the summary', () => {
    mount(<Harness />);
    click(tooth('16'));
    const pop = panel();
    click(opt('caries', pop));
    expect($('nav', pop)!.textContent).toBe('Caries');
    expect(button('Just Caries', pop)).toBeTruthy();
    const deepChip = opt('caries.deep', pop);
    click(deepChip);
    expect(latest!.teeth['16'].status).toEqual(['caries.deep']);
    expect($('nav', pop)).toBeTruthy(); // the picker stays on the level
    expect(opt('caries.deep', pop).getAttribute('aria-pressed')).toBe('true');
    expect(opt('caries.deep', pop)).toBe(deepChip); // the very same chip: it was not rebuilt, so it keeps the keyboard focus
    click(button('Back to the list', pop));
    expect(opt('caries', pop).textContent).toContain('deep');
    expect(opt('caries', pop).getAttribute('aria-pressed')).toBe('true');
    expect(tooth('16').getAttribute('aria-label')).toBe('Tooth 16: caries · deep');
    expect($('[data-status="caries.deep"]')!.textContent).toMatch(/Caries · deep:\s*16/);
    // the legend names the kind in use
    expect($$('li').some((li) => li.textContent === 'Caries · deep')).toBe(true);
  });

  it('keeps the picker on its level so several kinds can be ticked, shows them all on the root chip, and an option never sits with its own ancestor', () => {
    mount(<Harness />);
    click(tooth('16'));
    const pop = panel();
    click(opt('caries', pop));
    click(opt('caries.surface', pop));
    click(opt('caries.surface.mesial', pop));
    click(opt('caries.surface.distal', pop));
    expect(latest!.teeth['16'].status).toEqual(['caries.surface.mesial', 'caries.surface.distal']);
    expect($$('nav li', pop).map((li) => li.textContent)).toEqual(['Caries', 'By surface']); // still on the same level
    expect(opt('caries.surface.mesial', pop).getAttribute('aria-pressed')).toBe('true');
    expect(opt('caries.surface.distal', pop).getAttribute('aria-pressed')).toBe('true');
    click(button('Back to the list', pop));
    expect(opt('caries.surface', pop).textContent).toContain('mesial, distal');
    click(button('Back to the list', pop));
    expect(opt('caries', pop).textContent).toContain('by surface · mesial, by surface · distal');
    expect(tooth('16').getAttribute('aria-label')).toBe('Tooth 16: caries · by surface · mesial, caries · by surface · distal');
    // the summary and the legend name both
    expect($$('[data-status]').map((li) => li.dataset.status)).toEqual(['caries.surface.mesial', 'caries.surface.distal']);
    // "Just caries" takes both kinds off; a kind takes the bare root off
    click(opt('caries', pop));
    click(button('Just Caries', pop));
    expect(latest!.teeth['16'].status).toEqual(['caries']);
    click(opt('caries.deep', pop));
    expect(latest!.teeth['16'].status).toEqual(['caries.deep']);
  });

  it('goes two levels down, and a kind replaces the bare root on that tooth (never both)', () => {
    mount(<Harness initial={{ teeth: { 16: { status: ['caries', 'crown'] } } }} />);
    click(tooth('16'));
    const pop = panel();
    click(opt('caries', pop));
    click(opt('caries.surface', pop));
    expect($$('nav li', pop).map((li) => li.textContent)).toEqual(['Caries', 'By surface']);
    click(opt('caries.surface.mesial', pop));
    expect(latest!.teeth['16'].status).toEqual(['caries.surface.mesial', 'crown']);
  });

  it('the kinds open in the panel on a phone too, with a Back button to the list', () => {
    media((q) => q.includes('max-width: 639px'));
    mount(<Harness />);
    click(tooth('36'));
    const sheet = panel();
    click(opt('extraction', sheet));
    expect(button('Back to the list', sheet)).toBeTruthy();
    expect($('[data-option="extraction.surgical"]', sheet)).toBeTruthy();
    expect($('[data-option="missing"]', sheet)).toBeNull();
    click(button('Back to the list', sheet));
    expect($('[data-option="missing"]', sheet)).toBeTruthy();
    expect(latest).toBeUndefined(); // nothing was chosen on the way
    click(opt('extraction', sheet));
    click(opt('extraction.surgical', sheet));
    click(opt('extraction.surgical.cyst', sheet));
    expect(latest!.teeth['36'].status).toEqual(['extraction.surgical.cyst']);
  });

  it('applies a kind to several teeth at once, shows it as pressed when all hold it, and "Just <root>" replaces it', () => {
    mount(<Harness />);
    for (const f of ['16', '26', '36']) click(tooth(f));
    const region = panel();
    click(opt('extraction', region));
    click(opt('extraction.surgical', region));
    click(opt('extraction.surgical.cyst', region));
    click(button('Back to the list', region));
    click(button('Back to the list', region));
    expect(Object.values(latest!.teeth).map((t) => t.status.join())).toEqual(['extraction.surgical.cyst', 'extraction.surgical.cyst', 'extraction.surgical.cyst']);
    expect(opt('extraction', region).getAttribute('aria-pressed')).toBe('true');
    expect(opt('extraction', region).textContent).toContain('surgical · with cyst');
    // the selection was reset by choosing: select 26 and 16 again, then replace the kind
    click(tooth('26'));
    click(tooth('16'));
    expect(heading()).toBe('2 teeth: 16, 26');
    click(opt('extraction', region));
    click(button('Just Extraction planned', region));
    expect(latest!.teeth['26'].status).toEqual(['extraction']);
    expect(latest!.teeth['16'].status).toEqual(['extraction']);
    expect(latest!.teeth['36'].status).toEqual(['extraction.surgical.cyst']); // not selected: untouched
  });

  it('puts the specialty’s own findings first and keeps all of them in the list', () => {
    mount(<Harness specialty="ortho" />);
    click(tooth('16'));
    const ids = $$('[data-option]', panel()).map((b) => b.dataset.option);
    expect(ids.slice(0, 3)).toEqual(['missing', 'impacted', 'extraction']);
    expect(ids).toHaveLength(13);
    expect(ids.at(-1)).toBe('other');
  });

  it('reads an option it does not know from the chart’s own snapshot, and lets it be removed', () => {
    mount(<Harness initial={{ teeth: { 16: { status: ['u_abcd1234'] } }, labels: { u_abcd1234: { en: 'Erosion', ar: 'تآكل', mark: { badge: 'ER', color: 'violet' } } } }} />);
    expect(tooth('16').getAttribute('aria-label')).toBe('Tooth 16: erosion');
    expect($('[data-tooth-chart] svg text')!.textContent).toBe('ER'); // the badge the dentist chose, drawn from the snapshot
    click(tooth('16'));
    const orphan = opt('u_abcd1234', panel());
    expect(orphan.getAttribute('aria-pressed')).toBe('true');
    click(orphan);
    expect(Object.keys(latest!.teeth)).toEqual([]);
    expect(latest!.labels).toBeUndefined();
  });

  it('speaks the path in Arabic', async () => {
    await i18n.changeLanguage('ar');
    mount(<Harness initial={{ teeth: { 16: { status: ['caries.deep'] } } }} />);
    expect(tooth('16').getAttribute('aria-label')).toBe('السن 16: تسوس · عميق');
    expect(document.body.textContent).toContain('تسوس · عميق');
  });
});
