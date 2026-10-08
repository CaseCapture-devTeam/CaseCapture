/**
 * Inside the tooth pop-up of both charts: (1) the note of "Other" sits right under the held "Other" chip and takes the keyboard when Other is
 * chosen; (2) "Add your own" makes an item of the dentist's (saved in their own list for every case) and puts it on the selected teeth.
 */
import { act, useState } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { deleteUserDb, kvDelete, kvGet, kvSet, openUserDb } from '@/storage/db';
import { ToothChart } from '../ToothChart';
import { ToothPlanChart } from '../ToothPlanChart';
import { addOwn, changeOwn, emptyMyToothOptions, MY_TOOTH_OPTIONS_KEY, MY_TOOTH_OPTION_LIMITS, type MyToothOptions } from '../toothOptionsConfig';
import { $, $$, button, chooseBySearch, click, flush, key, mount, searchBox, setupDom, typeInto, unmount } from '../ui.testkit';
import { parseToothChart, type ToothChartData } from './model';
import { parseToothPlan, type ToothPlanData } from './planModel';
import { useToothOptions } from './mine.store';
import { resetUsageCache } from './usage';

let latest: ToothChartData | undefined;

function Harness({ initial }: { initial?: unknown }) {
  const [v, setV] = useState<unknown>(initial);
  latest = v ? parseToothChart(v) : undefined;
  return <ToothChart value={v} onChange={setV} specialty="endo" />;
}

/** The planning chart reads and writes the open case, exactly as the Treatment plan step hosts it. */
function PlanHost() {
  const value = useEditor((s) => s.c?.widgets?.teethPlan);
  return <ToothPlanChart value={value} onChange={() => undefined} specialty="endo" />;
}
const startPlan = (teeth?: Record<string, unknown>) => {
  const c = blankCase(getSpecialty('endo'));
  if (teeth) c.widgets.teethPlan = { formatVersion: 1, teeth };
  useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved' });
};
const plan = (): ToothPlanData => parseToothPlan(useEditor.getState().c!.widgets.teethPlan);

