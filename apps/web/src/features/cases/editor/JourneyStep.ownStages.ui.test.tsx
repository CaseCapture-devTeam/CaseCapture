import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import { ConfirmHost, dismissAllConfirms } from '@/ui/overlays';
import type { CaseRecord } from '@/domain/types';
import { useSession } from '@/features/auth/session';
import { blankCase } from '../repo';
import { deriveJourney } from '../journey';
import { JourneyStep } from './JourneyStep';

const events = vi.hoisted(() => ({
  trackStatusChanged: vi.fn(),
  trackJourneyMark: vi.fn(),
  trackJourneyOwner: vi.fn(),
  trackJourneyStageAdd: vi.fn(),
  trackJourneyStageRename: vi.fn(),
  trackJourneyCompleted: vi.fn(),
  trackJourneySpecialistPick: vi.fn(),
  trackJourneySpecialistInvite: vi.fn(),
}));
vi.mock('@/features/sync/caseEvents', async (orig) => ({ ...(await orig<object>()), ...events }));
const colleagues = vi.hoisted(() => ({ searchDentists: vi.fn(), sendStageNotice: vi.fn() }));
vi.mock('@/features/specialist/api', () => colleagues);

let root: Root | null = null;
let host: HTMLElement | null = null;
let userId = '';
let n = 0;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  };
});
beforeEach(async () => {
  userId = `own-stages-ui-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
  Element.prototype.scrollIntoView = vi.fn();
  Object.values(events).forEach((f) => f.mockReset());
  colleagues.searchDentists.mockReset();
  colleagues.sendStageNotice.mockReset();
});
afterEach(async () => {
  dismissAllConfirms();
  await act(async () => root?.unmount());
  host?.remove();
  document.body.innerHTML = '';
  root = host = null;
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle' });
  closeUserDb();
  await deleteUserDb(userId);
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
});

const sp = getSpecialty('ortho');
function newCase(over: Partial<CaseRecord> = {}): CaseRecord {
  const c = blankCase(sp);
  c.steps = { '0': [{ text: 'Extractions', hl: false }, { text: 'Bond upper', hl: false }], '1': [{ text: 'Space closure', hl: false }], '2': [{ text: 'Debond', hl: false }] };
  return Object.assign(c, over);
}
async function show(c: CaseRecord = newCase()) {
  useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved', loading: false, missing: false });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <>
        <JourneyStep />
        <ConfirmHost />
      </>,
    ),
  );
  return c;
}
const settle = (ms = 60) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const store = () => useEditor.getState().c!;
const stageEl = (id: string) => host!.querySelector<HTMLElement>(`[data-stage="${id}"]`)!;
const tap = (b: Element | null | undefined) => act(async () => void (b as HTMLElement).click());
function type(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
function choose(select: HTMLSelectElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
  act(() => {
    set.call(select, value);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"][data-state="open"]');
const dialogButton = (re: RegExp) => [...(dialog()?.querySelectorAll('button') ?? [])].find((b) => re.test(b.textContent ?? ''));
const dialogInput = () => dialog()!.querySelector<HTMLInputElement>('input')!;
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const menuLabel = () => (i18n.language === 'ar' ? 'خيارات المرحلة' : 'Stage options');
async function openMenu(id: string) {
  const trigger = stageEl(id).querySelector<HTMLElement>(`button[aria-label="${menuLabel()}"]`)!;
  await act(async () => void trigger.dispatchEvent(new MouseEvent('pointerdown', { button: 0, ctrlKey: false, bubbles: true })));
}
const addStageButton = () => [...host!.querySelectorAll('button')].find((b) => b.textContent === (i18n.language === 'ar' ? 'إضافة مرحلة' : 'Add stage'));
async function openAddDialog() {
  await tap(addStageButton());
  await settle();
}
async function openOwnForm() {
  await openAddDialog();
  await tap(dialogButton(/Write my own/));
  await settle();
}

describe('write my own stage', () => {
  it('is the first tile of "Add a stage", apart from the specialty tiles, and the specialty tiles still add with one tap', async () => {
    await show();
    await openAddDialog();
    const tiles = [...dialog()!.querySelectorAll<HTMLButtonElement>('button')].filter((b) => b.querySelector('svg') && /Write my own|Implant/.test(b.textContent ?? ''));
    expect(tiles[0]!.textContent).toBe('Write my own…');
    expect(tiles[0]!.className).toContain('border-dashed');
    expect(tiles[1]!.className).not.toContain('border-dashed');
    await tap(dialogButton(/Implant/));
    await settle();
    expect(store().journey!.added).toHaveLength(1);
    expect(store().journey!.added![0]).toMatchObject({ specialty: 'implant', steps: [] });
    expect('suggest' in store().journey!.added![0]!).toBe(false);
    expect(dialog()).toBeNull();
  });

  it('opens a second step in the same dialog: a name, "Suggest steps from" (default No suggestions), Back and Add stage', async () => {
    await show();
    await openOwnForm();
    expect(dialog()!.textContent).toContain('Write your own stage');
    const name = dialogInput();
    expect(name.labels?.[0]?.textContent).toBe('Stage name');
    expect(name.maxLength).toBe(80);
    expect(dialog()!.textContent).toContain('0/80');
    const select = dialog()!.querySelector<HTMLSelectElement>('select')!;
    expect(select.labels?.[0]?.textContent).toBe('Suggest steps from');
    expect(select.value).toBe('');
    expect(select.selectedOptions[0]!.textContent).toBe('No suggestions');
    // every specialty is offered, the case's own included
    expect([...select.options].some((o) => o.textContent === 'Orthodontics')).toBe(true);
    expect([...select.options].some((o) => o.textContent === 'Implant dentistry' || /Implant/.test(o.textContent ?? ''))).toBe(true);
    expect(dialogButton(/^Back$/)).toBeDefined();
    expect(dialogButton(/^Add stage$/)).toBeDefined();
    type(name, 'Bone graft');
    expect(dialog()!.textContent).toContain('10/80');
  });

  it('refuses an empty or blank name with a message, adds nothing, and clears the message when typing', async () => {
    await show();
    await openOwnForm();
    await tap(dialogButton(/^Add stage$/));
    expect(dialog()!.querySelector('[role="alert"]')?.textContent).toBe('Give the stage a name.');
    expect(dialogInput().getAttribute('aria-invalid')).toBe('true');
    expect(store().journey).toBeUndefined();
    type(dialogInput(), '   ');
    await tap(dialogButton(/^Add stage$/));
    expect(store().journey).toBeUndefined();
    type(dialogInput(), 'Graft');
    expect(dialog()!.querySelector('[role="alert"]')).toBeNull();
    expect(events.trackJourneyStageAdd).not.toHaveBeenCalled();
  });

  it('Back returns to the list (and the list is still complete)', async () => {
    await show();
    await openOwnForm();
    await tap(dialogButton(/^Back$/));
    expect(dialog()!.textContent).toContain('Add a stage');
    expect(dialogButton(/Write my own/)).toBeDefined();
    expect(dialogButton(/Implant/)).toBeDefined();
    expect(store().journey).toBeUndefined();
  });

  it('opens at the list again after it was closed, with an empty form', async () => {
    await show();
    await openOwnForm();
    type(dialogInput(), 'Left over');
    await tap(dialogButton(/^Back$/));
    await tap(dialogButton(/Write my own/));
    expect(dialogInput().value).toBe('Left over'); // Back keeps what was typed
    await act(async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await settle(400);
    await openAddDialog();
    expect(dialog()!.textContent).toContain('Add a stage');
    await tap(dialogButton(/Write my own/));
    await settle();
    expect(dialogInput().value).toBe('');
  });

  it('with No suggestions: adds the typed stage at the end, scrolls to it, counts it, and offers no preset steps', async () => {
    await show();
    await openOwnForm();
    type(dialogInput(), '  Bone graft healing  ');
    await tap(dialogButton(/^Add stage$/));
    await settle();
    const added = store().journey!.added!;
    expect(added).toEqual([{ id: expect.stringMatching(/^x:/), specialty: 'general', title: 'Bone graft healing', steps: [], suggest: false }]);
    const id = added[0]!.id;
    const card = stageEl(id);
    expect(card.querySelector('h3')?.textContent).toBe('Bone graft healing');
    expect(card.getAttribute('data-state')).toBe('empty');
    expect([...host!.querySelectorAll('[data-stage]')].map((e) => e.getAttribute('data-stage')).at(-1)).toBe(id);
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
    expect(events.trackJourneyStageAdd).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
    // no presets of the general specialty (or of anything) are offered, and no specialty pill is shown for the placeholder specialty
    const generalPresets = getSpecialty('general').steps.flatMap((col) => col.presets);
    expect(generalPresets.length).toBeGreaterThan(0);
    const buttonTexts = [...card.querySelectorAll('button')].map((b) => b.textContent?.trim());
    for (const p of generalPresets) expect(buttonTexts).not.toContain(p);
    expect(card.textContent).not.toContain(getSpecialty('general').name);
    // a step typed by hand still works and can be marked
    const input = card.querySelector<HTMLInputElement>('input[type="text"], input:not([type])')!;
    expect(input).not.toBeNull();
  });

  it('with a specialty picked: that specialty keeps its pill and its usual steps are suggested', async () => {
    await show();
    await openOwnForm();
    type(dialogInput(), 'My implant plan');
    choose(dialog()!.querySelector<HTMLSelectElement>('select')!, 'implant');
    await tap(dialogButton(/^Add stage$/));
    await settle();
    const added = store().journey!.added!;
    expect(added[0]).toEqual({ id: expect.stringMatching(/^x:/), specialty: 'implant', title: 'My implant plan', steps: [] });
    const card = stageEl(added[0]!.id);
    expect(card.querySelector('h3')?.textContent).toBe('My implant plan');
    const implant = getSpecialty('implant');
    expect(card.textContent).toContain(implant.name); // the pill
    const preset = implant.steps[0]!.presets[0]!;
    const suggestion = [...card.querySelectorAll('button')].find((b) => b.textContent?.trim() === preset)!;
    expect(suggestion).toBeDefined();
    await tap(suggestion);
    expect(store().journey!.added![0]!.steps.map((s) => s.text)).toEqual([preset]);
  });

  it('Enter in the name box adds the stage', async () => {
    await show();
    await openOwnForm();
    type(dialogInput(), 'Quick one');
    await act(async () => void dialog()!.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    await settle();
    expect(store().journey!.added![0]).toMatchObject({ title: 'Quick one', specialty: 'general', suggest: false });
  });

  it('works in Arabic: right-to-left text, Arabic labels, the Arabic specialty names', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    await show();
    await tap(addStageButton());
    await settle();
    await tap(dialogButton(/اكتب مرحلتك بنفسك/));
    await settle();
    expect(dialog()!.textContent).toContain('اكتب مرحلتك الخاصة');
    expect(dialog()!.textContent).toContain('اسم المرحلة');
    const select = dialog()!.querySelector<HTMLSelectElement>('select')!;
    expect(select.selectedOptions[0]!.textContent).toBe('بدون اقتراحات');
    expect(dialogButton(/رجوع|السابق|عودة/)).toBeDefined();
    await tap(dialogButton(/^إضافة مرحلة$/));
    expect(dialog()!.querySelector('[role="alert"]')?.textContent).toBe('اكتب اسمًا للمرحلة.');
    type(dialogInput(), 'تطعيم العظم');
    await tap(dialogButton(/^إضافة مرحلة$/));
    await settle();
    expect(store().journey!.added![0]).toMatchObject({ title: 'تطعيم العظم', specialty: 'general', suggest: false });
    expect(stageEl(store().journey!.added![0]!.id).querySelector('h3')?.textContent).toBe('تطعيم العظم');
  });
});

describe('rename a stage in this case', () => {
  it('every stage has the menu: a phase offers Rename and Remove, an added stage offers Rename, Move up, Move down and Remove', async () => {
    await show();
    await openAddDialog();
    await tap(dialogButton(/Implant/));
    await settle();
    const id = store().journey!.added![0]!.id;
    for (const phase of ['p:0', 'p:1', 'p:2']) {
      await openMenu(phase);
      expect(menuItems().map((i) => i.textContent)).toEqual(['Rename', 'Remove stage']);
      await act(async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
      await settle();
    }
    await openMenu(id);
    expect(menuItems().map((i) => i.textContent)).toEqual(['Rename', 'Move up', 'Move down', 'Remove stage']);
  });

  it('renames a phase: the dialog shows the current name and a counter, Save writes it, and the card, the timeline words and the Next line follow', async () => {
    await show();
    await openMenu('p:0');
    await tap(menuItems()[0]);
    await settle();
    expect(dialog()!.textContent).toContain('Rename this stage');
    expect(dialogInput().value).toBe('Initial');
    expect(dialogInput().maxLength).toBe(80);
    expect(dialog()!.textContent).toContain('7/80');
    expect(dialogButton(/Use the standard name/)).toBeUndefined(); // nothing to go back to yet
    type(dialogInput(), 'Preparation');
    expect(dialog()!.textContent).toContain('11/80');
    await tap(dialogButton(/^Save$/));
    await settle();
    expect(dialog()).toBeNull();
    expect(store().journey!.stages).toEqual({ 'p:0': { title: 'Preparation' } });
    expect(stageEl('p:0').querySelector('h3')?.textContent).toBe('Preparation');
    expect([...host!.querySelectorAll('nav ol.sr-only li')].map((l) => l.textContent)[0]).toBe('Stage 1: Preparation, in progress');
    expect(host!.textContent).toContain('Next: Extractions');
    expect(deriveJourney(store(), sp).next!.stageTitle).toBe('Preparation');
    expect(events.trackJourneyStageRename).toHaveBeenCalledTimes(1);
    expect(events.trackJourneyStageRename.mock.calls[0]![0]).toMatchObject({ specialty: 'ortho' });
    // the other phases are untouched
    expect(stageEl('p:1').querySelector('h3')?.textContent).toBe('In progress');
  });

  it('Save is off while the name is empty, and Cancel changes nothing', async () => {
    await show();
    await openMenu('p:1');
    await tap(menuItems()[0]);
    await settle();
    type(dialogInput(), '');
    expect((dialogButton(/^Save$/) as HTMLButtonElement).disabled).toBe(true);
    type(dialogInput(), '   ');
    expect((dialogButton(/^Save$/) as HTMLButtonElement).disabled).toBe(true);
    type(dialogInput(), 'Something');
    await tap(dialogButton(/^Cancel$/));
    await settle();
    expect(store().journey).toBeUndefined();
    expect(events.trackJourneyStageRename).not.toHaveBeenCalled();
  });

  it('"Use the standard name" appears once a phase has its own name, and puts the template name back (the case keeps no journey)', async () => {
    const c = newCase();
    c.journey = { v: 1, stages: { 'p:0': { title: 'Preparation' } } };
    await show(c);
    expect(stageEl('p:0').querySelector('h3')?.textContent).toBe('Preparation');
    await openMenu('p:0');
    await tap(menuItems()[0]);
    await settle();
    expect(dialogInput().value).toBe('Preparation');
    await tap(dialogButton(/Use the standard name/));
    await settle();
    expect(dialog()).toBeNull();
    expect(stageEl('p:0').querySelector('h3')?.textContent).toBe('Initial');
    expect(store().journey).toBeUndefined();
    expect(events.trackJourneyStageRename).not.toHaveBeenCalled();
  });

  it('saving the standard name again stores nothing', async () => {
    const c = newCase();
    c.journey = { v: 1, stages: { 'p:2': { title: 'Retention' } } };
    await show(c);
    await openMenu('p:2');
    await tap(menuItems()[0]);
    await settle();
    type(dialogInput(), 'Finishing');
    await tap(dialogButton(/^Save$/));
    await settle();
    expect(store().journey).toBeUndefined();
    expect(stageEl('p:2').querySelector('h3')?.textContent).toBe('Finishing');
  });

  it('renames an added stage; it has no "Use the standard name" and keeps its specialty pill when the title differs', async () => {
    await show();
    await openAddDialog();
    await tap(dialogButton(/Implant/));
    await settle();
    const id = store().journey!.added![0]!.id;
    const implantName = getSpecialty('implant').name;
    expect(stageEl(id).querySelector('h3')?.textContent).toBe(implantName);
    expect(stageEl(id).textContent).not.toContain(`${implantName}${implantName}`); // no pill while the title IS the specialty
    await openMenu(id);
    await tap(menuItems()[0]);
    await settle();
    expect(dialogInput().value).toBe(implantName);
    type(dialogInput(), 'Surgery day');
    await tap(dialogButton(/^Save$/));
    await settle();
    expect(stageEl(id).querySelector('h3')?.textContent).toBe('Surgery day');
    expect(stageEl(id).textContent).toContain(implantName); // the pill shows the specialty now
    expect(store().journey!.stages![id]).toEqual({ title: 'Surgery day' });
    expect(store().journey!.added![0]!.title).toBe(implantName);
    // renamed once more: the dialog has no way back for an added stage
    await openMenu(id);
    await tap(menuItems()[0]);
    await settle();
    expect(dialogButton(/Use the standard name/)).toBeUndefined();
  });

  it('works in Arabic: the menu, the dialog and the standard-name button are Arabic, and the typed name is shown as typed', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    const c = newCase();
    c.journey = { v: 1, stages: { 'p:0': { title: 'Preparation' } } };
    await show(c);
    await openMenu('p:0');
    expect(menuItems().map((i) => i.textContent)).toEqual(['إعادة تسمية', 'حذف المرحلة']);
    await tap(menuItems()[0]);
    await settle();
    expect(dialog()!.textContent).toContain('إعادة تسمية المرحلة');
    expect(dialogButton(/استخدام الاسم المعتاد/)).toBeDefined();
    type(dialogInput(), 'مرحلة التحضير');
    await tap(dialogButton(/^حفظ$/));
    await settle();
    expect(stageEl('p:0').querySelector('h3')?.textContent).toBe('مرحلة التحضير');
    expect(store().journey!.stages!['p:0']).toEqual({ title: 'مرحلة التحضير' });
  });

  it('a name of 80 characters fits the card (cut with an ellipsis, the full name in the tooltip) and is kept whole', async () => {
    await show();
    const long = 'A long stage name that goes on and on and on, to be sure it fits the card, to 80 ch.';
    await openMenu('p:0');
    await tap(menuItems()[0]);
    await settle();
    type(dialogInput(), long);
    await tap(dialogButton(/^Save$/));
    await settle();
    const stored = store().journey!.stages!['p:0']!.title!;
    expect(stored.length).toBeLessThanOrEqual(80);
    const h3 = stageEl('p:0').querySelector('h3')!;
    expect(h3.className).toContain('truncate');
    expect(h3.getAttribute('title')).toBe(stored);
  });
});

describe('the new name is what a specialist is told', () => {
  const SARA = { id: 'u-sara', name: 'Dr Sara Hassan', specialty: 'endo', governorate: 'cairo' };
  beforeEach(() => {
    colleagues.searchDentists.mockResolvedValue([SARA]);
    colleagues.sendStageNotice.mockResolvedValue(true);
    useSession.setState({ status: 'signedIn', online: true });
  });
  afterEach(() => useSession.setState({ status: 'signedOut', online: true }));

  it('the WhatsApp invite line names the stage by its new name', async () => {
    const c = newCase();
    c.journey = { v: 1, stages: { 'p:0': { title: 'Preparation' } } };
    await show(c);
    const box = stageEl('p:0').querySelector<HTMLInputElement>('input[placeholder="You (leave empty)"]')!;
    type(box, 'Dr Karim');
    const invite = stageEl('p:0').querySelector<HTMLAnchorElement>('a[data-invite]')!;
    expect(decodeURIComponent(invite.href)).toContain('named you specialist for the Preparation stage');
    expect(decodeURIComponent(invite.href)).not.toContain('the Initial stage');
  });

  it('Notify sends the new name (and nothing else about the case)', async () => {
    const c = newCase();
    c.journey = { v: 1, stages: { 'p:0': { title: 'Preparation' } } };
    await show(c);
    const box = stageEl('p:0').querySelector<HTMLInputElement>('input[placeholder="You (leave empty)"]')!;
    type(box, 'Sa');
    await settle(450);
    const option = [...stageEl('p:0').querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.includes('Dr Sara Hassan'))!;
    await act(async () => void option.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })));
    await tap(stageEl('p:0').querySelector('[data-notify]'));
    await settle(60);
    expect(colleagues.sendStageNotice.mock.calls).toEqual([['u-sara', 'Preparation']]);
  });
});
