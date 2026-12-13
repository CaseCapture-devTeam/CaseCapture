import { act, useState } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { deleteUserDb, kvDelete, kvSet, openUserDb } from '@/storage/db';
import { ToothChart } from '../ToothChart';
import { parseToothChart, type ToothChartData } from './model';
import { $, $$, button, chooseBySearch, click, flush, key, mount, setupDom, unmount } from '../ui.testkit';
import { resetUsageCache } from './usage';

let latest: ToothChartData | undefined;

function Harness({ initial }: { initial?: unknown }) {
  const [v, setV] = useState<unknown>(initial);
  latest = v ? parseToothChart(v) : undefined;
  return <ToothChart value={v} onChange={setV} specialty="endo" />;
}

const tooth = (fdi: string) => $<SVGGElement>(`[data-fdi="${fdi}"]`)!;
const pressed = () => $$<SVGGElement>('[data-fdi]').filter((g) => g.getAttribute('aria-pressed') === 'true').map((g) => g.dataset.fdi);
const popup = () => $('[data-tooth-popup]');
const sheet = () => $('[role="dialog"][data-state="open"]');
const heading = () => ($('[data-tooth-popup] h2') ?? $('[role="dialog"] h2'))?.textContent ?? null;
const panel = () => $('[data-chart-panel]')!;
const ctrl = (fdi: string) => act(() => void tooth(fdi).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true })));
const escape = () => act(() => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
const noMatch = (q: string) => ({ matches: false, media: q, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false });
const media = (match: (q: string) => boolean) => {
  window.matchMedia = ((q: string) => ({ ...noMatch(q), matches: match(q) })) as typeof window.matchMedia;
};
/** A mouse screen (popover, two columns) and a phone (bottom sheet). */
const wide = (q: string) => q.includes('min-width');
const phone = () => false;
/** A screen of this width in px: every `(min-width: Npx)` query up to it matches. */
const atWidth = (px: number) => (q: string) => {
  const m = /min-width:\s*(\d+)px/.exec(q);
  return !!m && px >= Number(m[1]);
};
/** Choose an option by name from the first screen of the picker: type it into the search field and tap the best match. */
const choose = (name: string, within: ParentNode = panel()) => chooseBySearch(within, name);
/** A press on something: the pointer goes down and the click follows (the popover decides on the click). */
const press = (el: Element) =>
  act(() => {
    el.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });

beforeAll(async () => {
  setupDom();
  await openUserDb('tooth-popup-test');
});
afterAll(() => deleteUserDb('tooth-popup-test'));
beforeEach(async () => {
  latest = undefined;
  media(wide);
  await kvSet('pref.toothNumbering', 'FDI');
  await kvDelete('teeth.usage.findings');
  await kvDelete('teeth.usage.plan');
  resetUsageCache();
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
});
afterEach(() => {
  unmount();
  media(() => false);
  document.documentElement.dir = 'ltr';
});

describe('the tooth pop-up on a mouse screen', () => {
  it('is a non-modal popover on the end side of the map, with the heading, the arrows and Done', () => {
    mount(<Harness />);
    click(tooth('16'));
    const pop = popup()!;
    expect(pop.getAttribute('role')).toBe('dialog');
    expect(pop.getAttribute('data-side')).toBe('right');
    expect(pop.getAttribute('data-align')).toBe('start');
    expect(pop.className).toContain('w-[min(92vw,400px)]');
    expect(pop.className).toContain('max-h-[var(--radix-popover-content-available-height)]');
    expect($('h2', pop)!.textContent).toBe('Tooth 16');
    expect(button('Previous tooth, 17', pop)).toBeTruthy();
    expect(button('Next tooth, 15', pop)).toBeTruthy();
    expect(button('Add more teeth', pop)).toBeTruthy();
    expect(button('Done', pop)).toBeTruthy();
    // non-modal: the page behind is neither hidden from nor locked for the keyboard and the mouse
    expect($('[data-mouth-chart]')!.closest('[aria-hidden="true"]')).toBeNull();
    expect(document.body.style.pointerEvents).not.toBe('none');
  });

  it('opens on the left in a right-to-left page, over the end column, while the map stays left to right', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    mount(<Harness />);
    click(tooth('16'));
    expect(popup()!.getAttribute('data-side')).toBe('left');
    expect(popup()!.getAttribute('dir')).toBe('rtl');
    expect($('[data-mouth-chart]')!.getAttribute('dir')).toBe('ltr');
    // the arrows are not mirrored: the map is not, either
    expect($('[data-tooth-walk]')!.getAttribute('dir')).toBe('ltr');
    expect(button('السن السابق، 17', popup()!)).toBeTruthy();
    expect(button('السن التالي، 15', popup()!)).toBeTruthy();
  });

  it('is a popover at 1280 px, where the page has its two columns', () => {
    media(atWidth(1280));
    mount(<Harness />);
    click(tooth('16'));
    expect(popup()!.getAttribute('data-side')).toBe('right');
    expect($('[data-tooth-sheet]')).toBeNull();
  });

  it('the arrows walk along the arch in viewer order and wrap round within it', () => {
    mount(<Harness />);
    click(tooth('16'));
    click(button('Next tooth, 15')!);
    expect(heading()).toBe('Tooth 15');
    expect(pressed()).toEqual(['15']);
    click(button('Previous tooth, 16')!);
    click(button('Previous tooth, 17')!);
    click(button('Previous tooth, 18')!);
    expect(heading()).toBe('Tooth 18');
    // the end of the arch wraps to the other end of the SAME arch
    expect(button('Previous tooth, 28')).toBeTruthy();
    click(button('Previous tooth, 28')!);
    expect(heading()).toBe('Tooth 28');
    click(button('Next tooth, 18')!);
    expect(pressed()).toEqual(['18']);
    // the lower arch is its own row
    click(tooth('38'));
    expect(button('Next tooth, 48')).toBeTruthy();
    expect(popup()).not.toBeNull(); // the pop-up stayed open all along
  });

  it('keeps what was chosen for each tooth when walking, and has no arrows for several teeth', () => {
    mount(<Harness />);
    click(tooth('16'));
    choose('Caries');
    click(button('Next tooth, 15')!);
    expect(latest!.teeth['16'].status).toEqual(['caries']);
    expect(latest!.teeth['15']).toBeUndefined();
    ctrl('16');
    expect(heading()).toBe('16, 15');
    expect($('[data-tooth-walk]')).toBeNull();
  });

  it('Same as last: offers the option applied last, until the selected teeth hold it; a tap ticks it in place and a second tap takes it off', () => {
    mount(<Harness />);
    click(tooth('16'));
    expect($('[data-same-as-last]')).toBeNull(); // nothing was applied yet
    choose('Crown');
    expect($('[data-same-as-last]')).toBeNull(); // the tooth already holds it
    click(tooth('26'));
    const chip = $('[data-same-as-last]')!;
    expect(chip.textContent).toBe('Same as last: Crown');
    expect(chip.getAttribute('aria-pressed')).toBe('false');
    expect($('svg', chip)).toBeTruthy(); // with its swatch
    click(chip);
    expect(latest!.teeth['26'].status).toEqual(['crown']);
    expect($('[data-same-as-last]')).toBe(chip); // it did not move or vanish under the finger
    expect(chip.getAttribute('aria-pressed')).toBe('true');
    click(chip);
    expect(latest!.teeth['26']).toBeUndefined();
    expect($('[data-same-as-last]')).toBe(chip);
    expect(chip.getAttribute('aria-pressed')).toBe('false');
    // several teeth: shown while not ALL of them hold it
    click(tooth('36'));
    ctrl('26');
    expect($('[data-same-as-last]')!.textContent).toBe('Same as last: Crown');
    click($('[data-same-as-last]'));
    expect(latest!.teeth['36'].status).toEqual(['crown']);
    expect(latest!.teeth['26'].status).toEqual(['crown']);
  });

  it('Same as last: taking an option off does not make it the last one, and a new chart starts without one', () => {
    mount(<Harness initial={{ teeth: { 16: { status: ['caries'] } } }} />);
    click(tooth('16'));
    choose('Caries'); // takes it off
    click(tooth('26'));
    expect($('[data-same-as-last]')).toBeNull();
    choose('Crown');
    click(tooth('36'));
    expect($('[data-same-as-last]')!.textContent).toBe('Same as last: Crown');
  });

  it('Add more teeth: the popover stays open, shows a hint, and the next taps add or take out teeth until Done', () => {
    mount(<Harness />);
    click(tooth('16'));
    click(button('Add more teeth', popup()!)!);
    const hint = $('[data-add-hint]')!;
    expect(hint.textContent).toContain('Tap more teeth to add them');
    expect(button('Done', hint)).toBeTruthy();
    expect(popup()).not.toBeNull();
    expect(button('Add more teeth')).toBeNull(); // the footer gives way to the hint
    click(tooth('26'));
    click(tooth('36'));
    expect(pressed()).toEqual(['16', '26', '36']);
    expect(heading()).toBe('16, 26, 36');
    click(tooth('26')); // taking out
    expect(pressed()).toEqual(['16', '36']);
    click(button('Done', hint)!);
    expect($('[data-add-hint]')).toBeNull();
    expect(button('Add more teeth', popup()!)).toBeTruthy();
    expect(popup()).not.toBeNull();
    // after Done a plain tap selects one tooth again
    click(tooth('46'));
    expect(pressed()).toEqual(['46']);
  });

  it('Add more teeth: taking out the last tooth closes the pop-up', () => {
    mount(<Harness />);
    click(tooth('16'));
    click(button('Add more teeth', popup()!)!);
    click(tooth('16'));
    expect(pressed()).toEqual([]);
    expect(popup()).toBeNull();
    click(tooth('26')); // and a plain tap works as usual again
    expect(heading()).toBe('Tooth 26');
    expect($('[data-add-hint]')).toBeNull();
  });

  it('a quarter button opens the pop-up on its eight teeth, and a choice applies to all of them', () => {
    mount(<Harness />);
    click($('[data-quadrant="LR"]'));
    expect(pressed()).toEqual(['48', '47', '46', '45', '44', '43', '42', '41']);
    expect(heading()).toBe('Lower right'); // a whole quarter is named by its words
    choose('Missing');
    expect(Object.keys(latest!.teeth).sort()).toEqual(['41', '42', '43', '44', '45', '46', '47', '48']);
    expect(Object.values(latest!.teeth).every((x) => x.status.join() === 'missing')).toBe(true);
    // pressed again: clears the selection and closes
    click($('[data-quadrant="LR"]'));
    expect(pressed()).toEqual([]);
    expect(popup()).toBeNull();
  });

  it('a tap on another tooth, or on a quarter button, never closes the popover; a tap elsewhere does, and the teeth stay selected', async () => {
    mount(<Harness />);
    click(tooth('16'));
    await flush(); // the popover starts listening a moment after it opens
    press(tooth('26'));
    await flush();
    expect(popup()).not.toBeNull();
    expect(pressed()).toEqual(['26']);
    press($('[data-quadrant="UL"]')!);
    expect(popup()).not.toBeNull();
    press(document.body);
    await flush();
    expect(popup()).toBeNull();
    expect(pressed()).toHaveLength(8); // the quarter chosen last stays selected
  });

  it('Escape closes it and puts the keyboard back on the tooth, even when the focus was inside', async () => {
    mount(<Harness />);
    act(() => void tooth('16').focus());
    key(tooth('16'), 'Enter');
    expect(document.activeElement).toBe($('h2', popup()!)); // opened with the keyboard: the focus moves in
    escape();
    await flush();
    expect(popup()).toBeNull();
    expect(document.activeElement).toBe(tooth('16'));
    expect(pressed()).toEqual(['16']);
  });

  it('keeps the story of the tooth and the note field of "other" inside the pop-up', () => {
    mount(<Harness initial={{ teeth: { 16: { status: ['other'], note: 'cracked cusp' } } }} />);
    click(tooth('16'));
    expect(($('[data-tooth-note]', panel()) as HTMLInputElement).value).toBe('cracked cusp');
    expect(button('Clear this tooth', panel())).toBeTruthy();
  });
});