const tooth = (fdi: string) => $<SVGGElement>(`[data-fdi="${fdi}"]`)!;
const ctrl = (fdi: string) => act(() => void tooth(fdi).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true })));
const panel = () => $('[data-chart-panel]')!;
const note = () => $<HTMLInputElement>('[data-tooth-note]', panel());
const escape = () => act(() => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
const noMatch = (q: string) => ({ matches: false, media: q, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false });
const media = (match: (q: string) => boolean) => {
  window.matchMedia = ((q: string) => ({ ...noMatch(q), matches: match(q) })) as typeof window.matchMedia;
};
const wide = (q: string) => q.includes('min-width');
const atWidth = (px: number) => (q: string) => {
  const m = /min-width:\s*(\d+)px/.exec(q);
  return !!m && px >= Number(m[1]);
};
const phone = () => false;
/** The modes the pop-up has: a popover (mouse, 1024 px and wider), a sheet on a tablet (820 px) and on a phone. */
const MODES: [string, (q: string) => boolean][] = [
  ['popover', wide],
  ['tablet sheet', atWidth(820)],
  ['phone sheet', phone],
];
const mine = () => useToothOptions.getState().mine;
const rootsOf = (side: 'findings' | 'plan') => mine()[side].filter((o) => !o.id.includes('.'));
const addBtn = () => $<HTMLButtonElement>('[data-add-own]', panel());
const form = () => $<HTMLFormElement>('[data-own-form]', panel());
const nameField = () => $<HTMLInputElement>('[data-own-name]', panel())!;
const badgeField = () => $<HTMLInputElement>('[data-own-badge]', panel())!;
const save = () => click($('[data-own-save]', panel()));
const depth = () => $('[data-picker-depth]', panel())!.getAttribute('data-picker-depth');
const problem = () => $('[data-own-problem]', panel())?.getAttribute('data-own-problem') ?? null;
const heldChips = () => $$('[data-held-chip]', panel()).map((b) => b.dataset.heldChip);
/** The own list with N finished active items (so the 40 limit can be reached). */
function mineWithMany(side: 'findings' | 'plan', n: number): MyToothOptions {
  let m = emptyMyToothOptions();
  for (let i = 0; i < n; i++) {
    const id = `u_lim${String(i).padStart(5, '0')}`;
    m = changeOwn(addOwn(m, side, id, 1_790_000_000_000 + i), side, id, { label: { en: `Item ${i}`, ar: `بند ${i}` } }, 1_790_000_000_000 + i);
  }
  return m;
}
const setMine = (m: MyToothOptions) => useToothOptions.setState({ ready: true, mine: m, save: 'idle', issues: [] });
/** Browse → the Other group. */
const openOtherGroup = () => {
  click($('[data-browse]', panel()));
  click($('[data-group-tile="other"]', panel()));
};

beforeAll(async () => {
  setupDom();
  await openUserDb('tooth-own-items-test');
});
afterAll(() => deleteUserDb('tooth-own-items-test'));
beforeEach(async () => {
  latest = undefined;
  media(wide);
  await kvSet('pref.toothNumbering', 'FDI');
  await kvDelete('teeth.usage.findings');
  await kvDelete('teeth.usage.plan');
  await kvDelete(MY_TOOTH_OPTIONS_KEY);
  resetUsageCache();
  setMine(emptyMyToothOptions());
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
});
afterEach(async () => {
  unmount();
  useToothOptions.getState().clear();
  useEditor.setState({ c: null, past: [], future: [] });
  media(() => false);
  document.documentElement.dir = 'ltr';
  Object.defineProperty(window.navigator, 'onLine', { value: true, configurable: true });
  vi.restoreAllMocks();
  Element.prototype.scrollIntoView = () => undefined;
});

describe.each(MODES)('the note of Other, in the %s', (_name, match) => {
  beforeEach(() => media(match));

  it('findings: choosing Other from the search puts the note field right under the held chip and the keyboard in it', () => {
    mount(<Harness />);
    click(tooth('26'));
    expect(note()).toBeNull();
    const reveal = vi.fn();
    Element.prototype.scrollIntoView = reveal;
    chooseBySearch(panel(), 'Other (note)');
    const chip = $('[data-held-chip="other"]', panel())!;
    const field = note()!;
    expect(chip.nextElementSibling).toBe(field.closest('[data-note-field]'));
    expect(document.activeElement).toBe(field);
    expect(reveal).toHaveBeenCalledWith({ block: 'nearest' }); // the field only, inside the scrolling body
    expect(reveal.mock.contexts[0]).toBe(field);
    // label and limit
    const slot = field.closest('[data-note-field]')!;
    expect(slot.textContent).toContain('Note');
    expect(slot.textContent).toContain('0/60');
    expect(slot.className).toContain('col-span-full');
    expect(field.maxLength).toBe(60);
    expect(field.className).toContain('h-11');
  });

  it('findings: typing saves, spaces included, and the counter follows', () => {
    mount(<Harness />);
    click(tooth('26'));
    chooseBySearch(panel(), 'Other (note)');
    for (const v of ['c', 'cr', 'crack', 'cracked', 'cracked ', 'cracked c', 'cracked cusp']) typeInto(note(), v);
    expect(note()!.value).toBe('cracked cusp');
    expect(latest!.teeth['26']).toEqual({ status: ['other'], note: 'cracked cusp' });
    expect(note()!.closest('[data-note-field]')!.textContent).toContain('12/60');
  });

  it('plan: the same, on the planning chart', () => {
    startPlan();
    mount(<PlanHost />);
    click(tooth('13'));
    chooseBySearch(panel(), 'Other (note)', 'other');
    const chip = $('[data-held-chip="other"]', panel())!;
    expect(chip.nextElementSibling).toBe(note()!.closest('[data-note-field]'));
    expect(document.activeElement).toBe(note());
    typeInto(note(), 'wait for healing');
    expect(plan().teeth['13']).toEqual({ plan: ['other'], note: 'wait for healing' });
    expect(note()!.placeholder).toBe('Short note, e.g. wait for healing');
  });

  it('a chip tapped in “You use most” stays exactly where it is (same element, same place) and the field opens under it', async () => {
    await kvSet('teeth.usage.findings', { other: 9, caries: 2 });
    resetUsageCache();
    mount(<Harness />);
    click(tooth('26'));
    await flush(20);
    const before = $('[data-block="used"] [data-option="other"]', panel())!;
    expect(before).toBeTruthy();
    const index = $$('[data-option]', panel()).indexOf(before);
    click(before);
    const after = $('[data-block="used"] [data-option="other"]', panel())!;
    expect(after).toBe(before);
    expect($$('[data-option]', panel()).indexOf(after)).toBe(index);
    expect(after.getAttribute('aria-pressed')).toBe('true');
    expect(after.nextElementSibling).toBe(note()!.closest('[data-note-field]'));
    expect($('[data-held-chip="other"]', panel())).toBeNull(); // it is not repeated under “On this tooth”
    expect(document.activeElement).toBe(note());
    // a second tap on the same chip takes Other off, in place, and the field goes with it
    click(after);
    expect(note()).toBeNull();
    expect($('[data-block="used"] [data-option="other"]', panel())).toBe(before);
  });

  it('Browse → Other lists “Other: write a note” first; choosing it opens the field under it and takes the keyboard', () => {
    mount(<Harness />);
    click(tooth('26'));
    openOtherGroup();
    const ids = $$('[data-option]', panel()).map((b) => b.dataset.option);
    expect(ids[0]).toBe('other');
    const chip = $('[data-option="other"]', panel())!;
    expect(chip.textContent).toBe('Other: write a note');
    click(chip);
    expect($('[data-option="other"]', panel())).toBe(chip);
    expect(chip.nextElementSibling).toBe(note()!.closest('[data-note-field]'));
    expect(document.activeElement).toBe(note());
    expect(depth()).toBe('2'); // still in the group
    typeInto(note(), 'abfraction');
    expect(latest!.teeth['26'].note).toBe('abfraction');
  });

  it('several teeth that all hold Other: one field writes the same note on each of them', () => {
    mount(<Harness initial={{ teeth: { 16: { status: ['other'], note: 'old' }, 26: { status: ['other'], note: 'old' }, 36: { status: ['caries'] } } }} />);
    click(tooth('16'));
    ctrl('26');
    expect($('[data-block="held"] h3', panel())!.textContent).toBe('On these teeth');
    expect(note()!.value).toBe('old');
    typeInto(note(), 'cracked cusp');
    expect(latest!.teeth['16'].note).toBe('cracked cusp');
    expect(latest!.teeth['26'].note).toBe('cracked cusp');
    expect(latest!.teeth['36']).toEqual({ status: ['caries'] });
    // Different notes: the field is empty and says so; typing replaces them all
    unmount();
    latest = undefined;
    mount(<Harness initial={{ teeth: { 16: { status: ['other'], note: 'a' }, 26: { status: ['other'], note: 'b' } } }} />);
    click(tooth('16'));
    ctrl('26');
    expect(note()!.value).toBe('');
    expect(note()!.closest('[data-note-field]')!.textContent).toContain('different notes');
    typeInto(note(), 'same');
    expect(latest!.teeth['16'].note).toBe('same');
    expect(latest!.teeth['26'].note).toBe('same');
  });

  it('several teeth where only some hold Other: no field until Other is chosen for all of them', () => {
    mount(<Harness initial={{ teeth: { 16: { status: ['other'], note: 'x' }, 26: { status: ['caries'] } } }} />);
    click(tooth('16'));
    ctrl('26');
    expect(note()).toBeNull();
    chooseBySearch(panel(), 'Other (note)');
    expect(note()).toBeTruthy();
    expect(document.activeElement).toBe(note());
  });

  it('“Same as last: Other” also takes the keyboard into the field', () => {
    mount(<Harness />);
    click(tooth('16'));
    chooseBySearch(panel(), 'Other (note)');
    typeInto(note(), 'first');
    click(tooth('26'));
    const same = $<HTMLButtonElement>('[data-same-as-last="other"]', panel())!;
    expect(same).toBeTruthy();
    click(same);
    expect(latest!.teeth['26'].status).toEqual(['other']);
    expect(document.activeElement).toBe(note());
  });

  it('Arabic: the label, the Browse name and the counter', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    mount(<Harness />);
    click(tooth('26'));
    openOtherGroup();
    expect($('[data-option="other"]', panel())!.textContent).toBe('أخرى: اكتب ملاحظة');
    click($('[data-option="other"]', panel()));
    const slot = note()!.closest('[data-note-field]')!;
    expect(slot.textContent).toContain('ملاحظة');
    expect(slot.textContent).toContain('0/60');
    expect($('bdi', slot)!.getAttribute('dir')).toBe('ltr');
    expect(document.body.textContent).not.toMatch(/\{\{|toothOptions\.|undefined/);
  });
});

describe('the note field and the keyboard', () => {
  it('keeps the field in view once the on-screen keyboard has opened (the visible area shrinks and settles)', async () => {
    media(atWidth(820));
    const listeners = new Set<() => void>();
    const vv = { height: 300, offsetTop: 0, addEventListener: (_: string, fn: () => void) => listeners.add(fn), removeEventListener: (_: string, fn: () => void) => listeners.delete(fn) };
    Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true });
    try {
      mount(<Harness />);
      click(tooth('26'));
      const reveal = vi.fn();
      Element.prototype.scrollIntoView = reveal;
      chooseBySearch(panel(), 'Other (note)');
      expect(reveal).toHaveBeenCalledWith({ block: 'nearest' });
      reveal.mockClear();
      // jsdom has no layout: the field's box is at 0,0; pretend the keyboard covers it
      vi.spyOn(note()!, 'getBoundingClientRect').mockReturnValue({ top: 400, bottom: 444, left: 0, right: 100, width: 100, height: 44, x: 0, y: 400, toJSON: () => ({}) });
      act(() => listeners.forEach((fn) => fn()));
      await flush(250);
      expect(reveal).toHaveBeenCalledWith({ block: 'center' });
    } finally {
      Object.defineProperty(window, 'visualViewport', { value: undefined, configurable: true });
    }
  });
});

