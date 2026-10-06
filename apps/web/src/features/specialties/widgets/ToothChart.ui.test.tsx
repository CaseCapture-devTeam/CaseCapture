import { act, useState } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { deleteUserDb, kvGet, kvSet, openUserDb } from '@/storage/db';
import { ToothChart } from './ToothChart';
import { parseToothChart, type ToothChartData } from './teeth/model';
import { $, $$, button, click, flush, key, mount, setupDom, unmount } from './ui.testkit';

let latest: ToothChartData | undefined;

function Harness({ initial, specialty = 'endo' }: { initial?: unknown; specialty?: string }) {
  const [v, setV] = useState<unknown>(initial);
  latest = v ? parseToothChart(v) : undefined;
  return <ToothChart value={v} onChange={setV} specialty={specialty} />;
}

const tooth = (fdi: string) => $<HTMLButtonElement>(`[data-fdi="${fdi}"]`)!;
const teeth = () => $$<HTMLButtonElement>('[data-fdi]');
const popover = () => $('[role="dialog"]');
/** Choose an option by name. A root with sub-options opens its level first; the chip "Just <name>" then sets the root itself. */
const choose = (name: string, within: ParentNode) => {
  click(button(name, within));
  const just = button(`Just ${name}`, within);
  if (just) {
    click(just);
    click(button('Back to the list', within)); // the picker stays on the level after a tap
  }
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
  window.matchMedia = ((q: string) => ({ matches: false, media: q, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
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
  });

  it('opens a picker on tap, sets findings, and names them on the tooth', () => {
    mount(<Harness />);
    expect(popover()).toBeNull();
    click(tooth('16'));
    const pop = popover()!;
    expect(pop).toBeTruthy();
    expect(pop.textContent).toContain('Upper right first molar');
    choose('Caries', pop);
    choose('Crown', pop);
    expect(latest?.teeth['16'].status).toEqual(['caries', 'crown']);
    expect(tooth('16').getAttribute('aria-label')).toBe('Tooth 16: caries, crown');
    expect(button('Caries', pop)!.getAttribute('aria-pressed')).toBe('true');
    // toggling removes
    choose('Caries', pop);
    expect(latest?.teeth['16'].status).toEqual(['crown']);
    expect(tooth('16').getAttribute('aria-label')).toBe('Tooth 16: crown');
  });

  it('offers every finding of the fixed list and a note for "other"', () => {
    mount(<Harness />);
    click(tooth('26'));
    const pop = popover()!;
    const names = $$('button[aria-pressed]', pop).map((b) => b.textContent!.trim());
    expect(names).toEqual(['Missing', 'Caries', 'Restoration / filling', 'Root canal treated', 'Crown', 'Bridge abutment', 'Bridge pontic', 'Implant', 'Impacted', 'Extraction planned', 'Mobile', 'Fractured', 'Other (note)']);
    expect($('input', pop)).toBeNull();
    click(button('Other (note)', pop));
    expect($('input', pop)).toBeTruthy();
  });

  it('clears one tooth', () => {
    mount(<Harness initial={{ teeth: { 16: { status: ['caries'] }, 26: { status: ['crown'] } } }} />);
    click(tooth('16'));
    click(button('Clear this tooth', popover()!));
    expect(Object.keys(latest!.teeth)).toEqual(['26']);
  });

  it('selects several teeth and applies a finding to all of them, and takes it off again', () => {
    mount(<Harness />);
    click(button('Select several teeth'));
    for (const f of ['16', '26', '36']) click(tooth(f));
    expect(tooth('16').getAttribute('aria-pressed')).toBe('true');
    expect(tooth('11').getAttribute('aria-pressed')).toBe('false');
    expect($('[role="region"]')!.textContent).toContain('3 teeth selected');
    // no picker opens in this mode
    expect(popover()).toBeNull();
    const region = $('[role="region"]')!;
    choose('Missing', region);
    expect(Object.keys(latest!.teeth).sort()).toEqual(['16', '26', '36']);
    expect(Object.values(latest!.teeth).every((t) => t.status.join() === 'missing')).toBe(true);
    choose('Caries', region);
    expect(latest!.teeth['26'].status).toEqual(['missing', 'caries']);
    // every selected tooth already has it: pressing again removes it from all
    choose('Missing', region);
    expect(latest!.teeth['26'].status).toEqual(['caries']);
    click(button('Done'));
    expect($('[role="region"]')).toBeNull();
    expect(tooth('16').getAttribute('aria-pressed')).toBeNull();
  });

  it('deselects a tooth with a second tap', () => {
    mount(<Harness />);
    click(button('Select several teeth'));
    click(tooth('16'));
    click(tooth('16'));
    expect($('[role="region"]')!.textContent).toContain('Tap the teeth');
  });

  it('moves between teeth with the arrow keys and Home / End', () => {
    mount(<Harness />);
    const focusOn = () => (document.activeElement as HTMLElement).dataset.fdi;
    act0(() => tooth('18').focus());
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
    choose('Caries', popover()!);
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

  it('keeps the chart orientation and speaks Arabic', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    mount(<Harness initial={{ teeth: { 16: { status: ['caries', 'crown'] } } }} />);
    expect(tooth('16').getAttribute('aria-label')).toBe('السن 16: تسوس، تاج');
    // viewer order is the same as in English: patient's right on the left
    expect(teeth()[0].dataset.fdi).toBe('18');
    expect($('[data-tooth-chart] [dir="ltr"]')!.getAttribute('dir')).toBe('ltr');
    expect(button('بالمر (Palmer)')).toBeTruthy();
    expect(document.body.textContent).toContain('تسوس');
    click(tooth('16'));
    expect(popover()!.textContent).toContain('الرحى الأولى — أعلى اليمين');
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

  it('opens the picker as a bottom sheet on a phone', () => {
    window.matchMedia = ((q: string) => ({ matches: q.includes('max-width: 639px'), media: q, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
    mount(<Harness />);
    click(tooth('36'));
    const sheet = popover()!;
    expect(sheet.className).toContain('bottom-0'); // the shared Dialog is a bottom sheet below the sm breakpoint
    choose('Implant', sheet);
    expect(latest!.teeth['36'].status).toEqual(['implant']);
  });

  it('every tooth button is at least 44 px wide and tall by its classes', () => {
    mount(<Harness />);
    for (const b of teeth()) {
      expect(b.className).toContain('min-w-11');
      expect(b.className).toContain('min-h-[88px]');
    }
  });
});

describe('tooth chart: branches of an option', () => {
  const phone = () => {
    window.matchMedia = ((q: string) => ({ matches: q.includes('max-width: 639px'), media: q, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
  };
  const opt = (id: string, within: ParentNode) => $<HTMLButtonElement>(`[data-option="${id}"]`, within)!;

  it('opens the kinds of an option in the same popover and names the chosen kind on the tooth, the root chip and the summary', () => {
    mount(<Harness />);
    click(tooth('16'));
    const pop = popover()!;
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
    const pop = popover()!;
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
    const pop = popover()!;
    click(opt('caries', pop));
    click(opt('caries.surface', pop));
    expect($$('nav li', pop).map((li) => li.textContent)).toEqual(['Caries', 'By surface']);
    click(opt('caries.surface.mesial', pop));
    expect(latest!.teeth['16'].status).toEqual(['caries.surface.mesial', 'crown']);
  });

  it('on a phone the kinds open in the bottom sheet, with a Back button to the list', () => {
    phone();
    mount(<Harness />);
    click(tooth('36'));
    const sheet = popover()!;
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

  it('closes the popover with Escape from the list, but Escape inside a kind only goes back', () => {
    mount(<Harness />);
    click(tooth('16'));
    click(opt('caries', popover()!));
    act(() => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
    expect(popover()).toBeTruthy();
    expect($('nav', popover()!)).toBeNull();
    act(() => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
    expect(popover()).toBeNull();
  });

  it('applies a kind to several teeth at once, shows it as pressed when all hold it, and "Just <root>" replaces it', () => {
    mount(<Harness />);
    click(button('Select several teeth'));
    for (const f of ['16', '26', '36']) click(tooth(f));
    const region = $('[role="region"]')!;
    click(opt('extraction', region));
    click(opt('extraction.surgical', region));
    click(opt('extraction.surgical.cyst', region));
    click(button('Back to the list', region));
    click(button('Back to the list', region));
    expect(Object.values(latest!.teeth).map((t) => t.status.join())).toEqual(['extraction.surgical.cyst', 'extraction.surgical.cyst', 'extraction.surgical.cyst']);
    expect(opt('extraction', region).getAttribute('aria-pressed')).toBe('true');
    expect(opt('extraction', region).textContent).toContain('surgical · with cyst');
    // two teeth are taken off the selection: "Just Extraction planned" now replaces the kind on the others only
    click(tooth('36'));
    click(tooth('16'));
    click(opt('extraction', region));
    click(button('Just Extraction planned', region));
    expect(latest!.teeth['26'].status).toEqual(['extraction']);
    expect(latest!.teeth['16'].status).toEqual(['extraction.surgical.cyst']); // not selected any more: untouched
  });

  it('puts the specialty’s own findings first and keeps all of them in the list', () => {
    mount(<Harness specialty="ortho" />);
    click(tooth('16'));
    const ids = $$('[data-option]', popover()!).map((b) => b.dataset.option);
    expect(ids.slice(0, 3)).toEqual(['missing', 'impacted', 'extraction']);
    expect(ids).toHaveLength(13);
    expect(ids.at(-1)).toBe('other');
  });

  it('reads an option it does not know from the chart’s own snapshot, and lets it be removed', () => {
    mount(<Harness initial={{ teeth: { 16: { status: ['u_abcd1234'] } }, labels: { u_abcd1234: { en: 'Erosion', ar: 'تآكل', mark: { badge: 'ER', color: 'violet' } } } }} />);
    expect(tooth('16').getAttribute('aria-label')).toBe('Tooth 16: erosion');
    expect($('[data-tooth-chart] svg text')!.textContent).toBe('ER'); // the badge the dentist chose, drawn from the snapshot
    click(tooth('16'));
    const orphan = opt('u_abcd1234', popover()!);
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

function act0(fn: () => void) {
  fn();
}