describe('the tooth pop-up on a tablet', () => {
  it('is the bottom sheet at 820 px (one column page), centred and at most 640 px wide, with the arrows and the choices working', async () => {
    media(atWidth(820));
    mount(<Harness />);
    click(tooth('16'));
    expect(popup()).toBeNull();
    const dlg = sheet()!;
    expect(dlg.className).toContain('rounded-t-2xl');
    expect(dlg.className).toContain('bottom-0');
    expect(dlg.className).toContain('mx-auto');
    expect(dlg.className).toContain('sm:max-w-[640px]');
    expect(dlg.className).not.toContain('sm:top-1/2');
    expect($('h2', dlg)!.textContent).toBe('Tooth 16');
    choose('Crown', dlg);
    expect(latest!.teeth['16'].status).toEqual(['crown']);
    click(button('Next tooth, 15', dlg)!);
    expect($('h2', dlg)!.textContent).toBe('Tooth 15');
    click(button('Add more teeth', dlg)!);
    await flush(600);
    expect(sheet()).toBeNull();
    expect($('[data-add-bar]')).toBeTruthy();
    click(tooth('14'));
    click($('[data-add-done]'));
    await flush(600);
    expect($('h2', sheet()!)!.textContent).toBe('15, 14');
    escape();
    await flush(600);
    expect(sheet()).toBeNull();
    expect(document.activeElement).toBe(tooth('14'));
  });

  it('is the full-width bottom sheet at 390 px', () => {
    media(atWidth(390));
    mount(<Harness />);
    click(tooth('16'));
    expect(popup()).toBeNull();
    expect(sheet()!.className).toContain('w-full');
  });
});

