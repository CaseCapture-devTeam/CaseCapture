import { act, useState } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { deleteUserDb, kvDelete, kvGet, kvSet, openUserDb } from '@/storage/db';
import { ConfirmHost } from '@/ui/overlays';
import { ToothChart } from './ToothChart';
import { parseToothChart, type ToothChartData } from './teeth/model';
import { resetUsageCache } from './teeth/usage';
import { $, $$, browseTo, button, chooseBySearch, click, flush, key, mount, searchBox, setupDom, typeInto, unmount } from './ui.testkit';

let latest: ToothChartData | undefined;

function Harness({ initial, specialty = 'endo' }: { initial?: unknown; specialty?: string }) {
  const [v, setV] = useState<unknown>(initial);
  latest = v ? parseToothChart(v) : undefined;
  return <ToothChart value={v} onChange={setV} specialty={specialty} />;
}

/** The chart reads and writes the open case, like the Clinical records step: the story box above the choices follows what is applied. */
function CaseHarness() {
  const v = useEditor((st) => st.c?.widgets?.teeth);
  return <ToothChart value={v} onChange={(next) => useEditor.getState().update((d) => void (d.widgets = { ...d.widgets, teeth: next }))} specialty="endo" />;
}

const tooth = (fdi: string) => $<SVGGElement>(`[data-fdi="${fdi}"]`)!;
const teeth = () => $$<SVGGElement>('[data-fdi]');
/** The pop-up (a popover on wide screens) and what is inside it. */
const popup = () => $('[data-tooth-popup]');
const panel = () => $('[data-chart-panel]')!;
const optOf = (id: string, within: ParentNode) => $<HTMLButtonElement>(`[data-option="${id}"]`, within);
const heading = () => ($('[data-tooth-popup] h2') ?? $('[role="dialog"] h2'))?.textContent ?? null;
const pressed = () => teeth().filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.dataset.fdi);
const quick = (name: string) => button(name, $('[data-quick-select]')!)!;
/** Choose an option by name from the first screen of the picker: type it into the search field and tap the best match (a root sets the root itself). */
const choose = (name: string, within: ParentNode = panel()) => chooseBySearch(within, name);
/** The note field of the "Other" finding. */
const note = () => $<HTMLInputElement>('[data-tooth-note]', panel());
/** Let the counting of what was applied finish (it runs off the main path). */
const settleUsage = async () => {
  for (let i = 0; i < 8; i++) await flush(10);
};
const mouse = (el: Element, init: MouseEventInit = {}) => act(() => void el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...init })));
/** Ctrl + click: adds a tooth to the selection or takes it out. */
const ctrl = (fdi: string) => mouse(tooth(fdi), { ctrlKey: true });
const escape = () => act(() => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
const noMatch = (q: string) => ({ matches: false, media: q, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false });
const media = (match: (q: string) => boolean) => {
  window.matchMedia = ((q: string) => ({ ...noMatch(q), matches: match(q) })) as typeof window.matchMedia;
};
/** A mouse screen: wide enough for the popover (640 px) and the two-column layout (1024 px). */
const wide = (q: string) => q.includes('min-width');

beforeAll(async () => {
  setupDom();
  await openUserDb('tooth-chart-test');
});
afterAll(() => deleteUserDb('tooth-chart-test'));
beforeEach(async () => {
  latest = undefined;
  media(wide);
  await kvSet('pref.toothNumbering', 'FDI');
  await kvDelete('teeth.usage.findings');
  await kvDelete('teeth.usage.plan');
  resetUsageCache();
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
    expect(all.every((b) => b.getAttribute('role') === 'button')).toBe(true);
    // one tab stop for the whole chart (roving tabindex)
    expect(all.filter((b) => b.getAttribute('tabindex') === '0')).toHaveLength(1);
    // the chart keeps its physical left-to-right layout in every language
    expect($('[data-tooth-chart] [dir="ltr"]')).toBeTruthy();
    expect(tooth('16').getAttribute('aria-label')).toBe('Tooth 16');
    // every tooth reports whether it is selected
    expect(all.every((b) => b.getAttribute('aria-pressed') === 'false')).toBe(true);
  });

  it('shows nothing around the chart until a tooth is tapped: no pop-up, no panel, no "select several" mode', () => {
    mount(<Harness />);
    expect(popup()).toBeNull();
    expect(panel()).toBeNull();
    expect($('[role="dialog"]')).toBeNull();
    expect(button('Select several teeth')).toBeNull();
    const text = document.body.textContent!;
    expect(text).not.toContain('Seen from the front');
    expect(text).not.toContain('swipe sideways');
    expect(text).not.toContain('Tap teeth to record a finding');
    // a screen reader still hears which side is which
    expect($('.sr-only', $('[data-tooth-chart]')!)!.textContent).toBe('The patient’s right is on your left.');
  });

  it('opens the pop-up at once for one tapped tooth, sets findings in it, and names them on the tooth', () => {
    mount(<Harness />);
    click(tooth('16'));
    expect(heading()).toBe('Tooth 16 · upper right first molar');
    expect(popup()!.getAttribute('aria-labelledby')).toBe($('h2', popup()!)!.id);
    expect(panel().getAttribute('role')).toBe('region');
    expect(pressed()).toEqual(['16']);
    choose('Caries');
    choose('Crown');
    expect(popup()).not.toBeNull(); // choosing keeps the pop-up open
    expect(latest?.teeth['16'].status).toEqual(['caries', 'crown']);
    expect(tooth('16').getAttribute('aria-label')).toBe('Tooth 16: caries, crown');
    expect(button('Remove Caries', panel())).toBeTruthy();
    // toggling removes
    choose('Caries');
    expect(latest?.teeth['16'].status).toEqual(['crown']);
    expect(tooth('16').getAttribute('aria-label')).toBe('Tooth 16: crown');
  });

  it('opens on a first screen that thinks: “Common in Endodontics” (the specialty’s first findings), a search field and Browse; a note for “other”', () => {
    mount(<Harness />);
    click(tooth('26'));
    const names = () => $$('[data-option]', panel()).map((b) => b.dataset.option);
    expect(names()).toEqual(['pulp', 'caries', 'restoration', 'rct']);
    expect($('[data-block="common"] h3', panel())!.textContent).toBe('Common in Endodontics');
    expect(optOf('pulp', panel())!.textContent).toContain('Pulp / periapical disease');
    expect(optOf('implant', panel())).toBeNull();
    expect(button('More findings', panel())).toBeNull(); // no long flat list any more
    expect(searchBox(panel())!.getAttribute('placeholder')).toBe('Search a finding…');
    expect(button('Browse all by specialty', panel())).toBeTruthy();
    expect(note()).toBeNull();
    chooseBySearch(panel(), 'Other (note)');
    expect(note()).toBeTruthy();
    typeInto(note(), 'cracked cusp');
    expect(latest!.teeth['26']).toEqual({ status: ['other'], note: 'cracked cusp' });
  });

  it('every one of the 24 findings can be reached by browsing the specialty tiles (the two bridge roots through the Bridge item)', () => {
    mount(<Harness />);
    click(tooth('26'));
    click(button('Browse all by specialty', panel()));
    const seen: string[] = [];
    for (const tile of $$('[data-group-tile]', panel()).map((t) => t.dataset.groupTile!)) {
      click($(`[data-group-tile="${tile}"]`, panel()));
      for (const b of $$('[data-option]', panel())) seen.push(...(b.dataset.option === '@bridge' ? ['abutment', 'pontic'] : [b.dataset.option!]));
      click(button('Back to specialties', panel()));
    }
    expect(seen).toHaveLength(24);
    expect(new Set(seen).size).toBe(24);
    expect(seen).toEqual(expect.arrayContaining(['caries', 'abutment', 'pontic', 'implant', 'other']));
  });

  it('clears one tooth', () => {
    mount(<Harness initial={{ teeth: { 16: { status: ['caries'] }, 26: { status: ['crown'] } } }} />);
    click(tooth('16'));
    click(button('Clear this tooth', panel()));
    expect(Object.keys(latest!.teeth)).toEqual(['26']);
    expect(button('Clear this tooth', panel())!.disabled).toBe(true); // nothing left on it
  });

  it('a plain tap selects only that tooth; Ctrl / Cmd + click adds a tooth or takes it out', () => {
    mount(<Harness />);
    click(tooth('16'));
    click(tooth('26'));
    expect(pressed()).toEqual(['26']);
    expect(heading()).toBe('Tooth 26 · upper left first molar');
    ctrl('16');
    ctrl('36');
    expect(pressed()).toEqual(['16', '26', '36']);
    expect(heading()).toBe('3 teeth: 16, 26, 36');
    expect(popup()).not.toBeNull();
    // Cmd (meta) does the same as Ctrl
    mouse(tooth('46'), { metaKey: true });
    expect(heading()).toBe('4 teeth: 16, 26, 46, 36'); // in the order of the numbers around the mouth
    // a second Ctrl + click takes a tooth out again
    ctrl('26');
    ctrl('46');
    expect(heading()).toBe('2 teeth: 16, 36');
    ctrl('16');
    expect(heading()).toBe('Tooth 36 · lower left first molar');
    ctrl('36');
    expect(pressed()).toEqual([]);
    expect(popup()).toBeNull(); // nothing left to talk about
  });

  it('switches the open pop-up to the tooth tapped next, and keeps it open', () => {
    mount(<Harness />);
    click(tooth('16'));
    const open = popup();
    choose('Caries');
    click(tooth('26'));
    expect(popup()).toBe(open);
    expect(pressed()).toEqual(['26']);
    expect(heading()).toBe('Tooth 26 · upper left first molar');
    choose('Crown');
    expect(latest!.teeth['16'].status).toEqual(['caries']);
    expect(latest!.teeth['26'].status).toEqual(['crown']);
    // the only selected tooth tapped again keeps the pop-up open
    click(tooth('26'));
    expect(popup()).not.toBeNull();
    expect(pressed()).toEqual(['26']);
  });

  it('applies a finding to all selected teeth, and takes it off all of them again', () => {
    mount(<Harness />);
    click(tooth('16'));
    ctrl('26');
    ctrl('36');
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
    expect(button('Remove Caries', panel())).toBeTruthy();
    expect(button('Remove Missing', panel())).toBeNull();
  });

  it('shows an option as held only when ALL the selected teeth hold it, and has no note box until EVERY selected tooth holds Other', () => {
    mount(<Harness initial={{ teeth: { 16: { status: ['caries', 'other'], note: 'x' }, 26: { status: ['caries'] } } }} />);
    click(tooth('16'));
    expect(note()).toBeTruthy();
    ctrl('26');
    expect(button('Remove Caries', panel())).toBeTruthy();
    expect(button('Remove Other (note)', panel())).toBeNull();
    expect($('[data-block="held"] h3', panel())!.textContent).toBe('On these teeth');
    expect(note()).toBeNull();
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
    ctrl('26');
    expect(button('Clear these teeth', panel())).toBeTruthy();
    click(button('Clear these teeth', panel()));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(Object.keys(latest!.teeth)).toEqual(['36']);
    expect(pressed()).toEqual(['16', '26']);
  });

  it('Done closes the pop-up and keeps the teeth selected; a tap on a selected tooth opens it again', () => {
    mount(<Harness />);
    click(tooth('16'));
    choose('Caries');
    click(button('Done', popup()!));
    expect(popup()).toBeNull();
    expect(pressed()).toEqual(['16']);
    expect(latest!.teeth['16'].status).toEqual(['caries']);
    click(tooth('16'));
    expect(heading()).toBe('Tooth 16 · upper right first molar');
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
      expect(popup()).not.toBeNull();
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
      expect(popup()).toBeNull(); // Clear closes the pop-up too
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
      ctrl('16');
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
    ctrl('26');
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
    expect(teeth().filter((b) => b.getAttribute('tabindex') === '0').map((b) => b.dataset.fdi)).toEqual(['18']);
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
    expect($('text', tooth('16'))!.textContent).toBe('3');
    click(button('Palmer'));
    expect(tooth('16').getAttribute('aria-label')).toBe('Tooth UR6 (FDI 16): caries, crown');
    expect($('text', tooth('16'))!.textContent).toBe('6');
    expect(JSON.stringify(latest!.teeth)).toBe(before);
    click(button('FDI'));
    expect($('text', tooth('16'))!.textContent).toBe('16');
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
    expect($('[data-quick-select]')!.getAttribute('aria-label')).toBe('تحديد الأسنان');
    expect($$('button', $('[data-quick-select]')!).map((b) => b.textContent)).toEqual(['الفم كله', 'العلوية', 'السفلية', 'مسح']);
    expect($('.sr-only', $('[data-tooth-chart]')!)!.textContent).toBe('يمين المريض على يسارك.');
    click(tooth('16'));
    expect(heading()).toBe('السن 16 · الرحى الأولى — أعلى اليمين');
    // the pop-up follows the page direction; the map does not mirror
    expect(popup()!.getAttribute('dir')).toBe('rtl');
    expect($('[data-mouth-chart]')!.getAttribute('dir')).toBe('ltr');
    expect(button('السن التالي، 15', popup()!)).toBeTruthy();
    expect(button('السن السابق، 17', popup()!)).toBeTruthy();
    expect(button('إضافة أسنان أخرى', popup()!)).toBeTruthy();
    expect(button('تم', popup()!) ?? button('تمّ', popup()!) ?? button(/^(تم|تمّ|انتهى)$/, popup()!)).toBeTruthy();
    ctrl('26');
    expect(heading()).toBe('سنّان: 16, 26');
    click(quick('الفم كله'));
    expect(heading()).toBe('الفم كله');
    click(quick('الفم كله'));
    click(tooth('18'));
    ctrl('17');
    ctrl('13');
    expect(heading()).toBe('3 أسنان: 18, 17, 13');
    expect($('[data-tooth-popup]')!.textContent).not.toMatch(/{{|widgets.teeth/);
    const text = document.body.textContent!;
    expect(text).not.toMatch(/\{\{|widgets\.teeth|toothPlan|undefined/);
    expect(text).not.toContain('مرّر جانبيًا');
    document.documentElement.dir = 'ltr';
  });

  it('summarises the findings in one bordered list, one row per finding, with no legend', () => {
    mount(<Harness initial={{ teeth: { 18: { status: ['missing'] }, 28: { status: ['missing'] }, 16: { status: ['caries'] }, 36: { status: ['caries'] } } }} />);
    expect(document.body.textContent).not.toContain('Legend');
    expect($$('[data-status]')).toHaveLength(2);
    const missing = $('[data-status="missing"]')!;
    expect($$('[data-summary-teeth] span', missing).map((c) => c.textContent)).toEqual(['18', '28']);
    expect($('[data-summary-count]', missing)!.textContent).toBe('2');
    expect($$('[data-summary-teeth] span', $('[data-status="caries"]')!).map((c) => c.textContent)).toEqual(['16', '36']);
    expect(button('Missing: 2 teeth, 18, 28. Select these teeth')).toBeTruthy();
  });

  it('selects the teeth of a summary row and opens the pop-up for them; Clear chart empties the chart', async () => {
    mount(
      <>
        <Harness initial={{ teeth: { 18: { status: ['missing'] }, 28: { status: ['missing'] }, 16: { status: ['caries'] } } }} />
        <ConfirmHost />
      </>,
    );
    expect($('[data-tooth-popup]')).toBeNull();
    click(button('Missing: 2 teeth, 18, 28. Select these teeth'));
    expect(pressed()).toEqual(['18', '28']);
    expect($('[data-tooth-popup]')).not.toBeNull();
    click(button('Caries: 1 tooth, 16. Select this tooth'));
    expect(pressed()).toEqual(['16']);
    click(button('Clear chart'));
    await flush();
    const confirm = button('Clear chart', $$('[role="dialog"]').find((d) => /Clear the whole/.test(d.textContent ?? ''))!);
    click(confirm!);
    await flush();
    expect(latest!.teeth).toEqual({});
    expect($('[data-chart-summary]')).toBeNull();
  });

  it('puts no summary list under an empty chart: the one-line hint is the only text', () => {
    mount(<Harness />);
    expect($('[data-status]')).toBeNull();
    expect(button('Clear chart')).toBeNull();
    expect(document.body.textContent).not.toContain('Recorded');
  });

  it('on a phone the choices open in a bottom sheet with the same heading and options', () => {
    media(() => false); // narrower than 640 px
    mount(<Harness specialty="implant" />);
    click(tooth('36'));
    const sheet = $('[role="dialog"]')!;
    expect(popup()).toBeNull(); // no popover
    expect(sheet).toBeTruthy();
    expect(heading()).toBe('Tooth 36 · lower left first molar');
    expect($('[data-chart-panel]', sheet)).toBeTruthy();
    choose('Implant');
    expect(latest!.teeth['36'].status).toEqual(['implant']);
    expect($('[role="dialog"]')).toBe(sheet); // still open
  });

  it('never scrolls the page by itself: no scrollIntoView, no scrollTo, wherever the pop-up is', () => {
    const into = vi.fn();
    const to = vi.fn();
    Element.prototype.scrollIntoView = into;
    window.scrollTo = to as unknown as typeof window.scrollTo;
    for (const m of [wide, () => false]) {
      media(m);
      mount(<Harness />);
      click(tooth('16'));
      choose('Caries');
      click(button('Next tooth, 15')!);
      ctrl('26');
      click(quick('Upper'));
      click(button('Done'));
      click(tooth('36'));
      escape();
      unmount();
    }
    expect(into).not.toHaveBeenCalled();
    expect(to).not.toHaveBeenCalled();
    Element.prototype.scrollIntoView = () => undefined;
  });

  it('lays the map at the start and the controls at the end on wide screens, one column below', () => {
    mount(<Harness />);
    const layout = $('[data-tooth-chart]')!.parentElement!;
    expect(layout.className).toContain('lg:grid');
    expect($('[data-tooth-chart]')!.className).toContain('lg:col-start-1');
    expect($('[data-quick-select]')!.parentElement!.className).toContain('lg:col-start-2');
    // below lg the controls come first, then the map
    expect($('[data-quick-select]')!.compareDocumentPosition($('[data-tooth-chart]')!) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    // the map is never a scroller any more
    expect($('[data-tooth-chart]')!.className).not.toContain('overflow-x-auto');
  });

  describe('keyboard and focus', () => {
    it('Enter on a focused tooth opens the pop-up and moves the keyboard to its heading; a tap leaves the focus on the tooth', () => {
      mount(<Harness />);
      act(() => void tooth('16').focus());
      key(tooth('16'), 'Enter');
      expect(popup()).not.toBeNull();
      expect(document.activeElement).toBe($('h2', popup()!));
      // Space works as well, on another tooth
      escape();
      act(() => void tooth('17').focus());
      key(tooth('17'), ' ');
      expect(heading()).toBe('Tooth 17 · upper right second molar');
      escape();
      // a tap (no key) does not pull the focus away from the map
      act(() => void tooth('26').focus());
      click(tooth('26'));
      expect(popup()).not.toBeNull();
      expect(document.activeElement).toBe(tooth('26'));
    });

    it('keeps the keyboard on the chip after choosing it: the chip stays where it is, ticked', () => {
      mount(<Harness />);
      click(tooth('16'));
      const chip = optOf('pulp', panel())!;
      act(() => void chip.focus());
      click(chip);
      expect(document.activeElement).toBe(chip);
      expect(chip.getAttribute('aria-pressed')).toBe('true');
      expect(button('Remove Pulp', panel())).toBeNull(); // not repeated under “On this tooth”
    });

    it('Escape closes the pop-up, keeps the teeth selected and gives the focus back to the tooth', async () => {
      mount(<Harness />);
      act(() => void tooth('26').focus());
      click(tooth('26'));
      act(() => void optOf('caries', panel())!.focus());
      escape();
      await flush();
      expect(popup()).toBeNull();
      expect(pressed()).toEqual(['26']);
      expect(document.activeElement).toBe(tooth('26'));
    });

    it('Escape with the pop-up closed clears the selection and returns the focus to the last tapped tooth', () => {
      mount(<Harness />);
      click(tooth('16'));
      ctrl('26');
      click(button('Done', popup()!));
      expect(pressed()).toEqual(['16', '26']);
      escape();
      expect(pressed()).toEqual([]);
      expect(document.activeElement).toBe(tooth('26'));
    });

    it('Escape does nothing with nothing selected', () => {
      mount(<Harness />);
      const ev = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      act(() => void document.dispatchEvent(ev));
      expect(ev.defaultPrevented).toBe(false);
    });

    it('Escape inside a deeper level only goes back one level (kinds, items, tiles, the first screen); the next one closes the pop-up, the one after clears', () => {
      mount(<Harness />);
      click(tooth('16'));
      browseTo(panel(), 'findings', 'caries');
      click(optOf('caries', panel()));
      expect($('nav', panel())).toBeTruthy();
      escape();
      expect($('nav', panel())).toBeNull();
      expect($('[data-picker-depth]', panel())!.getAttribute('data-picker-depth')).toBe('2'); // the items of the group
      expect(popup()).not.toBeNull();
      escape();
      expect($('[data-group-tile]', panel())).toBeTruthy();
      escape();
      expect($('[data-picker-depth]', panel())!.getAttribute('data-picker-depth')).toBe('0');
      expect(popup()).not.toBeNull();
      escape();
      expect(popup()).toBeNull();
      expect(pressed()).toEqual(['16']);
      escape();
      expect(pressed()).toEqual([]);
    });

    it('Escape is ignored while the focus is in something else on top (another dialog), once the pop-up is closed', () => {
      mount(<Harness />);
      click(tooth('16'));
      click(button('Done', popup()!));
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
    expect(s.compareDocumentPosition($('[data-option="caries.deep"]', panel())!) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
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

  it('has an empty, quiet story box for a tooth with no finding, no plan and no step (so the first tap adds no box), none for several teeth or without an open case', () => {
    openCase();
    mount(<Harness initial={useEditor.getState().c!.widgets.teeth} />);
    click(tooth('36'));
    expect(story()!.textContent).toBe('Found: Nothing recorded yet');
    expect(story()!.children).toHaveLength(1);
    ctrl('16');
    expect(story()).toBeNull(); // two teeth
    unmount();
    useEditor.setState({ c: null });
    mount(<Harness initial={{ teeth: { 16: { status: ['caries'] } } }} />);
    click(tooth('16'));
    expect(story()).toBeNull();
    expect(button('Remove Caries', panel())).toBeTruthy(); // the choices are there all the same
  });

  it('the story box keeps its rows when the first finding is applied: only words change', () => {
    openCase();
    mount(<CaseHarness />);
    click(tooth('36'));
    const before = story()!.children.length;
    expect(story()!.textContent).toContain('Nothing recorded yet');
    click(optOf('pulp', panel())!);
    expect(story()!.textContent).toContain('Found: Pulp');
    expect(story()!.children).toHaveLength(before);
    click(optOf('pulp', panel())!);
    expect(story()!.children).toHaveLength(before);
    expect(story()!.textContent).toContain('Nothing recorded yet');
  });

  it('offers no way to mark a tooth finished by hand; an old hand correction “finished” has one quiet Undo at the bottom, next to Clear this tooth', () => {
    openCase((c) => {
      c.widgets.teethPlan = { formatVersion: 1, teeth: { 16: { plan: ['rct'] } }, _state: { 16: 'done', 26: 'open' } };
    });
    mount(<Harness initial={useEditor.getState().c!.widgets.teeth} />);
    click(tooth('26'));
    expect(button(/Mark finished/, panel())).toBeNull();
    expect($('[data-undo-by-hand]', panel())).toBeNull(); // “open” shows nothing new
    click(tooth('16'));
    expect(button(/Mark finished|Not finished/, panel())).toBeNull();
    expect($('[data-story-state]', panel())!.textContent).toBe('Finished');
    const undo = $('[data-undo-by-hand]', panel())!;
    expect(undo.textContent).toBe('Marked finished by hand · Undo');
    expect(undo.parentElement).toBe(button('Clear this tooth', panel())!.parentElement); // on the row of Clear this tooth, the last row
    expect(panel().lastElementChild).toBe(undo.parentElement);
    click(undo);
    expect((useEditor.getState().c!.widgets.teethPlan as { _state?: unknown })._state).toEqual({ 26: 'open' }); // the other tooth’s word is left alone
    expect($('[data-undo-by-hand]', panel())).toBeNull();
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
    browseTo(pop, 'findings', 'caries');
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
    // the summary row: the root in bold, the kind on its own quieter line, the tooth as a chip
    const r = $('[data-status="caries.deep"]')!;
    expect($$('span.block', r).map((x) => x.textContent)).toEqual(['Caries', 'deep']);
    expect($$('[data-summary-teeth] span', r).map((c) => c.textContent)).toEqual(['16']);
  });

  it('keeps the picker on its level so several kinds can be ticked, shows them all on the root chip, and an option never sits with its own ancestor', () => {
    mount(<Harness />);
    click(tooth('16'));
    const pop = panel();
    browseTo(pop, 'findings', 'caries');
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
    browseTo(pop, 'findings', 'caries');
    click(opt('caries', pop));
    click(opt('caries.surface', pop));
    expect($$('nav li', pop).map((li) => li.textContent)).toEqual(['Caries', 'By surface']);
    click(opt('caries.surface.mesial', pop));
    expect(latest!.teeth['16'].status).toEqual(['caries.surface.mesial', 'crown']);
  });

  it('the kinds open in the panel on a phone too, with a Back button to the list', () => {
    media(() => false);
    mount(<Harness specialty="surgery" />);
    click(tooth('36'));
    const sheet = panel();
    browseTo(sheet, 'findings', 'extraction');
    expect($('[data-option="impacted"]', sheet)).toBeTruthy(); // the items of Surgery
    click(opt('extraction', sheet));
    expect(button('Back to the list', sheet)).toBeTruthy();
    expect($('[data-option="extraction.surgical"]', sheet)).toBeTruthy();
    expect($('[data-option="impacted"]', sheet)).toBeNull();
    click(button('Back to the list', sheet));
    expect($('[data-option="impacted"]', sheet)).toBeTruthy();
    expect(latest).toBeUndefined(); // nothing was chosen on the way
    click(opt('extraction', sheet));
    click(opt('extraction.surgical', sheet));
    click(opt('extraction.surgical.cyst', sheet));
    expect(latest!.teeth['36'].status).toEqual(['extraction.surgical.cyst']);
  });

  it('applies a kind to several teeth at once, shows it as pressed when all hold it, and "Just <root>" replaces it', () => {
    mount(<Harness specialty="surgery" />);
    click(tooth('16'));
    ctrl('26');
    ctrl('36');
    const region = panel();
    browseTo(region, 'findings', 'extraction');
    click(opt('extraction', region));
    click(opt('extraction.surgical', region));
    click(opt('extraction.surgical.cyst', region));
    click(button('Back to the list', region));
    click(button('Back to the list', region));
    expect(Object.values(latest!.teeth).map((t) => t.status.join())).toEqual(['extraction.surgical.cyst', 'extraction.surgical.cyst', 'extraction.surgical.cyst']);
    expect(opt('extraction', region).getAttribute('aria-pressed')).toBe('true');
    expect(opt('extraction', region).textContent).toContain('surgical · with cyst');
    // select 26 and 16 only, then replace the kind
    click(tooth('26'));
    ctrl('16');
    expect(heading()).toBe('2 teeth: 16, 26');
    browseTo(region, 'findings', 'extraction'); // another selection: the picker starts again from its first screen
    click(opt('extraction', region));
    click(button('Just Extraction planned', region));
    expect(latest!.teeth['26'].status).toEqual(['extraction']);
    expect(latest!.teeth['16'].status).toEqual(['extraction']);
    expect(latest!.teeth['36'].status).toEqual(['extraction.surgical.cyst']); // not selected: untouched
  });

  it('puts the specialty’s own findings in “Common in …” and marks its tile first among the specialties', () => {
    mount(<Harness specialty="ortho" />);
    click(tooth('16'));
    expect($('[data-block="common"] h3', panel())!.textContent).toBe('Common in Orthodontics');
    expect($$('[data-option]', panel()).map((b) => b.dataset.option)).toEqual(['malposition', 'missing', 'impacted', 'developmental']);
    click(button('Browse all by specialty', panel()));
    expect($$('[data-group-tile]', panel())[0]!.dataset.groupTile).toBe('ortho');
    expect($('[data-group-tile="ortho"]', panel())!.hasAttribute('data-case-group')).toBe(true);
  });

  it('a finding a tooth holds is always on the tooth, in any specialty; one of another specialty is found by search', () => {
    mount(<Harness initial={{ teeth: { 16: { status: ['implant'] }, 26: { status: ['caries'] } } }} />);
    click(tooth('26'));
    expect(optOf('implant', panel())).toBeNull();
    click(tooth('16'));
    expect(optOf('implant', panel())!.getAttribute('aria-label')).toBe('Remove Implant');
    click(tooth('36'));
    choose('Tooth wear');
    expect(latest!.teeth['36'].status).toEqual(['wear']);
  });

  it('has no “Common in …” block for a specialty no group stands for (TMD, a dentist’s own template), and starts the tiles in the usual order', () => {
    mount(<Harness specialty="tmd" />);
    click(tooth('16'));
    expect($('[data-block]', panel())).toBeNull();
    click(button('Browse all by specialty', panel()));
    expect($$('[data-group-tile]', panel())[0]!.dataset.groupTile).toBe('prostho');
    expect($('[data-case-group]', panel())).toBeNull();
    unmount();
    mount(<Harness specialty="my-own-template" />);
    click(tooth('16'));
    expect($('[data-block]', panel())).toBeNull();
    expect(searchBox(panel())).toBeTruthy();
  });

  it('reads an option it does not know from the chart’s own snapshot, and lets it be removed', () => {
    mount(<Harness initial={{ teeth: { 16: { status: ['u_abcd1234'] } }, labels: { u_abcd1234: { en: 'Erosion', ar: 'تآكل', mark: { badge: 'ER', color: 'violet' } } } }} />);
    expect(tooth('16').getAttribute('aria-label')).toBe('Tooth 16: erosion');
    expect($$('text', tooth('16')).map((x) => x.textContent)).toContain('ER'); // the badge the dentist chose, drawn from the snapshot
    click(tooth('16'));
    const orphan = opt('u_abcd1234', panel());
    expect(orphan.getAttribute('aria-label')).toBe('Erosion (no longer offered)');
    click(orphan);
    expect(Object.keys(latest!.teeth)).toEqual([]);
    expect(latest!.labels).toBeUndefined();
  });

  it('speaks the path in Arabic', async () => {
    await i18n.changeLanguage('ar');
    mount(<Harness initial={{ teeth: { 16: { status: ['caries.deep'] } } }} />);
    expect(tooth('16').getAttribute('aria-label')).toBe('السن 16: تسوس · عميق');
    expect($('[data-chart-summary]')!.textContent).toContain('تسوس');
    expect($$('span.block', $('[data-status="caries.deep"]')!).map((x) => x.textContent)).toEqual(['تسوس', 'عميق']);
  });
});

describe('tooth chart: the first screen of the pop-up', () => {
  const opt = (id: string) => $<HTMLButtonElement>(`[data-option="${id}"]`, panel())!;
  const blockIds = (name: string) => $$('[data-option]', $(`[data-block="${name}"]`, panel())!).map((b) => b.dataset.option);

  it('opens with “On this tooth” first, then “Common in …”, the search field and Browse, in that order', () => {
    mount(<Harness initial={{ teeth: { 16: { status: ['crown'] } } }} />);
    click(tooth('16'));
    const parts = [$('[data-block="held"]', panel())!, $('[data-block="common"]', panel())!, searchBox(panel())!, $('[data-browse]', panel())!];
    for (let i = 1; i < parts.length; i++) expect(parts[i - 1]!.compareDocumentPosition(parts[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(blockIds('held')).toEqual(['crown']);
    expect(blockIds('common')).toEqual(['pulp', 'caries', 'restoration', 'rct']);
    // taking the held one off, from the tooth
    click(button('Remove Crown', panel()));
    expect(latest?.teeth['16']).toBeUndefined();
    expect($('[data-block="held"]', panel())).toBeNull();
  });

  it('“You use most” learns from what is applied (not from what is taken off) and shows it on the next tooth', async () => {
    mount(<Harness />);
    click(tooth('16'));
    expect($('[data-block="used"]', panel())).toBeNull();
    choose('Crown');
    choose('Missing');
    choose('Missing'); // taken off again: not counted
    await settleUsage();
    expect(await kvGet('teeth.usage.findings', null)).toEqual({ crown: 1, missing: 1 });
    expect(await kvGet('teeth.usage.plan', null)).toEqual({}); // the other chart’s counter is its own (seeded empty: no cases)
    click(tooth('26'));
    await settleUsage();
    expect(blockIds('used')).toEqual(['crown', 'missing']);
    expect($('[data-block="used"] h3', panel())!.textContent).toBe('You use most');
    click(opt('crown'));
    expect(latest!.teeth['26'].status).toEqual(['crown']);
    expect(blockIds('used')).toEqual(['crown', 'missing']); // the tapped chip stays where it is, ticked
    expect(opt('crown').getAttribute('aria-pressed')).toBe('true');
    expect($('[data-block="held"]', panel())).toBeNull();
    click(opt('crown'));
    expect(latest!.teeth['26']).toBeUndefined();
    expect(blockIds('used')).toEqual(['crown', 'missing']);
    expect(opt('crown').getAttribute('aria-pressed')).toBe('false');
  });

  it('leaves out of “You use most” what the tooth holds and what “Common in …” already shows', async () => {
    await kvSet('teeth.usage.findings', { rct: 9, implant: 5, 'crown.zirconia': 4, wear: 3, nope: 2 });
    await kvSet('teeth.usage.plan', {});
    mount(<Harness />);
    click(tooth('16'));
    await settleUsage();
    // rct is already in “Common in Endodontics”; “nope” is not an option
    expect(blockIds('used')).toEqual(['implant', 'crown.zirconia', 'wear']);
    expect(opt('crown.zirconia').textContent).toBe('Crownzirconia');
    click(opt('crown.zirconia'));
    expect(latest!.teeth['16'].status).toEqual(['crown.zirconia']);
  });

  it('seeds “You use most” once from the cases already on the device', async () => {
    const { db } = await import('@/storage/db');
    await db.cases.clear();
    const c = blankCase(getSpecialty('endo'));
    c.widgets.teeth = { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { 16: { status: ['implant'] }, 26: { status: ['implant', 'wear'] } } };
    await db.cases.add(c);
    mount(<Harness />);
    click(tooth('36'));
    for (let i = 0; i < 20 && !$('[data-block="used"]', panel()); i++) await flush(30);
    expect(blockIds('used')).toEqual(['implant', 'wear']);
    await db.cases.clear();
  });

  it('Browse, tiles, items, kinds, and back with Escape, one level at a time', () => {
    mount(<Harness specialty="surgery" />);
    click(tooth('36'));
    click(button('Browse all by specialty', panel()));
    expect($$('[data-group-tile]', panel())[0]!.dataset.groupTile).toBe('surgery');
    expect($('[data-group-tile="surgery"]', panel())!.getAttribute('aria-label')).toBe('Surgery, 3 items, this case’s specialty');
    click($('[data-group-tile="surgery"]', panel()));
    expect($$('[data-option]', panel()).map((b) => b.dataset.option)).toEqual(['impacted', 'extraction', 'trauma']);
    click(opt('extraction'));
    expect($('nav', panel())!.textContent).toBe('Extraction planned');
    escape();
    expect($('nav', panel())).toBeNull();
    expect(opt('extraction')).toBeTruthy();
    escape();
    expect($('[data-group-tile]', panel())).toBeTruthy();
    escape();
    expect(searchBox(panel())).toBeTruthy();
    expect($('[data-group-tile]', panel())).toBeNull();
    expect(popup()).not.toBeNull();
  });

  it('Bridge writes the real ids (abutment, pontic), shows as held, and prints exactly as before', () => {
    mount(<Harness specialty="prostho" />);
    click(tooth('16'));
    click(button('Browse all by specialty', panel()));
    click($('[data-group-tile="prostho"]', panel()));
    expect($$('[data-option]', panel()).map((b) => b.dataset.option)).toEqual(['crown', '@bridge', 'missing', 'wear']);
    click(opt('@bridge'));
    click(opt('abutment'));
    click(button('Just Bridge abutment', panel()));
    expect(latest!.teeth['16'].status).toEqual(['abutment']);
    click(button('Back to the list', panel()));
    click(opt('pontic'));
    click(opt('pontic.conventional'));
    expect(latest!.teeth['16'].status).toEqual(['abutment', 'pontic.conventional']);
    expect(tooth('16').getAttribute('aria-label')).toBe('Tooth 16: bridge abutment, bridge pontic · conventional');
    click(button('Back to the list', panel()));
    click(button('Back to the list', panel()));
    expect(opt('@bridge').getAttribute('aria-pressed')).toBe('true');
    expect(opt('@bridge').textContent).toContain('abutment, pontic · conventional');
    expect($$('[data-status]').map((li) => li.dataset.status)).toEqual(['abutment', 'pontic.conventional']);
  });

  it('several teeth: the blocks speak for all of them, a search result applies to every tooth, and a held chip takes it off all', () => {
    mount(<Harness initial={{ teeth: { 16: { status: ['caries', 'crown'] }, 26: { status: ['crown'] } } }} />);
    click(tooth('16'));
    ctrl('26');
    expect(blockIds('held')).toEqual(['crown']);
    expect($('[data-block="held"] h3', panel())!.textContent).toBe('On these teeth');
    choose('Missing');
    expect(latest!.teeth['16'].status).toEqual(['missing', 'caries', 'crown']);
    expect(latest!.teeth['26'].status).toEqual(['missing', 'crown']);
    expect(blockIds('held')).toEqual(['missing', 'crown']);
    click(button('Remove Missing', panel()));
    expect(latest!.teeth['16'].status).toEqual(['caries', 'crown']);
    expect(latest!.teeth['26'].status).toEqual(['crown']);
  });

  it('starts again from the first screen when the tooth changes, and works for the whole mouth', () => {
    mount(<Harness />);
    click(tooth('16'));
    click(button('Browse all by specialty', panel()));
    expect($('[data-picker-depth="1"]', panel())).toBeTruthy();
    click(button('Next tooth, 15')!);
    expect($('[data-picker-depth="0"]', panel())).toBeTruthy();
    click(quick('Whole mouth'));
    choose('Missing');
    expect(Object.keys(latest!.teeth)).toHaveLength(32);
  });

  it('speaks Arabic and keeps the pop-up right to left: the blocks, the search, the tiles and the counts', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    mount(<Harness initial={{ teeth: { 16: { status: ['crown'] } } }} />);
    click(tooth('16'));
    expect(popup()!.getAttribute('dir')).toBe('rtl');
    expect($('[data-block="held"] h3', panel())!.textContent).toBe('على هذا السن');
    expect($('[data-block="common"] h3', panel())!.textContent).toBe('شائع في علاج الجذور');
    expect(searchBox(panel())!.getAttribute('placeholder')).toBe('ابحث عن نتيجة…');
    expect(button('إزالة تاج', panel())).toBeTruthy();
    typeInto(searchBox(panel()), 'bridge'); // English words work on an Arabic screen
    expect($$('[data-result]', panel()).map((r) => r.dataset.option)).toEqual(expect.arrayContaining(['abutment', 'pontic']));
    typeInto(searchBox(panel()), '');
    click(button('تصفّح الكل حسب التخصص', panel()));
    expect($$('[data-group-tile]', panel())[0]!.dataset.groupTile).toBe('endo');
    expect($('[data-group-tile="endo"]', panel())!.textContent).toBe('علاج الجذورعنصران');
    expect(document.body.textContent).not.toMatch(/\{\{|widgets\.teeth|toothOptions\./);
    document.documentElement.dir = 'ltr';
  });

  it('on a phone the same first screen lives in the bottom sheet, which scrolls inside itself, with three tiles across', () => {
    media(() => false);
    mount(<Harness />);
    click(tooth('16'));
    const sheet = $('[role="dialog"]')!;
    expect(popup()).toBeNull();
    expect($('[data-tooth-sheet]', sheet)).toBeTruthy();
    expect($('[data-block="common"]', sheet)).toBeTruthy();
    expect(searchBox(sheet)).toBeTruthy();
    // the sheet is no taller than three quarters of the screen: its body is what scrolls
    expect(sheet.className).toContain('max-h-[75dvh]');
    click(button('Browse all by specialty', sheet));
    expect($('[data-group-tile]', sheet)!.parentElement!.className).toContain('grid-cols-3');
    // every tile is a comfortable touch target
    expect($('[data-group-tile]', sheet)!.className).toContain('min-h-[88px]');
    click(button('Back to suggestions', sheet));
    chooseBySearch(sheet, 'Caries');
    expect(latest!.teeth['16'].status).toEqual(['caries']);
  });
});
