import { act } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { pathLabel } from '@casecapture/shared';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { justifyKey } from '@/domain/types';
import { db, deleteUserDb, kvDelete, kvSet, openUserDb } from '@/storage/db';
import { ConfirmHost, ToastHost } from '@/ui/overlays';
import { setCycle } from '@/test/cycleSwitch';
import { ToothPlanChart } from './ToothPlanChart';
import { PopupOnlyContext } from './teeth/popupOnly';
import { askPlanChart } from './teeth/planChartAsk';
import { cycleMark, setStepTeeth } from '@/features/cases/journey';
import { parseToothPlan, type ToothPlanData } from './teeth/planModel';
import { BUILTIN_TREE } from './teeth/builtinTree';
import { resetUsageCache } from './teeth/usage';
import { $, $$, browseTo, button, chooseBySearch, click, flush, key, mount, searchBox, setupDom, typeInto, unmount } from './ui.testkit';

/** The chart reads and writes the open case, exactly as the Treatment plan step hosts it. */
function Host({ specialty }: { specialty: string }) {
  const value = useEditor((s) => s.c?.widgets?.teethPlan);
  return (
    <>
      <ToothPlanChart value={value} onChange={() => undefined} specialty={specialty} />
      <ToastHost />
      <ConfirmHost />
    </>
  );
}