describe('the tooth pop-up on a phone', () => {
  it('is a bottom sheet (the app’s dialog) that scrolls inside itself, titled with the heading', async () => {
    media(phone);
    mount(<Harness />);
    click(tooth('16'));
    expect(popup()).toBeNull();
    const dlg = sheet()!;
    expect(dlg.className).toContain('max-h-[75dvh]');
    expect(dlg.className).toContain('rounded-t-2xl');
    expect($('h2', dlg)!.textContent).toBe('Tooth 16');
    expect(dlg.getAttribute('aria-labelledby')).toBe($('h2', dlg)!.id);
    expect(dlg.getAttribute('aria-describedby')).toBeTruthy();
    expect(document.getElementById(dlg.getAttribute('aria-describedby')!)!.textContent).toBe('Choose options for the selected teeth. The chart behind updates as you choose.');
    expect(button('Next tooth, 15', dlg)).toBeTruthy();
    expect(button('Add more teeth', dlg)).toBeTruthy();
    expect($('[class*="overflow-y-auto"]', dlg)).toBeTruthy();
    choose('Crown', dlg);
    expect(latest!.teeth['16'].status).toEqual(['crown']);
    expect(sheet()).toBe(dlg); // the sheet stays open
    click(button('Next tooth, 15', dlg)!);
    expect($('h2', dlg)!.textContent).toBe('Tooth 15');
    click(button('Done', dlg)!);
    await flush(600);
    expect(sheet()).toBeNull();
    expect(pressed()).toEqual(['15']);
  });

  it('Escape closes the sheet and gives the focus back to the tooth', async () => {
    media(phone);
    mount(<Harness />);
    act(() => void tooth('26').focus());
    click(tooth('26'));
    escape();
    await flush(600);
    expect(sheet()).toBeNull();
    expect(document.activeElement).toBe(tooth('26'));
    expect(pressed()).toEqual(['26']);
  });

  it('Add more teeth: the sheet folds into a slim bar, taps toggle teeth, and Done reopens the sheet for all of them', async () => {
    media(phone);
    mount(<Harness />);
    click(tooth('16'));
    click(button('Add more teeth', sheet()!)!);
    await flush(600);
    expect(sheet()).toBeNull();
    const bar = $('[data-add-bar]')!;
    expect(bar.getAttribute('role')).toBe('region');
    expect(bar.getAttribute('aria-label')).toBe('Adding teeth');
    expect(bar.textContent).toContain('16');
    expect(bar.textContent).toContain('Tap more teeth');
    expect(bar.className).toContain('fixed');
    expect(bar.className).toContain('bottom-0');
    click(tooth('26'));
    click(tooth('36'));
    click(tooth('26')); // taking one out
    expect(pressed()).toEqual(['16', '36']);
    expect($('[data-add-bar]')!.textContent).toContain('16, 36');
    expect(button('Done', bar)).toBeTruthy();
    click(button('Done', bar)!);
    await flush();
    expect($('[data-add-bar]')).toBeNull();
    expect(sheet()).not.toBeNull();
    expect(heading()).toBe('16, 36');
    choose('Missing', sheet()!);
    expect(Object.keys(latest!.teeth).sort()).toEqual(['16', '36']);
  });

  it('Add more teeth: Escape ends it and clears, like the closed pop-up', async () => {
    media(phone);
    mount(<Harness />);
    click(tooth('16'));
    click(button('Add more teeth', sheet()!)!);
    await flush(600);
    escape();
    expect($('[data-add-bar]')).toBeNull();
    expect(pressed()).toEqual([]);
  });

  it('a long selection is named briefly in the bar', async () => {
    media(phone);
    mount(<Harness />);
    click($('[data-quick="upper"]'));
    click(button('Add more teeth', sheet()!)!);
    await flush(600);
    expect($('[data-add-bar]')!.textContent).toContain('18, 17, 16, 15 +12');
  });
});