describe.each(MODES)('Add your own, in the %s', (_name, match) => {
  beforeEach(() => media(match));

  it('is a quiet button beside “Browse all by specialty” that opens a form level; Back, Escape and Cancel go back, the keyboard returns to the button', () => {
    mount(<Harness />);
    click(tooth('16'));
    const add = addBtn()!;
    expect(add.textContent).toBe('Add your own');
    expect(add.parentElement).toBe(button('Browse all by specialty', panel())!.parentElement);
    expect(add.className).toContain('min-h-11');
    click(add);
    expect(depth()).toBe('1');
    expect(form()).toBeTruthy();
    expect(document.activeElement).toBe($('[data-level-first]', panel())); // the Back button
    expect(form()!.textContent).toContain('Saved to your own list for all your cases. You can edit it here or in My templates.');
    click(button('Back to the list', panel()));
    expect(depth()).toBe('0');
    expect(document.activeElement).toBe(addBtn());
    click(addBtn());
    escape();
    expect(depth()).toBe('0');
    expect(form()).toBeNull();
    expect(document.activeElement).toBe(addBtn());
    click(addBtn());
    click($('[data-own-cancel]', panel()));
    expect(depth()).toBe('0');
    expect(rootsOf('findings')).toHaveLength(0);
  });

  it('checks the draft: a name is needed, the letters must be 1 to 3 letters or digits; nothing is added until it is right', () => {
    mount(<Harness />);
    click(tooth('16'));
    click(addBtn());
    save();
    expect(problem()).toBe('name');
    expect($('[data-own-problem]', panel())!.textContent).toBe('Write a name (up to 60 characters).');
    expect(document.activeElement).toBe(nameField());
    typeInto(nameField(), 'Abfraction');
    expect(problem()).toBeNull();
    typeInto(badgeField(), '!!');
    save();
    expect(problem()).toBe('badge');
    expect(document.activeElement).toBe(badgeField());
    expect(rootsOf('findings')).toHaveLength(0);
    expect(latest).toBeUndefined();
  });

  it('says plainly when the limit of 40 is reached, and adds nothing', () => {
    setMine(mineWithMany('findings', MY_TOOTH_OPTION_LIMITS.active));
    mount(<Harness />);
    click(tooth('16'));
    click(addBtn());
    typeInto(nameField(), 'One too many');
    save();
    expect(problem()).toBe('limit');
    expect($('[data-own-problem]', panel())!.textContent).toBe('You already have 40 of your own here. Stop offering one in My templates to make room.');
    expect(rootsOf('findings')).toHaveLength(40);
    expect(depth()).toBe('1');
  });

  it('does not pretend to save while another item of the dentist’s in My templates is unfinished', () => {
    let m = addOwn(emptyMyToothOptions(), 'findings', 'u_blank001', 1_790_000_000_000);
    m = { ...m };
    setMine(m);
    mount(<Harness />);
    click(tooth('16'));
    click(addBtn());
    typeInto(nameField(), 'Wear facet');
    save();
    expect(problem()).toBe('blocked');
    expect(rootsOf('findings')).toHaveLength(1);
    expect(latest).toBeUndefined();
  });

  it('“Save and use” (letters): suggests the letters from the name, adds a root with that name in both languages, puts it on the tooth, and shows it chosen', async () => {
    mount(<Harness />);
    click(tooth('16'));
    click(addBtn());
    typeInto(nameField(), 'Cracked filling');
    expect(badgeField().value).toBe('CR');
    typeInto(nameField(), 'Wear facet');
    expect(badgeField().value).toBe('WE'); // still following the name
    typeInto(badgeField(), 'WF');
    typeInto(nameField(), 'Wear facet 2');
    expect(badgeField().value).toBe('WF'); // typed by the dentist: the name stops suggesting
    typeInto(nameField(), 'Wear facet');
    click($('[data-own-color="violet"]', panel()));
    expect($('[data-own-color="violet"]', panel())!.getAttribute('aria-checked')).toBe('true');
    expect($('[data-own-preview]', panel())!.textContent).toContain('Wear facet');
    save();
    const [added] = rootsOf('findings');
    expect(added).toMatchObject({ label: { en: 'Wear facet', ar: 'Wear facet' }, mark: { badge: 'WF', color: 'violet' } });
    expect(added!.id).toMatch(/^u_[a-z0-9]{8}$/);
    expect(latest!.teeth['16'].status).toEqual([added!.id]);
    expect(latest!.labels?.[added!.id]).toMatchObject({ en: 'Wear facet', mark: { badge: 'WF', color: 'violet' } });
    expect(depth()).toBe('0');
    expect(heldChips()).toEqual([added!.id]);
    expect($(`[data-held-chip="${added!.id}"]`, panel())!.textContent).toBe('WFWear facet'); // its letters (the picture) and its name
    expect($('[data-occlusal-swatch]', $(`[data-held-chip="${added!.id}"]`, panel())!)).toBeTruthy();
    // it is drawn on the tooth of the mouth chart, with its letters
    expect(tooth('16').textContent).toContain('WF');
    // the list is kept (and so travels with the library)
    await useToothOptions.getState().flush();
    expect(((await kvGet<MyToothOptions>(MY_TOOTH_OPTIONS_KEY, null as never)) as MyToothOptions).findings[0]!.id).toBe(added!.id);
  });

  it('“Save and use” (shape): one of the eight plain shapes in a chosen colour; it is found in search and in the Other group', async () => {
    mount(<Harness />);
    click(tooth('16'));
    click(addBtn());
    typeInto(nameField(), 'Bruxism sign');
    click(button('Shape', panel()));
    expect($$('[data-own-shape]', panel()).map((b) => b.dataset.ownShape)).toEqual(['dot', 'ring', 'square', 'diamond', 'triangle', 'bar', 'hatch', 'star']);
    for (const b of $$('[data-own-shape]', panel())) expect(b.className).toContain('min-h-11');
    click($('[data-own-shape="star"]', panel()));
    click($('[data-own-color="amber"]', panel()));
    save();
    const [added] = rootsOf('findings');
    expect(added!.mark).toEqual({ shape: 'star', color: 'amber' });
    expect(latest!.teeth['16'].status).toEqual([added!.id]);
    // remove it from the tooth, then find it again everywhere
    click($(`[data-held-chip="${added!.id}"]`, panel()));
    expect(latest!.teeth['16']).toBeUndefined();
    typeInto(searchBox(panel()), 'bruxism');
    expect($(`[data-result][data-option="${added!.id}"]`, panel())).toBeTruthy();
    typeInto(searchBox(panel()), '');
    openOtherGroup();
    expect($('[data-group-tile]', panel())).toBeNull();
    expect($('[data-block="own"] [data-option]', panel())!.dataset.option).toBe(added!.id);
    click($('[data-level-first]', panel()));
    expect($('[data-group-tile="other"]', panel())!.textContent).toContain('My own and other');
    await flush(20);
  });

  it('the Other group ends with a “My own” block (the dentist’s order, a pencil on each) and an “Add your own” tile; the group reads “My own and other”', () => {
    let m = emptyMyToothOptions();
    for (const [i, name] of ['Alpha', 'Beta'].entries()) {
      const id = `u_ord0000${i}`;
      m = changeOwn(addOwn(m, 'findings', id, 1_790_000_000_000 + i), 'findings', id, { label: { en: name, ar: name }, mark: { badge: name.slice(0, 2).toUpperCase() } }, 1_790_000_000_000 + i);
    }
    setMine(m);
    mount(<Harness />);
    click(tooth('16'));
    openOtherGroup();
    expect($('[data-picker-depth] [role="group"]', panel())!.getAttribute('aria-label')).toBe('Options in My own and other');
    expect($$('[data-block="own"] [data-option]', panel()).map((b) => b.dataset.option)).toEqual(['u_ord00000', 'u_ord00001']);
    const pencils = $$<HTMLButtonElement>('[data-own-edit]', panel());
    expect(pencils.map((p) => p.dataset.ownEdit)).toEqual(['u_ord00000', 'u_ord00001']);
    expect(pencils[0]!.getAttribute('aria-label')).toBe('Edit Alpha');
    expect(pencils[0]!.className).toContain('min-h-11');
    expect(pencils[0]!.className).toContain('w-11');
    // the last tile of the block makes another one
    const add = $<HTMLButtonElement>('[data-block="own"] [data-add-own]', panel())!;
    expect(add).toBe($$('[data-block="own"] button', panel()).at(-1));
    click(add);
    expect(form()).toBeTruthy();
    click($('[data-own-cancel]', panel()));
    expect(document.activeElement).toBe($('[data-block="own"] [data-add-own]', panel())); // back in the group, on the button that opened the form
  });

  it('the pencil changes the name, the icon and the colour; “Stop offering it” hides it but a tooth that holds it keeps showing and drawing it', () => {
    mount(<Harness />);
    click(tooth('16'));
    click(addBtn());
    typeInto(nameField(), 'Erosion');
    save();
    const [added] = rootsOf('findings');
    const id = added!.id;
    click(tooth('26')); // another tooth: nothing held
    openOtherGroup();
    click($(`[data-own-edit="${id}"]`, panel()));
    expect(nameField().value).toBe('Erosion');
    expect($('[data-own-save]', panel())!.textContent).toBe('Save');
    typeInto(nameField(), 'Acid erosion');
    click(button('Shape', panel()));
    click($('[data-own-shape="ring"]', panel()));
    click($('[data-own-color="green"]', panel()));
    save();
    expect(rootsOf('findings')[0]).toMatchObject({ id, label: { en: 'Acid erosion', ar: 'Acid erosion' }, mark: { shape: 'ring', color: 'green' } });
    expect(rootsOf('findings')).toHaveLength(1); // the same item, not a new one
    expect($(`[data-block="own"] [data-option="${id}"]`, panel())!.textContent).toBe('Acid erosion');
    expect(depth()).toBe('2'); // back in the group
    // stop offering it
    click($(`[data-own-edit="${id}"]`, panel()));
    click($('[data-own-retire]', panel()));
    expect(rootsOf('findings')[0]!.retired).toBe(true);
    expect($(`[data-block="own"] [data-option="${id}"]`, panel())).toBeNull();
    click($('[data-level-first]', panel()));
    click($('[data-level-first]', panel()));
    typeInto(searchBox(panel()), 'erosion');
    expect($(`[data-result][data-option="${id}"]`, panel())).toBeNull();
    // the first tooth still holds it, shows it and draws it
    click(tooth('16'));
    typeInto(searchBox(panel()), '');
    expect($(`[data-held-chip="${id}"]`, panel())).toBeTruthy();
    expect(tooth('16').getAttribute('aria-label')).toContain('acid erosion');
  });

  it('works offline: the item is added and kept on the device at once', async () => {
    Object.defineProperty(window.navigator, 'onLine', { value: false, configurable: true });
    mount(<Harness />);
    click(tooth('16'));
    click(addBtn());
    typeInto(nameField(), 'Offline item');
    save();
    const [added] = rootsOf('findings');
    expect(latest!.teeth['16'].status).toEqual([added!.id]);
    expect(await useToothOptions.getState().flush()).toBe(true);
    expect(((await kvGet<MyToothOptions>(MY_TOOTH_OPTIONS_KEY, null as never)) as MyToothOptions).findings.map((o) => o.label.en)).toEqual(['Offline item']);
  });

  it('applies the new item to every selected tooth', () => {
    mount(<Harness />);
    click(tooth('16'));
    ctrl('26');
    click(addBtn());
    typeInto(nameField(), 'Both');
    save();
    const [added] = rootsOf('findings');
    expect(latest!.teeth['16'].status).toEqual([added!.id]);
    expect(latest!.teeth['26'].status).toEqual([added!.id]);
  });

  it('planning chart: the item goes into the plan list of the dentist and onto the tooth', () => {
    startPlan();
    mount(<PlanHost />);
    click(tooth('13'));
    click(addBtn());
    typeInto(nameField(), 'Night guard');
    save();
    const [added] = rootsOf('plan');
    expect(added).toMatchObject({ label: { en: 'Night guard', ar: 'Night guard' }, mark: { badge: 'NI', color: 'cyan' } });
    expect(rootsOf('findings')).toHaveLength(0);
    expect(plan().teeth['13']).toEqual({ plan: [added!.id] });
    expect($(`[data-held-chip="${added!.id}"]`, panel())!.textContent).toBe('NINight guard');
  });

  it('Arabic: the form speaks Arabic, an Arabic name suggests Arabic letters, the group is “خياراتي وأخرى”', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    mount(<Harness />);
    click(tooth('16'));
    expect(addBtn()!.textContent).toBe('أضف خيارك الخاص');
    click(addBtn());
    expect(form()!.textContent).toContain('الاسم');
    expect(form()!.textContent).toContain('يُحفظ في قائمتك الخاصة');
    typeInto(nameField(), 'حشوة متشققة');
    expect(badgeField().value).toBe('حش');
    expect(badgeField().getAttribute('dir')).toBe('auto');
    save();
    const [added] = rootsOf('findings');
    expect(added).toMatchObject({ label: { en: 'حشوة متشققة', ar: 'حشوة متشققة' }, mark: { badge: 'حش' } });
    expect($(`[data-held-chip="${added!.id}"]`, panel())!.textContent).toBe('حشحشوة متشققة');
    openOtherGroup();
    expect($('[data-picker-depth] [role="group"]', panel())!.getAttribute('aria-label')).toBe('خيارات خياراتي وأخرى');
    expect(document.body.textContent).not.toMatch(/\{\{|toothOptions\.|undefined/);
  });
});

describe('Add your own: sizes and states', () => {
  it('every control of the form is at least 44 px (class checks), and the colours are six with names and a tick on the chosen one', () => {
    mount(<Harness />);
    click(tooth('16'));
    click(addBtn());
    const colours = $$<HTMLButtonElement>('[data-own-color]', panel());
    expect(colours.map((b) => b.dataset.ownColor)).toEqual(['red', 'amber', 'green', 'cyan', 'violet', 'slate']);
    for (const b of colours) {
      expect(b.className).toContain('min-h-11');
      expect(b.className).toContain('min-w-11');
      expect(b.getAttribute('aria-label')).toBeTruthy();
    }
    expect(colours.filter((b) => b.getAttribute('aria-checked') === 'true')).toHaveLength(1);
    expect($('svg', colours.find((b) => b.getAttribute('aria-checked') === 'true')!)).toBeTruthy(); // the tick: never colour alone
    expect($('svg', colours.find((b) => b.getAttribute('aria-checked') !== 'true')!)).toBeNull();
    for (const sel of ['[data-own-save]', '[data-own-cancel]', '[data-level-first]']) expect($(sel, panel())!.className).toContain('min-h-11');
    expect(nameField().className).toContain('h-11');
    expect(nameField().maxLength).toBe(60);
    // arrows move through the colours like a radio group
    key(colours[3]!, 'ArrowRight');
    expect($('[data-own-color="violet"]', panel())!.getAttribute('aria-checked')).toBe('true');
  });
});