const start = (specialty = 'ortho', over: (c: ReturnType<typeof blankCase>) => void = () => undefined) => {
  const c = blankCase(getSpecialty(specialty));
  over(c);
  useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved' });
};
const plan = (): ToothPlanData => parseToothPlan(useEditor.getState().c!.widgets.teethPlan);
const row = (label: string) => useEditor.getState().c!.plan.find((r) => r.label === label)!;
/** The pop-up (a popover on wide screens) and its heading. */
const popup = () => $('[data-tooth-popup]');
const heading = () => ($('[data-tooth-popup] h2') ?? $('[role="dialog"] h2'))?.textContent ?? null;
const pressed = () => $$<SVGGElement>('[data-fdi]').filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.dataset.fdi);
const quick = (name: string) => button(name, $('[data-quick-select]')!)!;
const tooth = (fdi: string) => $<SVGGElement>(`[data-fdi="${fdi}"]`)!;
const text0 = () => document.body.textContent!;
/** Ctrl + click: adds a tooth to the selection or takes it out. */
const ctrl = (fdi: string) => act(() => void tooth(fdi).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true })));
const setMedia = (match: (q: string) => boolean) => {
  window.matchMedia = ((q: string) => ({ matches: match(q), media: q, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
};
/** A mouse screen: wide enough for the two columns (1024 px), where the pop-up is a popover. */
const wide = (q: string) => q.includes('min-width');
const panel = () => $('[data-chart-panel]')!;
const chips = () => $$<HTMLButtonElement>('section[data-suggestions] li > button:first-child');
const chip = (text: string) => chips().find((b) => b.textContent!.includes(text))!;
/** Choose an option from the first screen of a picker: type its name into the search field and tap the row of that id (a root sets the root itself). */
const chooseIn = (_attr: 'data-plan-item', within: ParentNode, item: string) => chooseBySearch(within, pathLabel(BUILTIN_TREE.plan, undefined, item, 'en'), item);
const plant = (fdi: string, item: string) => {
  click(tooth(fdi));
  chooseIn('data-plan-item', panel(), item);
};

beforeAll(async () => {
  setupDom();
  await openUserDb('tooth-plan-test');
});
afterAll(() => deleteUserDb('tooth-plan-test'));
beforeEach(async () => {
  setCycle(false); // the earlier ten steps: the chart offers its plan chips as a strip (the connected flow writes them by itself, see ToothPlanChart.decide.ui.test.tsx)
  setMedia(wide);
  await i18n.changeLanguage('en');
  await kvSet('pref.toothNumbering', 'FDI');
  await kvDelete('teeth.usage.findings');
  await kvDelete('teeth.usage.plan');
  await db.cases.clear(); // the cases earlier tests saved would be counted into “You use most”
  resetUsageCache();
});
afterEach(async () => {
  setCycle(null);
  unmount();
  await useEditor.getState().flush();
  useEditor.setState({ c: null, past: [], future: [] });
  window.matchMedia = ((q: string) => ({ matches: false, media: q, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
});

describe('planning tooth chart', () => {
  it('draws the same 32 focusable teeth as the findings chart, in a left-to-right box, with a one-line hint and no filler sentences', () => {
    start();
    mount(<Host specialty="ortho" />);
    const all = $$<SVGGElement>('[data-fdi]');
    expect(all).toHaveLength(32);
    expect(all.slice(0, 4).map((b) => b.dataset.fdi)).toEqual(['18', '17', '16', '15']);
    expect(all.filter((b) => b.getAttribute('tabindex') === '0')).toHaveLength(1);
    expect($('[data-mouth-chart]')!.getAttribute('dir')).toBe('ltr');
    expect(popup()).toBeNull(); // nothing is open until a tooth is tapped
    expect(panel()).toBeNull();
    expect(text0()).not.toContain('Tap teeth to plan a treatment');
    const text = document.body.textContent!;
    for (const gone of ['Nothing planned yet', 'faded marks', 'Seen from the front', 'follow the tooth chart', 'Numbering follows', 'Select several teeth', 'Choose what is planned for this tooth']) expect(text).not.toContain(gone);
    expect(button('Select several teeth')).toBeNull();
    expect(tooth('16').getAttribute('aria-label')).toBe('Tooth 16');
    // there is no legend, and nothing planned means no summary either
    expect(text).not.toContain('Faded: findings');
    expect($('[data-plan-legend]')).toBeNull();
    expect($('[data-chart-summary]')).toBeNull();
  });

  it('opens the pop-up on tap with a first screen that thinks (search, Browse, nothing to suggest for a tooth with no finding), and plans one treatment per tap', () => {
    start('endo');
    mount(<Host specialty="endo" />);
    click(tooth('16'));
    const pop = panel();
    expect(popup()).not.toBeNull();
    expect(heading()).toBe('Tooth 16');
    expect($$('[data-plan-item]', pop)).toHaveLength(0); // no long list, no suggestion: nothing is recorded on this tooth
    expect($('[data-block]', pop)).toBeNull();
    expect(searchBox(pop)!.getAttribute('placeholder')).toBe('Search a treatment…');
    expect(button('More treatments', pop)).toBeNull();
    click(button('Browse all by specialty', pop));
    expect($$('[data-group-tile]', pop)[0]!.dataset.groupTile).toBe('endo');
    expect($('[data-group-tile="endo"]', pop)!.hasAttribute('data-case-group')).toBe(true);
    click(button('Back to suggestions', pop));
    chooseIn('data-plan-item', pop, 'rct');
    chooseIn('data-plan-item', pop, 'crown');
    expect(plan().teeth['16'].plan).toEqual(['rct', 'crown']);
    expect(tooth('16').getAttribute('aria-label')).toBe('Tooth 16: planned root canal, crown');
    expect($$('[data-block="held"] [data-plan-item]', pop).map((b) => b.dataset.planItem)).toEqual(['rct', 'crown']);
    expect(button('Remove Crown', pop)).toBeTruthy();
    click(button('Remove Crown', pop)); // toggles off
    expect(plan().teeth['16'].plan).toEqual(['rct']);
  });

  it('plans a treatment chosen via search even when Escape closes the picker right after (#8)', () => {
    start('endo');
    mount(<Host specialty="endo" />);
    click(tooth('16'));
    const pop = panel();
    chooseBySearch(pop, pathLabel(BUILTIN_TREE.plan, undefined, 'rct', 'en'), 'rct');
    key(searchBox(pop), 'Escape');
    expect(plan().teeth['16']?.plan).toContain('rct');
  });

  it('clears one tooth', () => {
    start();
    mount(<Host specialty="ortho" />);
    plant('16', 'crown');
    plant('26', 'crown');
    click(tooth('16'));
    click(button('Clear this tooth', panel()));
    expect(Object.keys(plan().teeth)).toEqual(['26']);
    expect(button('Clear this tooth', panel())!.disabled).toBe(true);
  });

  it('selects teeth by tapping, applies one treatment to all of them, and takes it off all of them again', () => {
    start();
    mount(<Host specialty="ortho" />);
    click(tooth('18'));
    ctrl('28');
    ctrl('38');
    expect(heading()).toBe('18, 28, 38');
    expect(pressed()).toEqual(['18', '28', '38']);
    chooseIn('data-plan-item', document, 'extraction');
    expect(Object.keys(plan().teeth).sort()).toEqual(['18', '28', '38']);
    expect(plan().teeth['28'].plan).toEqual(['extraction']);
    expect($('[data-plan-summary-item="extraction"]')!.textContent).toContain('Extraction');
    expect($$('[data-summary-teeth] span', $('[data-plan-summary-item="extraction"]')!).map((c) => c.textContent)).toEqual(['18', '28', '38']);
    expect($('[data-summary-count]', $('[data-plan-summary-item="extraction"]')!)!.textContent).toBe('3');
    expect(pressed()).toEqual(['18', '28', '38']); // the selection stays, so another treatment can go on the same teeth
    chooseIn('data-plan-item', document, 'extraction'); // all have it: removes it from all
    expect(Object.keys(plan().teeth)).toEqual([]);
  });

  it('keeps the pop-up open and switches it to the tooth tapped next; Ctrl + click adds a tooth', () => {
    start();
    mount(<Host specialty="ortho" />);
    click(tooth('16'));
    const open = popup();
    chooseIn('data-plan-item', document, 'extraction');
    click(tooth('26'));
    expect(popup()).toBe(open);
    expect(pressed()).toEqual(['26']);
    chooseIn('data-plan-item', document, 'observe');
    expect(plan().teeth['16'].plan).toEqual(['extraction']);
    expect(plan().teeth['26'].plan).toEqual(['observe']);
    click(quick('Clear'));
    expect(popup()).toBeNull();
    click(tooth('11'));
    ctrl('21');
    expect(pressed()).toEqual(['11', '21']);
  });

  it('Shift + click selects a range along the row', () => {
    start();
    mount(<Host specialty="ortho" />);
    click(tooth('13'));
    act(() => void tooth('16').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true })));
    expect(pressed()).toEqual(['16', '15', '14', '13']);
  });

  it('has the same quick-select buttons as the findings chart: Full mouth, Upper, Lower, Clear', () => {
    start();
    mount(<Host specialty="ortho" />);
    const group = $('[data-quick-select]')!;
    expect(group.getAttribute('aria-label')).toBe('Select teeth');
    expect($$('button', group).map((b) => b.textContent)).toEqual(['Full mouth', 'Upper', 'Lower', 'Clear']);
    click(quick('Full mouth'));
    expect(pressed()).toHaveLength(32);
    expect(heading()).toBe('Full mouth');
    expect(quick('Full mouth').getAttribute('aria-pressed')).toBe('true');
    click(quick('Lower'));
    expect(pressed()).toHaveLength(16);
    expect(heading()).toBe('Lower jaw');
    chooseIn('data-plan-item', document, 'observe');
    expect(Object.keys(plan().teeth)).toHaveLength(16);
    click(quick('Lower')); // pressed: clears
    expect(pressed()).toEqual([]);
    click(quick('Upper'));
    expect(heading()).toBe('Upper jaw');
    click(quick('Clear'));
    expect(quick('Clear').disabled).toBe(true);
    expect(popup()).toBeNull();
  });

  it('names a quarter by its words in the heading, and writes a treatment on a group in the summary by the group\'s words, not tooth by tooth', () => {
    start();
    mount(<Host specialty="ortho" />);
    click($('[data-quadrant="UR"]'));
    expect(pressed()).toHaveLength(8);
    expect(heading()).toBe('Upper right');
    click(quick('Full mouth'));
    chooseIn('data-plan-item', document, 'observe');
    const summaryRow = $('[data-plan-summary-item="observe"]')!;
    expect($$('[data-summary-teeth] span', summaryRow).map((s) => s.textContent)).toEqual(['Full mouth']);
    expect($('[data-summary-count]', summaryRow)!.textContent).toBe('32');
    expect(summaryRow.querySelector('button')!.getAttribute('aria-label')).toContain('32 teeth, Full mouth');
    // a tooth less is no group any more: the numbers come back
    click(tooth('18'));
    click(button('Clear this tooth')!);
    expect($$('[data-summary-teeth] span', $('[data-plan-summary-item="observe"]')!)).toHaveLength(31);
  });

  it('follows the dentition of the findings chart: primary and mixed rows', () => {
    start('ortho', (c) => {
      c.widgets.teeth = { formatVersion: 1, system: 'FDI', dentition: 'primary', teeth: {} };
    });
    mount(<Host specialty="ortho" />);
    click(quick('Full mouth'));
    expect(pressed()).toHaveLength(20);
    unmount();
    start('ortho', (c) => {
      c.widgets.teeth = { formatVersion: 1, system: 'FDI', dentition: 'mixed', teeth: {} };
    });
    mount(<Host specialty="ortho" />);
    click(quick('Upper'));
    expect(pressed()).toHaveLength(26);
  });

  it('clears all the selected teeth with one undoable update', () => {
    start();
    mount(<Host specialty="ortho" />);
    plant('16', 'crown');
    plant('26', 'crown');
    plant('36', 'crown');
    click(tooth('16'));
    ctrl('26');
    const past = useEditor.getState().past.length;
    click(button('Clear these teeth', panel()));
    expect(Object.keys(plan().teeth)).toEqual(['36']);
    expect(useEditor.getState().past.length).toBe(past + 1);
    useEditor.getState().undo();
    expect(Object.keys(plan().teeth).sort()).toEqual(['16', '26', '36']);
  });

  it('Escape goes back out of a kind first, then closes the pop-up, then clears the selection; the focus goes back to the tooth', async () => {
    start();
    mount(<Host specialty="ortho" />);
    const esc = () => act(() => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
    click(tooth('18'));
    browseTo(panel(), 'plan', 'extraction');
    click($('[data-plan-item="extraction"]', panel()));
    expect($('nav', panel())).toBeTruthy();
    esc(); // back to the items
    expect($('nav', panel())).toBeNull();
    esc(); // back to the tiles
    expect($('[data-group-tile]', panel())).toBeTruthy();
    esc(); // back to the first screen
    expect($('[data-picker-depth="0"]', panel())).toBeTruthy();
    expect(popup()).not.toBeNull();
    esc();
    await flush();
    expect(popup()).toBeNull();
    expect(pressed()).toEqual(['18']);
    expect(document.activeElement).toBe(tooth('18'));
    esc();
    expect(pressed()).toEqual([]);
  });

  it('shows the story of one tooth: found, planned and where it stands (in words only, no control)', () => {
    start('ortho', (c) => {
      c.widgets.teeth = { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { 36: { status: ['caries.deep'] } } };
      c.widgets.teethPlan = { formatVersion: 1, teeth: { 36: { plan: ['rct', 'crown.zirconia'] } } };
    });
    mount(<ToothPlanChart value={undefined} onChange={() => undefined} specialty="ortho" />);
    click(tooth('36'));
    const story = $('[data-tooth-story]', panel())!;
    expect(story.textContent).toContain('Found: Caries · deep');
    expect(story.textContent).toContain('Planned: Root canal, Crown · zirconia');
    expect($('[data-story-state]', story)!.textContent).toContain('Planned');
    expect($$('button', story)).toHaveLength(0);
    ctrl('26');
    expect($('[data-tooth-story]')).toBeNull(); // two teeth
  });

  it('joins the items of the story with the Arabic comma on an Arabic screen, and the Latin comma otherwise', async () => {
    const setup = () =>
      start('ortho', (c) => {
        c.widgets.teeth = { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { 36: { status: ['caries.deep', 'missing'] } } };
        c.widgets.teethPlan = { formatVersion: 1, teeth: { 36: { plan: ['rct', 'crown.zirconia'] } } };
      });
    await i18n.changeLanguage('ar');
    setup();
    mount(<ToothPlanChart value={undefined} onChange={() => undefined} specialty="ortho" />);
    click(tooth('36'));
    const story = $('[data-tooth-story]', panel())!;
    expect(story.textContent).toContain('، ');
    expect(story.textContent).not.toContain(', ');
    unmount();
    await i18n.changeLanguage('en');
    setup();
    mount(<ToothPlanChart value={undefined} onChange={() => undefined} specialty="ortho" />);
    click(tooth('36'));
    expect($('[data-tooth-story]', panel())!.textContent).toContain('Found: Missing, Caries · deep');
  });

  it('has no way to mark a tooth finished from the pop-up while planning', () => {
    start('ortho', (c) => {
      c.widgets.teethPlan = { formatVersion: 1, teeth: { 36: { plan: ['crown.zirconia'] } } };
    });
    mount(<Host specialty="ortho" />);
    click(tooth('36'));
    expect($('[data-story-state]', panel())!.textContent).toContain('Planned');
    expect(button(/Mark finished|Not finished/, document.body)).toBeNull();
    expect($('[data-undo-by-hand]')).toBeNull();
    expect(plan()._state).toBeUndefined();
  });

  it('a tooth marked finished by hand (an older case) offers one quiet Undo at the bottom; it clears the word and the tooth reads Planned again; “not finished” shows nothing new', async () => {
    start('ortho', (c) => {
      c.widgets.teethPlan = { formatVersion: 1, teeth: { 36: { plan: ['crown.zirconia'] }, 46: { plan: ['crown'] } }, _state: { 36: 'done', 46: 'open' } };
    });
    mount(<Host specialty="ortho" />);
    click(tooth('46'));
    expect($('[data-undo-by-hand]')).toBeNull();
    expect(plan()._state).toEqual({ 36: 'done', 46: 'open' });
    click(tooth('36'));
    expect($('[data-story-state]', panel())!.textContent).toContain('Finished');
    const undo = $('[data-undo-by-hand]')!;
    expect(undo.textContent).toBe('Marked finished by hand · Undo');
    expect(panel().lastElementChild).toBe(undo.parentElement); // at the very bottom, on the row of Clear this tooth
    expect(undo.parentElement).toBe(button('Clear this tooth', panel())!.parentElement);
    const past = useEditor.getState().past.length;
    click(undo);
    await flush();
    expect(plan()._state).toEqual({ 46: 'open' });
    expect(useEditor.getState().past.length).toBe(past + 1); // one Undo takes it back
    expect($('[data-story-state]', panel())!.textContent).toContain('Planned');
    expect($('[data-undo-by-hand]')).toBeNull();
    expect(document.body.textContent).toContain('Tooth 36 is no longer marked finished');
    expect(plan().teeth['36'].plan).toEqual(['crown.zirconia']); // the plan itself is untouched
  });

  it('the Undo speaks for several teeth, in one update, and in Arabic', async () => {
    start('ortho', (c) => {
      c.widgets.teethPlan = { formatVersion: 1, teeth: { 36: { plan: ['crown'] }, 46: { plan: ['crown'] } }, _state: { 36: 'done', 46: 'done' } };
    });
    mount(<Host specialty="ortho" />);
    click(tooth('36'));
    ctrl('46');
    click($('[data-undo-by-hand]'));
    await flush();
    expect(plan()._state).toBeUndefined();
    expect(document.body.textContent).toContain('2 teeth are no longer marked finished');
    unmount();
    await i18n.changeLanguage('ar');
    start('ortho', (c) => {
      c.widgets.teethPlan = { formatVersion: 1, teeth: { 36: { plan: ['crown'] } }, _state: { 36: 'done' } };
    });
    mount(<Host specialty="ortho" />);
    click(tooth('36'));
    expect($('[data-undo-by-hand]')!.textContent).toBe('محدد كمكتمل يدويا · تراجع');
    click($('[data-undo-by-hand]'));
    await flush();
    expect(document.body.textContent).toContain('السن 36 لم يعد محددا كمكتمل');
  });

  it('Clear chart forgets a hand correction too', async () => {
    start('ortho', (c) => {
      c.widgets.teethPlan = { formatVersion: 1, teeth: { 36: { plan: ['crown.zirconia'] } }, _state: { 36: 'done' } };
    });
    mount(<Host specialty="ortho" />);
    click(tooth('36'));
    // The dentist's word is part of the chart: clearing the chart clears it.
    click(button('Clear chart')!);
    await flush();
    const confirm = [...document.querySelectorAll('[role="alertdialog"] button, [role="dialog"] button')].find((b) => /Clear/.test(b.textContent ?? '')) as HTMLButtonElement | undefined;
    if (confirm) click(confirm);
    await flush();
    expect(plan().teeth).toEqual({});
    expect(plan()._state).toBeUndefined();
  });

  it('marks a finished tooth with a tick and a tooth in progress with a dot, and says so in its name', () => {
    start('ortho', (c) => {
      c.widgets.teethPlan = { formatVersion: 1, teeth: { 36: { plan: ['crown'] }, 46: { plan: ['crown'] }, 16: { plan: ['crown'] } } };
      const slot = Object.keys(c.steps)[0] ?? '0';
      c.steps = { ...c.steps, [slot]: [{ text: 'Crown prep', hl: false }, { text: 'Crown fit', hl: false }] };
      let j = setStepTeeth(undefined, `p:${slot}`, 'Crown prep', ['36', '46']);
      j = setStepTeeth(j, `p:${slot}`, 'Crown fit', ['46']);
      j = cycleMark(j, `p:${slot}`, 'Crown prep', 1);
      c.journey = j;
    });
    mount(<Host specialty="ortho" />);
    // 36: its only step is done. 46: one of two done. 16: planned, no step.
    expect($('[data-tooth-badge]', tooth('36'))!.getAttribute('data-tooth-badge')).toBe('done');
    expect($('[data-tooth-badge]', tooth('46'))!.getAttribute('data-tooth-badge')).toBe('now');
    expect($('[data-tooth-badge]', tooth('16'))).toBeNull();
    expect(tooth('36').getAttribute('aria-label')).toBe('Tooth 36: planned crown, finished');
    expect(tooth('46').getAttribute('aria-label')).toBe('Tooth 46: planned crown, in progress');
    expect(tooth('16').getAttribute('aria-label')).toBe('Tooth 16: planned crown');
  });

  it('shows no story without an open case', () => {
    useEditor.setState({ c: null, past: [], future: [] });
    mount(<ToothPlanChart value={{ formatVersion: 1, teeth: { 16: { plan: ['crown'] } } }} onChange={() => undefined} specialty="ortho" />);
    click(tooth('16'));
    expect($('[data-tooth-story]')).toBeNull();
    expect(button('Remove Crown', panel())).toBeTruthy();
  });

  it('puts the map at the start and the controls, key, summary and chips at the end from lg, and never scrolls the page', () => {
    start();
    const into = vi.fn();
    const to = vi.fn();
    Element.prototype.scrollIntoView = into;
    window.scrollTo = to as unknown as typeof window.scrollTo;
    mount(<Host specialty="ortho" />);
    const map = $('[data-tooth-chart]')!;
    expect(map.parentElement!.className).toContain('lg:grid');
    expect(map.className).toContain('lg:col-start-1');
    expect($('[data-quick-select]')!.parentElement!.parentElement!.className).toContain('lg:col-start-2');
    click(tooth('16'));
    chooseIn('data-plan-item', document, 'extraction');
    click(button('Next tooth, 15')!);
    click(button('Done', popup()!));
    expect(into).not.toHaveBeenCalled();
    expect(to).not.toHaveBeenCalled();
    Element.prototype.scrollIntoView = () => undefined;
  });

  it('has no legend and no faded-marks sentence, with findings drawn or not', () => {
    start('ortho', (c) => {
      c.widgets.teeth = { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { 36: { status: ['missing'] } } };
    });
    mount(<Host specialty="ortho" />);
    expect(document.body.textContent).not.toContain('Faded: findings');
    expect(document.body.textContent).not.toContain('Legend');
    expect($('[data-plan-legend]')).toBeNull();
  });

  it('speaks Arabic: the hint, the quick-select buttons and the summary, with no raw keys and none of the removed sentences', async () => {
    await i18n.changeLanguage('ar');
    start('ortho', (c) => {
      c.widgets.teeth = { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { 36: { status: ['missing'] } } };
    });
    mount(<Host specialty="ortho" />);
    expect($('[data-quick-select]')!.getAttribute('aria-label')).toBe('تحديد الأسنان');
    expect($$('button', $('[data-quick-select]')!).map((b) => b.textContent)).toEqual(['الفم كامل', 'العلوية', 'السفلية', 'مسح']);
    expect(document.body.textContent).not.toContain('الباهت');
    click(tooth('16'));
    expect(popup()!.getAttribute('dir')).toBe('rtl');
    ctrl('26');
    expect(heading()).toBe('16, 26');
    click(quick('العلوية'));
    expect(heading()).toBe('الفك العلوي');
    expect($('.sr-only', $('[data-tooth-chart]')!)!.textContent).toBe('يمين المريض على يسارك.');
    const text = document.body.textContent!;
    expect(text).not.toMatch(/\{\{|toothPlan\.|widgets\.teeth|undefined/);
    expect(text).not.toContain('مرر جانبيا');
    expect(text).not.toContain('منقولة من مخطط الأسنان');
    await flush();
  });

  it('"Other" takes a short note that shows in the summary', () => {
    start();
    mount(<Host specialty="ortho" />);
    click(tooth('13'));
    const pop = panel();
    expect($('[data-tooth-note]', pop)).toBeNull();
    chooseIn('data-plan-item', pop, 'other');
    typeInto($('[data-tooth-note]', pop) as HTMLInputElement, 'wait for healing');
    expect(plan().teeth['13']).toEqual({ plan: ['other'], note: 'wait for healing' });
    expect($('[data-plan-summary]')!.textContent).toContain('13 (wait for healing)');
  });

  it('offers to copy the teeth the findings chart marks "Extraction planned", once', () => {
    start('ortho', (c) => {
      c.widgets.teeth = { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { 18: { status: ['extraction'] }, 28: { status: ['caries', 'extraction'] }, 36: { status: ['crown'] } } };
    });
    mount(<Host specialty="ortho" />);
    const copy = $<HTMLButtonElement>('[data-copy-extraction]')!;
    expect(copy.textContent).toContain('Copy teeth marked “Extraction planned”: 18, 28');
    click(copy);
    expect(plan().teeth['18'].plan).toEqual(['extraction']);
    expect(plan().teeth['28'].plan).toEqual(['extraction']);
    expect($('[data-copy-extraction]')).toBeNull();
  });

  it('shows the findings faded under the plan, and a tooth recorded as missing can still be planned (implant)', () => {
    start('implant', (c) => {
      c.widgets.teeth = { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { 36: { status: ['missing'] } } };
    });
    mount(<Host specialty="implant" />);
    expect(tooth('36').getAttribute('aria-label')).toBe('Tooth 36, today: missing');
    expect(tooth('36').querySelector('[data-layer="findings"][opacity]')).toBeTruthy(); // today's finding is drawn faded
    const before = tooth('36').querySelectorAll('path').length;
    click(tooth('36'));
    chooseIn('data-plan-item', panel(), 'implant');
    expect(plan().teeth['36'].plan).toEqual(['implant']);
    expect(tooth('36').getAttribute('aria-label')).toBe('Tooth 36, today: missing; planned implant');
    expect(tooth('36').querySelector('[data-layer="findings"][opacity]')).toBeTruthy(); // the finding stays, faded
    expect(tooth('36').querySelector('[data-layer="plan"]')).toBeTruthy();
    expect(tooth('36').querySelectorAll('path').length).toBeGreaterThan(before); // and the planned marks sit on top
  });

  it('follows the numbering system of the findings chart', () => {
    start('ortho', (c) => {
      c.widgets.teeth = { formatVersion: 1, system: 'Universal', dentition: 'permanent', teeth: {} };
    });
    mount(<Host specialty="ortho" />);
    expect($('text', tooth('18'))!.textContent).toBe('1');
    expect(tooth('18').getAttribute('aria-label')).toBe('Tooth 1 (FDI 18)');
    plant('18', 'extraction');
    expect($('[data-plan-summary]')!.textContent).toContain('1');
    expect(chip('Extraction: 1')).toBeTruthy();
  });

  it('keyboard: arrow keys move between teeth', () => {
    start();
    mount(<Host specialty="ortho" />);
    key(tooth('18'), 'ArrowRight');
    expect(document.activeElement).toBe(tooth('17'));
    key(tooth('17'), 'ArrowDown');
    expect(document.activeElement).toBe(tooth('47'));
  });
});

describe('plan chips', () => {
  it('offers "Extraction: 18, 28" for the specialty’s matching plan row and adds nothing by itself', () => {
    start('ortho');
    mount(<Host specialty="ortho" />);
    plant('28', 'extraction');
    plant('18', 'extraction');
    const strip = $('section[data-suggestions]')!;
    expect(strip.textContent).toContain('Extraction: 18, 28');
    expect(strip.textContent).toContain('Treatment · Extractions');
    expect(row('Extractions').values).toEqual([]);
    click(chip('Extraction: 18, 28'));
    expect(row('Extractions').values).toEqual(['Extraction: 18, 28']);
    expect(plan()._applied).toEqual({ extraction: 'Extraction: 18, 28' });
    expect(chip('Extraction: 18, 28').getAttribute('aria-pressed')).toBe('true');
    expect(row('Extractions').values).toHaveLength(1);
  });

  it('words a treatment planned on a group by its name ("Extraction: full mouth"), follows the teeth, and is never tooth by tooth', () => {
    start('ortho');
    mount(<Host specialty="ortho" />);
    click(quick('Full mouth'));
    chooseIn('data-plan-item', document, 'extraction');
    expect(chip('Extraction: full mouth')).toBeTruthy();
    click(chip('Extraction: full mouth'));
    expect(row('Extractions').values).toEqual(['Extraction: full mouth']);
    expect(plan()._applied).toEqual({ extraction: 'Extraction: full mouth' });
    // a tooth less: the same chip is replaced by the numbers, in place
    click(tooth('18'));
    click(button('Clear this tooth')!);
    expect(row('Extractions').values).toHaveLength(1);
    expect(row('Extractions').values[0]).toMatch(/^Extraction: 17, 16, 15/);
  });

  it('takes its chip out when tapped again: out of the row, forgotten by the chart, still on offer (un-added), and Undo restores all of it', () => {
    start('ortho');
    mount(<Host specialty="ortho" />);
    plant('28', 'extraction');
    plant('18', 'extraction');
    click(chip('Extraction: 18, 28'));
    expect(row('Extractions').values).toEqual(['Extraction: 18, 28']);
    const past = useEditor.getState().past.length;
    click(chip('Extraction: 18, 28')); // a second tap removes it
    expect(row('Extractions').values).toEqual([]);
    expect(useEditor.getState().past.length).toBe(past + 1); // ONE undo step
    expect(plan()._applied).toBeUndefined();
    expect(plan()._dismissed ?? []).toEqual([]); // un-added, not dismissed
    expect(Object.keys(plan().teeth).sort()).toEqual(['18', '28']); // the chart itself is untouched
    expect(document.body.textContent).toContain('Removed “Extraction: 18, 28” from Treatment · Extractions');
    // it is still on offer, un-added; a change of ANOTHER item does not put it back into the plan by itself
    expect($('section[data-suggestions]')!.textContent).not.toContain('dismissed');
    expect(chip('Extraction: 18, 28').getAttribute('aria-pressed')).toBe('false');
    plant('26', 'crown');
    expect(row('Extractions').values).toEqual([]);
    expect(chip('Extraction: 18, 28').getAttribute('aria-pressed')).toBe('false');
    // Undo twice (the crown planted after it, then the removal) brings back the chip and the chart's memory of it
    useEditor.getState().undo();
    useEditor.getState().undo();
    expect(row('Extractions').values).toEqual(['Extraction: 18, 28']);
    expect(plan()._applied).toEqual({ extraction: 'Extraction: 18, 28' });
  });

  it('a removed chip can be added again with the next tap', () => {
    start('ortho');
    mount(<Host specialty="ortho" />);
    plant('18', 'extraction');
    click(chip('Extraction: 18'));
    click(chip('Extraction: 18')); // removed
    expect(row('Extractions').values).toEqual([]);
    click(chip('Extraction: 18')); // added again
    expect(row('Extractions').values).toEqual(['Extraction: 18']);
    expect(plan()._applied).toEqual({ extraction: 'Extraction: 18' });
  });

  it('puts a chip with no matching row into a new row named after the treatment, and reuses that row afterwards', () => {
    start('endo');
    mount(<Host specialty="endo" />);
    plant('47', 'implant');
    expect($('section[data-suggestions]')!.textContent).toContain('new row “Implant”');
    const before = useEditor.getState().c!.plan.length;
    click(chip('Implant: 47'));
    const c = useEditor.getState().c!;
    expect(c.plan).toHaveLength(before + 1);
    expect(c.plan[c.plan.length - 1]).toMatchObject({ label: 'Implant', values: ['Implant: 47'] });
    plant('46', 'implant');
    const after = useEditor.getState().c!;
    expect(after.plan).toHaveLength(before + 1); // replaced by itself inside the same row (no second chip, no second row)
    expect(after.plan[after.plan.length - 1].values).toEqual(['Implant: 47, 46']);
  });

  it('replaces its chip when the teeth change, and moves the rationale with it, in one undoable update', () => {
    start('ortho');
    mount(<Host specialty="ortho" />);
    plant('18', 'extraction');
    click(chip('Extraction: 18'));
    useEditor.getState().update((d) => {
      d.justify[justifyKey('Extractions', 'Extraction: 18')] = 'Impacted, unfavourable position';
    });
    plant('28', 'extraction');
    const c = useEditor.getState().c!;
    expect(row('Extractions').values).toEqual(['Extraction: 18, 28']);
    expect(plan()._applied).toEqual({ extraction: 'Extraction: 18, 28' });
    expect(c.justify[justifyKey('Extractions', 'Extraction: 18, 28')]).toBe('Impacted, unfavourable position');
    expect(c.justify[justifyKey('Extractions', 'Extraction: 18')]).toBeUndefined();
    // Undo takes the tooth AND the chip back together
    useEditor.getState().undo();
    const back = useEditor.getState().c!;
    expect(row('Extractions').values).toEqual(['Extraction: 18']);
    expect(Object.keys(plan().teeth)).toEqual(['18']);
    expect(back.justify[justifyKey('Extractions', 'Extraction: 18')]).toBe('Impacted, unfavourable position');
  });

  it('removes its chip when nothing is planned for the item any more', () => {
    start('ortho');
    mount(<Host specialty="ortho" />);
    plant('18', 'extraction');
    click(chip('Extraction: 18'));
    click(tooth('18'));
    click(button('Clear this tooth', panel()));
    expect(row('Extractions').values).toEqual([]);
    expect(plan()._applied).toBeUndefined();
  });

  it('never touches a chip the dentist edited by hand, and offers the new one beside it', () => {
    start('ortho');
    mount(<Host specialty="ortho" />);
    plant('18', 'extraction');
    click(chip('Extraction: 18'));
    useEditor.getState().update((d) => {
      d.plan.find((r) => r.label === 'Extractions')!.values = ['Extraction: 18 (after the antibiotic course)'];
    });
    plant('28', 'extraction');
    expect(row('Extractions').values).toEqual(['Extraction: 18 (after the antibiotic course)']);
    expect(plan()._applied).toBeUndefined();
    expect(chip('Extraction: 18, 28').getAttribute('aria-pressed')).toBe('false');
  });

  it('does not offer a dismissed chip again until the teeth change', () => {
    start('ortho');
    mount(<Host specialty="ortho" />);
    plant('18', 'extraction');
    click($<HTMLButtonElement>('button[aria-label^="Dismiss suggestion"]')!);
    expect($('section[data-suggestions]')!.textContent).toContain('Show 1 dismissed');
    expect(chips().filter((b) => !b.closest('li')!.className.includes('opacity-60'))).toHaveLength(0);
    plant('26', 'crown'); // another item changes: the dismissed one stays dismissed
    expect(chips().some((b) => b.textContent!.includes('Extraction: 18') && !b.closest('li')!.className.includes('opacity-60'))).toBe(false);
    expect(chip('Crown: 26')).toBeTruthy();
    plant('28', 'extraction'); // its teeth changed: it is a new suggestion
    const fresh = chip('Extraction: 18, 28');
    expect(fresh.closest('li')!.className).not.toContain('opacity-60');
    expect(plan()._dismissed ?? []).not.toContain('plan|extractions|extraction: 18');
  });

  it('writes the chip in the language of the case (Arabic) and the chart stays left to right', async () => {
    await i18n.changeLanguage('ar');
    start('ortho', (c) => {
      c.output = { ...c.output, lang: 'ar' };
    });
    mount(<Host specialty="ortho" />);
    click(tooth('18'));
    chooseIn('data-plan-item', panel(), 'extraction');
    expect($('[data-plan-item="extraction"]', panel())!.textContent).toContain('خلع');
    expect(chips().map((b) => b.textContent).join(' ')).toContain('خلع: 18');
    expect($('[data-mouth-chart]')!.getAttribute('dir')).toBe('ltr');
    click(chips().find((b) => b.textContent!.includes('خلع: 18'))!);
    expect(row('Extractions').values).toEqual(['خلع: 18']);
    await flush();
  });
});

describe('planning chart: branches of an item', () => {
  const opt = (id: string, within: ParentNode) => $<HTMLButtonElement>(`[data-plan-item="${id}"]`, within)!;
  const phone = () => setMedia(() => false); // narrower than 640 px: the pop-up is a bottom sheet

  it('opens the kinds in the panel, plans one kind, and names it with its path on the tooth, and in the summary', () => {
    start();
    mount(<Host specialty="ortho" />);
    click(tooth('18'));
    const pop = panel();
    browseTo(pop, 'plan', 'extraction');
    click(opt('extraction', pop));
    expect($('nav', pop)!.textContent).toBe('Extraction');
    expect(button('Just Extraction', pop)).toBeTruthy();
    click(opt('extraction.surgical', pop));
    expect($$('nav li', pop).map((li) => li.textContent)).toEqual(['Extraction', 'Surgical']);
    click(opt('extraction.surgical.cyst', pop));
    expect(plan().teeth['18'].plan).toEqual(['extraction.surgical.cyst']);
    expect($('nav', pop)).toBeTruthy(); // the picker stays on the level
    expect(opt('extraction.surgical.cyst', pop).getAttribute('aria-pressed')).toBe('true');
    click($('[data-level-first]', pop));
    click($('[data-level-first]', pop));
    expect($('nav', pop)).toBeNull();
    expect(opt('extraction', pop).textContent).toContain('surgical · with cyst removal');
    expect(tooth('18').getAttribute('aria-label')).toBe('Tooth 18: planned extraction · surgical · with cyst removal');
    const r = $('[data-plan-summary-item="extraction.surgical.cyst"]')!;
    expect($$('span.block', r).map((x) => x.textContent)).toEqual(['Extraction', 'surgical · with cyst removal']); // the root in bold, the kind on its own line
    expect(button('Extraction · surgical · with cyst removal: 1 tooth, 18. Select this tooth')).toBeTruthy();
  });

  it('a kind replaces the item it belongs to on that tooth, and "Just <item>" replaces the kind', () => {
    start();
    mount(<Host specialty="ortho" />);
    plant('16', 'crown');
    click(tooth('16'));
    const pop = panel();
    browseTo(pop, 'plan', 'crown');
    click(opt('crown', pop));
    click(opt('crown.zirconia', pop));
    expect(plan().teeth['16'].plan).toEqual(['crown.zirconia']);
    click(button('Just Crown', pop)); // the root replaces the kind it already holds
    expect(plan().teeth['16'].plan).toEqual(['crown']);
  });

  it('offers a chip named by the path, in the plan row of the ROOT item, and keys what it added by the full option id', () => {
    start('ortho');
    mount(<Host specialty="ortho" />);
    click(tooth('28'));
    browseTo(panel(), 'plan', 'extraction');
    click(opt('extraction', panel()));
    click(opt('extraction.surgical', panel()));
    click(button('Just Surgical', panel()));
    click(tooth('28'));
    const strip = $('section[data-suggestions]')!;
    expect(strip.textContent).toContain('Extraction · surgical: 28');
    expect(strip.textContent).toContain('Treatment · Extractions');
    click(chip('Extraction · surgical: 28'));
    expect(row('Extractions').values).toEqual(['Extraction · surgical: 28']);
    expect(plan()._applied).toEqual({ 'extraction.surgical': 'Extraction · surgical: 28' });
    // another tooth gets the same kind: the chip is replaced in place
    plant('18', 'extraction');
    click(tooth('18'));
    browseTo(panel(), 'plan', 'extraction');
    click(opt('extraction', panel()));
    click(opt('extraction.surgical', panel()));
    click(button('Just Surgical', panel()));
    click(tooth('18'));
    expect(row('Extractions').values).toEqual(['Extraction · surgical: 18, 28']);
    expect(plan()._applied).toEqual({ 'extraction.surgical': 'Extraction · surgical: 18, 28' });
  });

  it('a chip of a kind is taken out by a second tap (full option id), forgotten by the chart, not dismissed', () => {
    start('ortho');
    mount(<Host specialty="ortho" />);
    click(tooth('28'));
    browseTo(panel(), 'plan', 'extraction');
    click(opt('extraction', panel()));
    click(opt('extraction.surgical', panel()));
    click(button('Just Surgical', panel()));
    click(tooth('28'));
    click(chip('Extraction · surgical: 28'));
    expect(plan()._applied).toEqual({ 'extraction.surgical': 'Extraction · surgical: 28' });
    click(chip('Extraction · surgical: 28')); // second tap
    expect(row('Extractions').values).toEqual([]);
    expect(plan()._applied).toBeUndefined();
    expect(plan()._dismissed ?? []).toEqual([]);
    expect(chip('Extraction · surgical: 28').getAttribute('aria-pressed')).toBe('false');
  });

  it('two kinds ticked on one tooth give two chips, each its own row entry', () => {
    start('ortho');
    mount(<Host specialty="ortho" />);
    click(tooth('18'));
    browseTo(panel(), 'plan', 'extraction');
    click(opt('extraction', panel()));
    click(opt('extraction.simple', panel()));
    click(opt('extraction.rootTip', panel()));
    click(tooth('18'));
    expect(plan().teeth['18'].plan).toEqual(['extraction.simple', 'extraction.rootTip']);
    click(chip('Extraction · simple: 18'));
    click(chip('Extraction · root tip: 18'));
    expect(row('Extractions').values).toEqual(['Extraction · simple: 18', 'Extraction · root tip: 18']);
    expect(Object.keys(plan()._applied!).sort()).toEqual(['extraction.rootTip', 'extraction.simple']);
  });

  it('unticking one kind and ticking another takes the old chip out and offers the new one', () => {
    start('ortho');
    mount(<Host specialty="ortho" />);
    click(tooth('18'));
    browseTo(panel(), 'plan', 'extraction');
    click(opt('extraction', panel()));
    click(opt('extraction.simple', panel()));
    click(tooth('18'));
    click(chip('Extraction · simple: 18'));
    expect(row('Extractions').values).toEqual(['Extraction · simple: 18']);
    click(tooth('18'));
    while ($('[data-picker-depth]:not([data-picker-depth="0"])', panel())) click($('[data-level-first]', panel())); // back to the first screen
    browseTo(panel(), 'plan', 'extraction');
    click(opt('extraction', panel()));
    click(opt('extraction.simple', panel())); // untick "simple"
    click(opt('extraction.rootTip', panel())); // tick "root tip", without leaving the level
    click(tooth('18'));
    expect(row('Extractions').values).toEqual([]); // the chip of the kind nobody has any more is gone
    expect(plan()._applied).toBeUndefined();
    expect(chip('Extraction · root tip: 18').disabled).toBe(false);
  });

  it('applies a kind to several teeth at once from the panel', () => {
    start();
    mount(<Host specialty="ortho" />);
    click(tooth('18'));
    ctrl('28');
    const region = panel();
    browseTo(region, 'plan', 'extraction');
    click($('[data-plan-item="extraction"]', region));
    click($('[data-plan-item="extraction.surgical"]', region));
    click($('[data-plan-item="extraction.surgical.bone"]', region));
    click($('[data-level-first]', region));
    click($('[data-level-first]', region));
    expect(plan().teeth['18'].plan).toEqual(['extraction.surgical.bone']);
    expect(plan().teeth['28'].plan).toEqual(['extraction.surgical.bone']);
    expect($('[data-plan-item="extraction"]', region)!.getAttribute('aria-pressed')).toBe('true');
    click($('[data-plan-item="extraction"]', region)); // all hold a kind: the chip opens its level, where "Just" asks for the root
    click($('[data-plan-item="extraction"]', region));
    expect(plan().teeth['18'].plan).toEqual(['extraction']);
  });

  it('on a phone the kinds open in the bottom sheet and Back returns to the list', () => {
    phone();
    start('implant');
    mount(<Host specialty="implant" />);
    click(tooth('36'));
    const sheet = panel();
    expect(sheet.closest('[role="dialog"]')).toBeTruthy();
    browseTo(sheet, 'plan', 'implant');
    click(opt('implant', sheet));
    click(opt('implant.sinusLift', sheet));
    expect($$('nav li', sheet).map((li) => li.textContent)).toEqual(['Implant', 'With sinus lift']);
    click(button('Back to the list', sheet));
    click(button('Back to the list', sheet));
    expect($('nav', sheet)).toBeNull();
    expect(opt('implant', sheet)).toBeTruthy();
    expect(Object.keys(plan().teeth)).toEqual([]);
  });

  it('copies the kind of "Extraction planned" when the plan has the same kind, else the item', () => {
    start('ortho', (c) => {
      c.widgets.teeth = { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { 18: { status: ['extraction.surgical.cyst'] }, 28: { status: ['extraction.retainedRoot'] }, 38: { status: ['extraction'] } } };
    });
    mount(<Host specialty="ortho" />);
    click($('[data-copy-extraction]'));
    expect(plan().teeth['18'].plan).toEqual(['extraction.surgical.cyst']);
    expect(plan().teeth['28'].plan).toEqual(['extraction']);
    expect(plan().teeth['38'].plan).toEqual(['extraction']);
    expect($('[data-copy-extraction]')).toBeNull();
  });

  it('shows the finding’s path faded under the plan on the tooth’s name', () => {
    start('ortho', (c) => {
      c.widgets.teeth = { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { 36: { status: ['caries.deep'] } } };
    });
    mount(<Host specialty="ortho" />);
    expect(tooth('36').getAttribute('aria-label')).toBe('Tooth 36, today: caries · deep');
  });

  it('keeps an option of the chart’s own (only a snapshot) readable and removable', () => {
    start('ortho', (c) => {
      c.widgets.teethPlan = { formatVersion: 1, teeth: { 16: { plan: ['u_plan0001'] } }, labels: { u_plan0001: { en: 'Splint', ar: 'جبيرة', mark: { badge: 'SP' } } } };
    });
    mount(<Host specialty="ortho" />);
    expect(tooth('16').getAttribute('aria-label')).toBe('Tooth 16: planned splint');
    expect($('[data-plan-summary]')!.textContent).toContain('Splint');
    expect($$('text', tooth('16')).map((x) => x.textContent)).toContain('SP');
    click(tooth('16'));
    click(opt('u_plan0001', panel()));
    expect(Object.keys(plan().teeth)).toEqual([]);
    expect(plan().labels).toBeUndefined();
  });
});

describe('planning chart summary', () => {
  it('lists each planned treatment as one row; a row selects its teeth and opens the pop-up; Clear chart still empties it', async () => {
    start();
    mount(<Host specialty="ortho" />);
    plant('16', 'crown');
    plant('26', 'crown');
    plant('18', 'extraction');
    const rows = $$('[data-plan-summary] > li');
    expect(rows).toHaveLength(2);
    expect($('[data-plan-summary]')!.className).toContain('divide-y');
    click(button('Crown: 2 teeth, 16, 26. Select these teeth'));
    expect(pressed()).toEqual(['16', '26']);
    expect(popup()).not.toBeNull();
    expect(heading()).toBe('16, 26');
    click(button('Clear chart')!);
    await flush();
    const confirm = button('Clear chart', $$('[role="dialog"]').find((d) => /Clear the whole/.test(d.textContent ?? ''))!);
    click(confirm!);
    await flush();
    expect(plan().teeth).toEqual({});
    expect($('[data-chart-summary]')).toBeNull();
  });
});

describe('planning chart: the first screen of the pop-up', () => {
  const withFindings = (teeth: Record<string, string[]>, specialty = 'endo') =>
    start(specialty, (c) => {
      c.widgets.teeth = { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: Object.fromEntries(Object.entries(teeth).map(([f, status]) => [f, { status }])) };
    });
  const block = (name: string) => $(`[data-block="${name}"]`, panel());
  const ids = (name: string) => $$('[data-plan-item]', block(name)!).map((b) => b.dataset.planItem);

  it('suggests, with the reason, what the findings on the tooth lead to; a tap plans exactly that option and the chip STAYS in place, ticked', () => {
    withFindings({ 16: ['caries.deep'] });
    mount(<Host specialty="endo" />);
    click(tooth('16'));
    expect(block('suggested')!.querySelector('h3')!.textContent).toBe('Suggested for this tooth');
    expect(ids('suggested')).toEqual(['rct', 'restoration']);
    expect($$('span.block', block('suggested')!).map((s) => s.textContent)).toEqual(['Caries · deep', 'Caries · deep']);
    const chip = $<HTMLButtonElement>('[data-plan-item="rct"]', panel())!;
    expect(chip.getAttribute('aria-pressed')).toBe('false');
    click(chip);
    expect(plan().teeth['16'].plan).toEqual(['rct']);
    expect(ids('suggested')).toEqual(['rct', 'restoration']); // the same index
    expect($('[data-plan-item="rct"]', panel())).toBe(chip); // the same element: not rebuilt under the finger
    expect(chip.getAttribute('aria-pressed')).toBe('true');
    expect(block('held')).toBeNull(); // no block appeared above
    click(chip); // a second tap takes it off, still in place
    expect(plan().teeth['16']).toBeUndefined();
    expect(ids('suggested')).toEqual(['rct', 'restoration']);
    expect(chip.getAttribute('aria-pressed')).toBe('false');
    expect(block('held')).toBeNull();
  });

  it('the story box keeps the same rows when the first treatment is planned, and a reopened pop-up lists the treatment under “On this tooth”', () => {
    withFindings({ 16: ['caries.deep'] });
    mount(<Host specialty="endo" />);
    click(tooth('16'));
    const story = () => $('[data-tooth-story]', panel())!;
    const rowsBefore = story().children.length;
    expect(story().textContent).toContain('Planned: Nothing planned yet');
    expect($('[data-story-state]', story())!.textContent).toBe('Not started');
    click($('[data-plan-item="rct"]', panel()));
    expect(story().textContent).toContain('Planned: Root canal');
    expect($('[data-story-state]', story())!.textContent).toBe('Planned');
    expect(story().children.length).toBe(rowsBefore); // words changed, no row came or went
    click($('[data-plan-item="rct"]', panel()));
    expect(story().children.length).toBe(rowsBefore);
    expect(story().textContent).toContain('Nothing planned yet');
    click($('[data-plan-item="rct"]', panel()));
    // Done closes the pop-up; opening it again starts afresh: the option is now listed under “On this tooth”
    click($('[data-popup-done]'));
    click(tooth('16'));
    expect(ids('held')).toEqual(['rct']);
    expect(ids('suggested')).toEqual(['restoration']);
    // moving to another tooth and back does the same
    click(tooth('26'));
    click(tooth('16'));
    expect(ids('held')).toEqual(['rct']);
  });

  it('writes the empty story and the new states in Arabic', async () => {
    await i18n.changeLanguage('ar');
    withFindings({ 16: ['caries.deep'] });
    mount(<Host specialty="endo" />);
    click(tooth('16'));
    const txt = $('[data-tooth-story]', panel())!.textContent!;
    expect(txt).toContain('المخطط: لم يخطط شيء بعد');
    expect(txt).toContain('لم يبدأ');
    expect(txt).not.toMatch(/\{\{|story\./);
  });

  it('suggests nothing for a tooth with nothing recorded', () => {
    withFindings({ 16: ['caries.deep'] });
    mount(<Host specialty="endo" />);
    click(tooth('26'));
    expect(block('suggested')).toBeNull();
    expect($('[data-block]', panel())).toBeNull();
  });

  it('missing leads to implant, bridge pontic, denture; a failed bridge part is offered as “New bridge” and plans the real id', () => {
    withFindings({ 46: ['missing'], 15: ['abutment.defective'] });
    mount(<Host specialty="prostho" />);
    click(tooth('46'));
    expect(ids('suggested')).toEqual(['implant', 'bridgePontic', 'denture']);
    click(tooth('15'));
    expect(ids('suggested')).toEqual(['bridgeAbutment']);
    expect($('[data-plan-item="bridgeAbutment"]', panel())!.textContent).toContain('New bridge');
    expect($('[data-plan-item="bridgeAbutment"]', panel())!.textContent).toContain('Bridge abutment · defective');
    click($('[data-plan-item="bridgeAbutment"]', panel()));
    expect(plan().teeth['15'].plan).toEqual(['bridgeAbutment']);
  });

  it('a bridge part that is not “New bridge” reads “Bridge · pontic”, in Arabic too, and still plans the real id', async () => {
    await i18n.changeLanguage('ar');
    withFindings({ 46: ['missing'] });
    mount(<Host specialty="prostho" />);
    click(tooth('46'));
    expect($('[data-plan-item="bridgePontic"]', panel())!.textContent).toContain('جسر · وسيط');
    unmount();
    await i18n.changeLanguage('en');
    mount(<Host specialty="prostho" />);
    click(tooth('46'));
    const chip = $('[data-plan-item="bridgePontic"]', panel())!;
    expect(chip.textContent).toContain('Bridge · pontic');
    expect(chip.textContent).not.toContain('Bridge pontic');
    expect(chip.textContent).not.toContain('New bridge');
    click(chip);
    expect(plan().teeth['46'].plan).toEqual(['bridgePontic']);
  });

  it('uses the matching kind for “Extraction planned”, and skips what the tooth already has planned', () => {
    withFindings({ 18: ['extraction.surgical.cyst'], 28: ['caries.deep'] });
    mount(<Host specialty="ortho" />);
    click(tooth('18'));
    expect(ids('suggested')).toEqual(['extraction.surgical.cyst']);
    expect($('[data-plan-item="extraction.surgical.cyst"]', panel())!.textContent).toContain('Extraction · surgical · with cyst');
    click($('[data-plan-item="extraction.surgical.cyst"]', panel()));
    expect(ids('suggested')).toEqual(['extraction.surgical.cyst']); // the tapped chip stays, ticked
    click(tooth('28'));
    plant('28', 'restoration.composite'); // a kind of a suggestion already planned
    expect(ids('suggested')).toEqual(['rct']);
  });

  it('for several teeth shows only what fits every one of them, and says “these teeth”', () => {
    withFindings({ 16: ['caries.deep'], 26: ['caries.dentine'], 36: ['fractured'] });
    mount(<Host specialty="endo" />);
    click(tooth('16'));
    ctrl('26');
    expect(block('suggested')!.querySelector('h3')!.textContent).toBe('Suggested for these teeth');
    expect(ids('suggested')).toEqual(['restoration']);
    click($('[data-plan-item="restoration"]', panel()));
    expect(plan().teeth['16'].plan).toEqual(['restoration']);
    expect(plan().teeth['26'].plan).toEqual(['restoration']);
    ctrl('36');
    expect(ids('suggested')).toEqual(['restoration']); // fractured also leads to a restoration
    unmount();
    withFindings({ 16: ['caries.deep'], 26: ['missing'] });
    mount(<Host specialty="endo" />);
    click(tooth('16'));
    ctrl('26');
    expect(block('suggested')).toBeNull();
  });

  it('“You use most” learns from the treatments planned, on its own counter, and never repeats the Suggested chips', async () => {
    withFindings({ 16: ['caries.deep'] });
    mount(<Host specialty="endo" />);
    plant('26', 'crown');
    plant('36', 'crown');
    chooseIn('data-plan-item', panel(), 'crown'); // taken off: not counted
    plant('46', 'whitening');
    for (let i = 0; i < 8; i++) await flush(10);
    click(tooth('16'));
    for (let i = 0; i < 8; i++) await flush(10);
    expect(ids('suggested')).toEqual(['rct', 'restoration']);
    expect(ids('used')).toEqual(['crown', 'whitening']);
    expect($('[data-block="used"] h3', panel())!.textContent).toBe('You use most');
    expect($$('[data-block="common"]', panel())).toHaveLength(0); // the findings chart’s block is not here
  });

  it('speaks Arabic: the title, the reason in Arabic, and “New bridge” in Arabic', async () => {
    await i18n.changeLanguage('ar');
    withFindings({ 16: ['caries.deep'], 15: ['abutment.defective'] });
    mount(<Host specialty="endo" />);
    click(tooth('16'));
    expect(block('suggested')!.querySelector('h3')!.textContent).toBe('مقترح لهذا السن');
    expect($$('span.block', block('suggested')!).map((s) => s.textContent)).toEqual(['تسوس · عميق', 'تسوس · عميق']);
    click(tooth('15'));
    expect($('[data-plan-item="bridgeAbutment"]', panel())!.textContent).toContain('جسر جديد');
    expect(searchBox(panel())!.getAttribute('placeholder')).toBe('ابحث عن علاج…');
    expect(text0()).not.toMatch(/\{\{|toothPlan\.|toothOptions\./);
  });

  it('on a phone the sheet shows the same blocks and its tiles are three across', () => {
    setMedia(() => false);
    withFindings({ 16: ['caries.deep'] });
    mount(<Host specialty="endo" />);
    click(tooth('16'));
    const sheet = $('[role="dialog"]')!;
    expect($('[data-block="suggested"]', sheet)).toBeTruthy();
    click(button('Browse all by specialty', sheet));
    expect($('[data-group-tile]', sheet)!.parentElement!.className).toContain('grid-cols-3');
    expect($$('[data-group-tile]', sheet)[0]!.dataset.groupTile).toBe('endo');
  });
});

describe('Plan → "Choose another treatment": only the pop-up', () => {
  it('opens ONE pop-up (the sheet, even on a wide screen) on the problem\'s teeth, with no arrows and no "Add teeth"; closing it tells the host', async () => {
    start();
    let closed = 0;
    mount(
      <PopupOnlyContext.Provider value={{ onClosed: () => void closed++ }}>
        <div hidden>
          <Host specialty="ortho" />
        </div>
      </PopupOnlyContext.Provider>,
    );
    act(() => askPlanChart(['13', '23'], { rowId: 'r1', keyboard: false }));
    await flush(300);
    expect(popup()).toBeNull(); // never the popover beside a map
    const sheets = $$('[role="dialog"][data-state="open"]');
    expect(sheets).toHaveLength(1);
    expect($('h2', sheets[0]!)!.textContent).toBe('13, 23');
    expect($('[data-tooth-walk]')).toBeNull();
    expect($('[data-add-more]')).toBeNull();
    expect(closed).toBe(0);
    click($('[data-popup-done]')!);
    await flush(300);
    expect($('[role="dialog"][data-state="open"]')).toBeNull();
    expect(closed).toBe(1);
  });
});