describe('the tooth pop-up: the levels of the picker take Escape before it closes', () => {
  const depthOf = () => $('[data-picker-depth]', panel())!.getAttribute('data-picker-depth');
  const search = () => $<HTMLInputElement>('[data-option-search]', panel())!;

  it('popover: a typed search is cleared by Escape, which leaves the pop-up open; the second Escape closes it', () => {
    mount(<Harness />);
    click(tooth('16'));
    const field = search();
    act(() => void field.focus());
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      set.call(field, 'cro');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect($('[role="listbox"]', panel())).toBeTruthy();
    escape();
    expect(search().value).toBe('');
    expect($('[role="listbox"]', panel())).toBeNull();
    expect(popup()).not.toBeNull();
    escape();
    expect(popup()).toBeNull();
  });

  it('popover: Browse, a tile, an item with kinds; Escape walks back through every level before the pop-up closes', () => {
    mount(<Harness />);
    click(tooth('16'));
    click(button('Browse all by specialty', panel()));
    expect(depthOf()).toBe('1');
    click($('[data-group-tile="resto"]', panel()));
    expect(depthOf()).toBe('2');
    click($('[data-option="caries"]', panel()));
    expect(depthOf()).toBe('3');
    for (const d of ['2', '1', '0']) {
      escape();
      expect(depthOf()).toBe(d);
      expect(popup()).not.toBeNull();
    }
    escape();
    expect(popup()).toBeNull();
    expect(pressed()).toEqual(['16']);
  });

  it('sheet on a phone: the same levels, and Escape closes the sheet only from the first screen', async () => {
    media(phone);
    mount(<Harness />);
    click(tooth('16'));
    const dlg = sheet()!;
    click(button('Browse all by specialty', dlg));
    click($('[data-group-tile="endo"]', dlg));
    expect($('[data-picker-depth]', dlg)!.getAttribute('data-picker-depth')).toBe('2');
    escape();
    expect($('[data-picker-depth]', dlg)!.getAttribute('data-picker-depth')).toBe('1');
    expect(sheet()).toBe(dlg);
    escape();
    expect($('[data-picker-depth]', dlg)!.getAttribute('data-picker-depth')).toBe('0');
    escape();
    await flush(600);
    expect(sheet()).toBeNull();
  });

  it('the body of the pop-up scrolls inside itself and the pop-up is never taller than the room it has', () => {
    mount(<Harness />);
    click(tooth('16'));
    expect($('[data-tooth-popup-body]')!.className).toContain('overflow-y-auto');
    expect($('[data-tooth-popup]')!.className).toContain('max-h-[var(--radix-popover-content-available-height)]');
    click(button('Browse all by specialty', panel()));
    expect($('[data-tooth-popup-body]')!.className).toContain('overflow-y-auto'); // the tiles live in the same scrolling body
  });
});

describe('new design: one small "Add teeth" chip on the title line', () => {
  beforeEach(() => sessionStorage.setItem('diagnoseProto', 'b'));
  afterEach(() => sessionStorage.removeItem('diagnoseProto'));
  const chips = () => $$('[data-add-more]');

  it('phone: the chip is in the title line (no row of its own), folds the sheet into the bar, and the teeth come back as one pop-up', async () => {
    media(phone);
    mount(<Harness />);
    click(tooth('16'));
    const dlg = sheet()!;
    expect(chips()).toHaveLength(1);
    expect($('h2', dlg)!.contains(chips()[0]!)).toBe(true);
    expect($('[data-tooth-sheet]', dlg)!.contains(chips()[0]!)).toBe(false);
    expect(chips()[0]!.getAttribute('aria-label')).toBe('Add more teeth');
    expect($('h2 [id]', dlg)!.textContent).toBe('Tooth 16');
    // the three "+ UL5 · + All four · + UR4" chips are gone
    expect($('[data-more]')).toBeNull();
    click(chips()[0]!);
    await flush(600);
    expect(sheet()).toBeNull();
    expect($('[data-add-bar]')!.parentElement).toBe(document.body);
    click(tooth('26'));
    click($('[data-add-done]'));
    await flush(600);
    expect($('h2 [id]', sheet()!)!.textContent).toBe('16, 26');
    expect(chips()).toHaveLength(1);
    expect(latest).toBeUndefined(); // adding teeth records nothing by itself
  });

  it('mouse screen: the chip sits beside the title; while adding it gives way to the hint, then comes back', () => {
    mount(<Harness />);
    click(tooth('16'));
    const head = $('[data-tooth-popup] h2')!;
    expect(head.textContent).toBe('Tooth 16');
    expect(chips()).toHaveLength(1);
    expect(head.parentElement!.contains(chips()[0]!)).toBe(true);
    click(chips()[0]!);
    expect(chips()).toHaveLength(0);
    expect($('[data-add-hint]')).toBeTruthy();
    click(tooth('26'));
    click($('[data-add-done]'));
    expect($('[data-tooth-popup] h2')!.textContent).toBe('16, 26');
    expect(chips()).toHaveLength(1);
  });

  it('a chart inside a dialog: the "Tap more teeth" bar is inside that dialog, where its Done can be pressed', async () => {
    mount(
      <div role="dialog" data-host-dialog>
        <Harness />
      </div>,
    );
    click(tooth('16'));
    expect(popup()).toBeNull(); // inside a dialog the pop-up is always the sheet
    click(chips()[0]!);
    await flush(600);
    const bar = $('[data-add-bar]')!;
    expect(bar.parentElement).toBe($('[data-host-dialog]'));
    expect(bar.className).toContain('absolute');
    expect(bar.className).not.toContain('fixed');
    click(tooth('26'));
    click($('[data-add-done]', bar));
    await flush(600);
    expect($('[data-add-bar]')).toBeNull();
    expect($('h2 [id]', sheet()!)!.textContent).toBe('16, 26');
  });
});

describe('new design: the quick picks are three arch icons in the corner of the chart', () => {
  beforeEach(() => sessionStorage.setItem('diagnoseProto', 'b'));
  afterEach(() => sessionStorage.removeItem('diagnoseProto'));

  it('Full mouth, Upper and Lower only, on the line of the Permanent | Primary chip: no front-6 picks, no Clear, no grey box', async () => {
    media(phone);
    mount(<Harness />);
    const head = $('[data-chart-head]')!;
    expect($('[data-tooth-chart]')!.contains(head)).toBe(true);
    expect($('[data-dentition-tabs]', head)).toBeTruthy();
    expect($$('[data-quick-select]')).toHaveLength(1);
    const picks = $$<HTMLButtonElement>('[data-quick-icons] button', head);
    expect(picks.map((b) => b.getAttribute('aria-label'))).toEqual(['Full mouth', 'Upper', 'Lower']);
    expect(picks.map((b) => b.querySelector('svg')!.getAttribute('data-arch-icon'))).toEqual(['whole', 'upper', 'lower']);
    expect($('[data-quick="clear"]')).toBeNull();
    expect($('[data-quick="upperFront"]')).toBeNull();

    // a pick chooses its teeth and opens one pop-up for them; the pressed one clears
    click(picks[1]!);
    await flush(600);
    expect(pressed()).toHaveLength(16);
    expect(picks[1]!.getAttribute('aria-pressed')).toBe('true');
    expect(sheet()).toBeTruthy();
    click(picks[1]!);
    await flush(600);
    expect(pressed()).toHaveLength(0);
    expect(sheet()).toBeNull();
    expect(picks.map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'false']);
  });

  it("today's design keeps its own row: the names and Clear", () => {
    sessionStorage.removeItem('diagnoseProto');
    mount(<Harness />);
    expect($('[data-chart-head]')).toBeNull();
    expect($$('[data-quick-select] button').map((b) => b.textContent)).toEqual(['Full mouth', 'Upper', 'Lower', 'Clear']);
  });
});
