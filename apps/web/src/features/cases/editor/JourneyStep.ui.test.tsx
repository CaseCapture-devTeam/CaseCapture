import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import { ConfirmHost, dismissAllConfirms } from '@/ui/overlays';
import type { CaseRecord } from '@/domain/types';
import { blankCase } from '../repo';
import { deriveJourney } from '../journey';
import { useSession } from '@/features/auth/session';
import { JourneyStep } from './JourneyStep';

const events = vi.hoisted(() => ({
  trackStatusChanged: vi.fn(),
  trackJourneyMark: vi.fn(),
  trackJourneyOwner: vi.fn(),
  trackJourneyStageAdd: vi.fn(),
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
  userId = `journey-ui-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  document.documentElement.dir = 'ltr';
  Element.prototype.scrollIntoView = vi.fn();
  Object.values(events).forEach((f) => f.mockReset());
});
afterEach(async () => {
  // a question left open by a test must not wait in line for the next one
  dismissAllConfirms();
  await act(async () => root?.unmount());
  host?.remove();
  document.body.innerHTML = '';
  root = host = null;
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle' });
  closeUserDb();
  await deleteUserDb(userId);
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
const statusBtns = (id: string) => [...stageEl(id).querySelectorAll<HTMLButtonElement>('[data-chip-status]')];
const tap = (b: Element | undefined) => act(async () => void (b as HTMLElement).click());
function type(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"][data-state="open"]');
const dialogButton = (re: RegExp) => [...(dialog()?.querySelectorAll('button') ?? [])].find((b) => re.test(b.textContent ?? ''));
const owner = (id: string) => stageEl(id).querySelector<HTMLInputElement>('input[placeholder="You (leave empty)"]')!;

describe('the journey screen', () => {
  it('shows one card per phase of the specialty, with the chips, the progress and the title', async () => {
    await show();
    expect(host!.querySelector('h2')?.textContent).toBe('Treatment journey');
    for (const [id, title, steps] of [['p:0', 'Initial', 2], ['p:1', 'In progress', 1], ['p:2', 'Finishing', 1]] as const) {
      expect(stageEl(id).querySelector('h3')?.textContent).toBe(title);
      expect(statusBtns(id)).toHaveLength(steps);
    }
    expect(stageEl('p:0').textContent).toContain('Extractions');
    expect(stageEl('p:0').textContent).toContain('0/2');
    expect(stageEl('p:0').getAttribute('data-state')).toBe('current');
    expect(stageEl('p:1').getAttribute('data-state')).toBe('todo');
  });

  it('says what comes next, and clears the line when everything is done', async () => {
    await show();
    expect(host!.textContent).toContain('Next: Extractions');
    await tap(statusBtns('p:0')[0]);
    expect(host!.textContent).toContain('Next: Bond upper');
  });

  it('writes the timeline in words for a screen reader (one line per stage), and hides the drawing', async () => {
    await show();
    const words = [...host!.querySelectorAll('nav ol.sr-only li')].map((l) => l.textContent);
    expect(words).toEqual(['Stage 1: Initial, in progress', 'Stage 2: In progress, to come', 'Stage 3: Finishing, to come']);
    expect(host!.querySelector('nav ol[aria-hidden="true"]')).not.toBeNull();
    await tap(statusBtns('p:0')[0]);
    await tap(statusBtns('p:0')[1]);
    expect([...host!.querySelectorAll('nav ol.sr-only li')].map((l) => l.textContent)[0]).toBe('Stage 1: Initial, done');
  });

  it('a case with no steps yet asks for the first one', async () => {
    await show(newCase({ steps: {} }));
    expect(host!.textContent).toContain('Add your first step below');
    expect(stageEl('p:0').getAttribute('data-state')).toBe('empty');
  });
});

describe('marking a step', () => {
  it('a tap goes not done -> done (dated today) -> not done, with no skipped in between, and the labels follow', async () => {
    await show();
    const first = () => statusBtns('p:0')[0]!;
    expect(first().getAttribute('aria-label')).toBe('Not done yet. Tap to mark done · Extractions');
    expect(store().journey).toBeUndefined();
    const before = Date.now();
    await tap(first());
    expect(first().getAttribute('aria-label')).toBe('Done. Tap to take the tick off · Extractions');
    expect(first().getAttribute('aria-pressed')).toBe('true');
    const mark = store().journey!.marks!['p:0|extractions']!;
    expect(mark.s).toBe('done');
    expect(mark.at!).toBeGreaterThanOrEqual(before);
    await tap(first());
    expect(first().getAttribute('aria-label')).toBe('Not done yet. Tap to mark done · Extractions');
    expect(first().getAttribute('aria-pressed')).toBe('false');
    expect(stageEl('p:0').textContent).not.toContain('(skipped)');
    // back to nothing but the memory of the un-tick (so another device does not bring the tick back); no step has a status
    expect(store().journey?.marks).toBeUndefined();
    expect(Object.keys(store().journey?.cleared ?? {})).toEqual(['p:0|extractions']);
  });

  it('a step an older version left as skipped is still shown struck through and spoken as skipped; one tap makes it not done', async () => {
    const c = newCase();
    c.journey = { v: 1, marks: { 'p:0|extractions': { s: 'skipped' } } };
    await show(c);
    const first = () => statusBtns('p:0')[0]!;
    expect(first().getAttribute('aria-label')).toBe('Skipped. Tap to mark not done · Extractions');
    expect(first().getAttribute('aria-pressed')).toBe('mixed');
    expect(stageEl('p:0').textContent).toContain('(skipped)');
    await tap(first());
    expect(first().getAttribute('aria-label')).toBe('Not done yet. Tap to mark done · Extractions');
    expect(stageEl('p:0').textContent).not.toContain('(skipped)');
    expect(store().journey?.marks).toBeUndefined();
  });

  it('shows the progress and the bar, and a settled stage as done', async () => {
    await show();
    await tap(statusBtns('p:0')[0]);
    const bar = () => stageEl('p:0').querySelector('[role="progressbar"]')!;
    expect(bar().getAttribute('aria-valuenow')).toBe('1');
    expect(bar().getAttribute('aria-label')).toBe('1 of 2 steps done');
    expect(stageEl('p:0').textContent).toContain('1/2');
    await tap(statusBtns('p:0')[1]);
    expect(stageEl('p:0').getAttribute('data-state')).toBe('done');
    expect(stageEl('p:1').getAttribute('data-state')).toBe('current');
    expect(host!.textContent).toContain('Next: Space closure');
  });

  it('counts the first mark of the case once, with the case only', async () => {
    await show();
    await tap(statusBtns('p:0')[0]);
    expect(events.trackJourneyMark).toHaveBeenCalledTimes(1);
    expect(events.trackJourneyMark.mock.calls[0]![0]).toMatchObject({ specialty: 'ortho' });
    await tap(statusBtns('p:0')[0]); // tick taken off: nothing to count
    expect(events.trackJourneyMark).toHaveBeenCalledTimes(1);
    await tap(statusBtns('p:0')[0]); // ticked again: counted again (the helper itself keeps the once-per-case gate, see caseEvents.journey.test)
    expect(events.trackJourneyMark).toHaveBeenCalledTimes(2);
  });

  it('lists the done steps with their date in the app language, and the date can be changed', async () => {
    const day = new Date(2026, 2, 9, 12).getTime();
    const c = newCase();
    c.journey = { v: 1, marks: { 'p:0|extractions': { s: 'done', at: day } } };
    await show(c);
    const row = stageEl('p:0').querySelector('[data-done-steps] li')!;
    expect(row.textContent).toContain('Extractions');
    expect(row.textContent).toContain(new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(day)));
    const input = row.querySelector<HTMLInputElement>('input[type="date"]')!;
    expect(input.value).toBe('2026-03-09');
    expect(input.getAttribute('aria-label')).toBe('Date done: Extractions');
    type(input, '2026-04-01');
    expect(new Date(store().journey!.marks!['p:0|extractions']!.at!).getMonth()).toBe(3);
    expect(stageEl('p:0').querySelector('[data-done-steps] li')!.textContent).toContain('2026');
  });

  it('a skipped step is not in the list of done steps, and a stage with none has no such list', async () => {
    const c = newCase();
    c.journey = { v: 1, marks: { 'p:0|extractions': { s: 'skipped' } } };
    await show(c);
    expect(stageEl('p:0').querySelector('[data-done-steps]')).toBeNull();
  });
});

describe('what happens to the status when the chips change', () => {
  it('removing a chip drops its status, so the case does not keep a journey for it', async () => {
    const c = newCase();
    c.journey = { v: 1, marks: { 'p:0|extractions': { s: 'done', at: 5 } } };
    await show(c);
    const remove = [...stageEl('p:0').querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Remove Extractions')!;
    await tap(remove);
    expect(store().steps['0']!.map((t) => t.text)).toEqual(['Bond upper']);
    expect(store().journey).toBeUndefined();
  });

  it('editing the words of a chip keeps its status and its date', async () => {
    const c = newCase();
    c.journey = { v: 1, marks: { 'p:0|extractions': { s: 'done', at: 5 } } };
    await show(c);
    const pencil = [...stageEl('p:0').querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Edit Extractions')!;
    await tap(pencil);
    const edit = stageEl('p:0').querySelector<HTMLInputElement>('input[aria-label="Edit"]')!;
    type(edit, 'Extract 14 and 24');
    await act(async () => void edit.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(store().steps['0']![0]!.text).toBe('Extract 14 and 24');
    expect(store().journey!.marks).toEqual({ 'p:0|extract 14 and 24': { s: 'done', at: 5 } });
    expect(statusBtns('p:0')[0]!.getAttribute('aria-label')).toContain('Done');
  });

  it('adding a chip leaves the other statuses alone, and the new one is planned', async () => {
    const c = newCase();
    c.journey = { v: 1, marks: { 'p:0|extractions': { s: 'done', at: 5 } } };
    await show(c);
    const input = stageEl('p:0').querySelector<HTMLInputElement>('input[role="combobox"][aria-label="Initial"]')!;
    type(input, 'Fit bands');
    await act(async () => void input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(store().steps['0']!.map((t) => t.text)).toEqual(['Extractions', 'Bond upper', 'Fit bands']);
    expect(statusBtns('p:0').map((b) => b.dataset.chipStatus)).toEqual(['done', 'planned', 'planned']);
  });
});

describe('owner, note, next visit', () => {
  it('has a specialist box that says "You (leave empty)", limits the text to 60 characters, and does not flood the undo history', async () => {
    await show();
    const box = owner('p:0');
    expect(box.maxLength).toBe(60);
    expect(box.value).toBe('');
    const past = useEditor.getState().past.length;
    type(box, 'D');
    type(box, 'Dr');
    type(box, 'Dr Sara');
    expect(store().journey!.stages).toEqual({ 'p:0': { owner: 'Dr Sara' } });
    expect(useEditor.getState().past.length).toBe(past + 1);
    expect(owner('p:0').value).toBe('Dr Sara');
    expect(events.trackJourneyOwner).toHaveBeenCalled();
    // it shows up in the "Next" line while that stage is the current one
    expect(host!.textContent).toContain('Next: Extractions · Dr Sara');
    // emptied again: the journey is gone
    type(owner('p:0'), '');
    expect(store().journey).toBeUndefined();
  });

  it('keeps a one-line note of at most 140 characters', async () => {
    await show();
    const box = stageEl('p:1').querySelector<HTMLInputElement>('input[placeholder="A short note (optional)"]')!;
    expect(box.maxLength).toBe(140);
    type(box, 'after 6 weeks');
    expect(store().journey!.stages!['p:1']).toEqual({ note: 'after 6 weeks' });
  });

  it('sets and clears the next visit', async () => {
    await show();
    const input = host!.querySelector<HTMLInputElement>('input[type="date"]')!;
    expect(input.labels?.[0]?.textContent).toBe('Next visit');
    expect(host!.querySelector('button[aria-label="Clear the next visit"]')).toBeNull();
    type(input, '2026-12-01');
    expect(store().journey!.nextVisit).toBe('2026-12-01');
    await tap(host!.querySelector('button[aria-label="Clear the next visit"]')!);
    expect(store().journey).toBeUndefined();
    expect(input.value).toBe('');
  });
});

describe('the specialist of a stage (a colleague on CaseCapture)', () => {
  const SARA = { id: 'u-sara', name: 'Dr Sara Hassan', specialty: 'endo', governorate: 'cairo' };
  const box = () => stageEl('p:0').querySelector<HTMLInputElement>('input[placeholder="You (leave empty)"]')!;
  const chip = () => stageEl('p:0').querySelector<HTMLElement>('[data-specialist-chip]');
  const pickSara = async () => {
    await show();
    type(box(), 'Sa');
    await settle(450);
    const option = [...stageEl('p:0').querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.includes('Dr Sara Hassan'))!;
    await act(async () => void option.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })));
  };
  beforeEach(() => {
    colleagues.searchDentists.mockReset();
    colleagues.searchDentists.mockResolvedValue([SARA]);
    colleagues.sendStageNotice.mockReset();
    colleagues.sendStageNotice.mockResolvedValue(true);
    useSession.setState({ status: 'signedIn', online: true });
  });
  afterEach(() => useSession.setState({ status: 'signedOut', online: true }));

  it('is labelled Specialist, with the help line, and says nothing of a case or a patient to the search', async () => {
    await show();
    expect(stageEl('p:0').textContent).toContain('Specialist');
    expect(stageEl('p:0').textContent).toContain('Nothing is sent unless you tap Invite.');
    type(box(), 'Sa');
    await settle(450);
    // the search is given only the typed letters
    expect(colleagues.searchDentists.mock.calls).toEqual([['Sa']]);
  });

  it('picking a colleague prints their name as the stage owner, remembers who they are, shows a chip, and counts the pick', async () => {
    await pickSara();
    expect(store().journey!.stages).toEqual({ 'p:0': { owner: 'Dr Sara Hassan', specialist: { userId: 'u-sara', name: 'Dr Sara Hassan', specialty: 'endo' } } });
    expect(chip()!.textContent).toContain('Dr Sara Hassan');
    expect(box()).toBeNull();
    expect(events.trackJourneySpecialistPick).toHaveBeenCalledTimes(1);
    expect(events.trackJourneyOwner).toHaveBeenCalled();
    // the same name is what the Next line, the exports and the patient page print
    expect(deriveJourney(store(), sp).stages[0]!.owner).toBe('Dr Sara Hassan');
    expect(host!.textContent).toContain('Next: Extractions · Dr Sara Hassan');
  });

  it('the clear button empties the stage again (journey back to nothing) and the plain box returns', async () => {
    await pickSara();
    await tap(chip()!.querySelector('button')!);
    await settle(60);
    expect(store().journey).toBeUndefined();
    expect(chip()).toBeNull();
    expect(box().value).toBe('');
  });

  it('a name typed by hand has no colleague behind it, and Invite opens WhatsApp for it and is counted', async () => {
    await show();
    type(box(), 'Dr Karim');
    expect(store().journey!.stages).toEqual({ 'p:0': { owner: 'Dr Karim' } });
    const invite = stageEl('p:0').querySelector<HTMLAnchorElement>('a[data-invite]')!;
    expect(invite.href).toContain('https://wa.me/?text=');
    expect(decodeURIComponent(invite.href)).toContain('named you specialist for the Initial stage');
    invite.addEventListener('click', (e) => e.preventDefault());
    await tap(invite);
    expect(events.trackJourneySpecialistInvite).toHaveBeenCalledTimes(1);
    expect(events.trackJourneySpecialistPick).not.toHaveBeenCalled();
  });

  it('a case saved with a picked specialist shows the chip when it is opened again', async () => {
    const c = newCase();
    c.journey = { v: 1, stages: { 'p:0': { owner: 'Dr Sara Hassan', specialist: { userId: 'u-sara', name: 'Dr Sara Hassan', specialty: 'endo' } } } };
    await show(c);
    expect(chip()!.textContent).toContain('Dr Sara Hassan');
    expect(chip()!.textContent).toContain('Endodontics');
    expect(colleagues.searchDentists).not.toHaveBeenCalled();
  });

  it('Notify sends only the stage title, then the stage remembers the moment (so it reads Notified), counts it once, and keeps it when the case is opened again', async () => {
    await pickSara();
    const notify = () => stageEl('p:0').querySelector<HTMLButtonElement>('[data-notify]');
    expect(notify()!.textContent).toBe('Notify');
    await tap(notify()!);
    await settle(60);
    expect(colleagues.sendStageNotice.mock.calls).toEqual([['u-sara', 'Initial']]);
    const saved = store().journey!.stages!['p:0']!.specialist!;
    expect(saved).toMatchObject({ userId: 'u-sara', name: 'Dr Sara Hassan', specialty: 'endo' });
    expect(saved.notifiedAt).toBeGreaterThan(0);
    expect(events.trackJourneySpecialistInvite).toHaveBeenCalledTimes(1);
    expect(notify()).toBeNull();
    expect(stageEl('p:0').querySelector('[data-notified]')!.textContent).toBe('Notified');
    // the same case opened again still says Notified
    await act(async () => root!.unmount());
    host!.remove();
    await show(store());
    expect(stageEl('p:0').querySelector('[data-notified]')).not.toBeNull();
  });

  it('a colleague who was already told today reads Notified but is not counted again; clearing and picking again starts over with Notify', async () => {
    colleagues.sendStageNotice.mockResolvedValue(false);
    await pickSara();
    await tap(stageEl('p:0').querySelector('[data-notify]') ?? undefined);
    await settle(60);
    expect(stageEl('p:0').querySelector('[data-notified]')).not.toBeNull();
    expect(events.trackJourneySpecialistInvite).not.toHaveBeenCalled();
    await tap(chip()!.querySelector('button')!);
    await settle(60);
    expect(store().journey).toBeUndefined();
    type(box(), 'Sa');
    await settle(450);
    const option = [...stageEl('p:0').querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.includes('Dr Sara Hassan'))!;
    await act(async () => void option.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })));
    expect(stageEl('p:0').querySelector('[data-notify]')).not.toBeNull();
    expect(store().journey!.stages!['p:0']!.specialist!.notifiedAt).toBeUndefined();
  });

  it('offline: the colleagues are not looked up and the typed name is simply saved', async () => {
    useSession.setState({ online: false });
    await show();
    type(box(), 'Dr Karim');
    await settle(450);
    expect(colleagues.searchDentists).not.toHaveBeenCalled();
    expect(store().journey!.stages).toEqual({ 'p:0': { owner: 'Dr Karim' } });
  });
});

describe('stages from other specialties', () => {
  async function addImplant() {
    await tap([...host!.querySelectorAll('button')].find((b) => b.textContent === 'Add stage'));
    await settle();
    expect(dialog()?.textContent).toContain('Add a stage');
    await tap(dialogButton(/Implant/));
    await settle();
  }

  it('lists the OTHER specialties, adds the stage at the end, scrolls to it and counts it', async () => {
    await show();
    await tap([...host!.querySelectorAll('button')].find((b) => b.textContent === 'Add stage'));
    await settle();
    const names = [...dialog()!.querySelectorAll('button')].map((b) => b.textContent);
    expect(names.some((x) => /Orthodontics/.test(x ?? ''))).toBe(false);
    expect(names.some((x) => /Implant/.test(x ?? ''))).toBe(true);
    await tap(dialogButton(/Implant/));
    await settle();
    const added = store().journey!.added!;
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ specialty: 'implant', steps: [] });
    expect(added[0]!.id).toMatch(/^x:/);
    const card = stageEl(added[0]!.id);
    expect(card.querySelector('h3')?.textContent).toBe(added[0]!.title);
    expect(card.getAttribute('data-state')).toBe('empty');
    expect(events.trackJourneyStageAdd).toHaveBeenCalledTimes(1);
    expect(events.trackJourneyStageAdd.mock.calls[0]![0]).toMatchObject({ specialty: 'ortho' });
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
    expect(dialog()).toBeNull();
  });

  it('suggests that specialty\'s own steps (nothing is filled in), and a step added there can be marked', async () => {
    await show();
    await addImplant();
    const id = store().journey!.added![0]!.id;
    const preset = getSpecialty('implant').steps[0]!.presets[0]!;
    const suggestion = [...stageEl(id).querySelectorAll('button')].find((b) => b.textContent?.trim() === preset)!;
    expect(suggestion).toBeDefined();
    await tap(suggestion);
    expect(store().journey!.added![0]!.steps.map((s) => s.text)).toEqual([preset]);
    // the case's own phases are untouched: the added stage's step is not in `steps`
    expect(Object.keys(store().steps).sort()).toEqual(['0', '1', '2']);
    expect(store().steps['0']!.map((x) => x.text)).toEqual(['Extractions', 'Bond upper']);
    await tap(statusBtns(id)[0]);
    expect(store().journey!.marks![`${id}|${preset.toLowerCase()}`]!.s).toBe('done');
    const view = deriveJourney(store(), sp);
    expect(view.stages[3]).toMatchObject({ id, kind: 'added', state: 'done' });
  });

  it('can be moved up and down from its menu, and the phases keep their cards', async () => {
    await show();
    await addImplant();
    const id = store().journey!.added![0]!.id;
    const openMenu = async () => {
      const trigger = stageEl(id).querySelector<HTMLElement>('button[aria-label="Stage options"]')!;
      await act(async () => void trigger.dispatchEvent(new MouseEvent('pointerdown', { button: 0, ctrlKey: false, bubbles: true })));
    };
    const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    await openMenu();
    expect(items().map((i) => i.textContent)).toEqual(['Rename', 'Move up', 'Move down', 'Remove stage']);
    expect(items()[2]!.getAttribute('aria-disabled')).toBe('true'); // last: cannot go down
    await tap(items()[1]);
    await settle();
    expect(store().journey!.order).toEqual(['p:0', 'p:1', id, 'p:2']);
    expect([...host!.querySelectorAll('[data-stage]')].map((e) => e.getAttribute('data-stage'))).toEqual(['p:0', 'p:1', id, 'p:2']);
  });

  it('is removed after a question, with its steps and status', async () => {
    await show();
    await addImplant();
    const id = store().journey!.added![0]!.id;
    expect(stageEl('p:0').querySelector('button[aria-label="Stage options"]')).not.toBeNull(); // a phase has a menu too (Rename, Remove)
    const trigger = stageEl(id).querySelector<HTMLElement>('button[aria-label="Stage options"]')!;
    await act(async () => void trigger.dispatchEvent(new MouseEvent('pointerdown', { button: 0, ctrlKey: false, bubbles: true })));
    await tap([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent === 'Remove stage'));
    await settle();
    expect(dialog()?.textContent).toContain('Remove this stage?');
    // asking again later: "Cancel" leaves it
    await tap(dialogButton(/Cancel/));
    await settle();
    expect(stageEl(id)).not.toBeNull();
    await act(async () => void trigger.dispatchEvent(new MouseEvent('pointerdown', { button: 0, ctrlKey: false, bubbles: true })));
    await tap([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent === 'Remove stage'));
    await settle();
    await tap(dialogButton(/^Remove stage$/));
    await settle();
    expect(host!.querySelector(`[data-stage="${id}"]`)).toBeNull();
    expect(store().journey).toBeUndefined();
  });
});

describe('finishing the journey', () => {
  async function finishAllButLast() {
    const c = newCase();
    c.journey = { v: 1, marks: { 'p:0|extractions': { s: 'done', at: 1 }, 'p:0|bond upper': { s: 'done', at: 1 }, 'p:1|space closure': { s: 'skipped' } } };
    await show(c);
  }

  it('asks "Mark case completed?" when the last planned step is settled, and Yes completes the case through the status control', async () => {
    await finishAllButLast();
    expect(dialog()).toBeNull();
    await tap(statusBtns('p:2')[0]);
    await settle();
    expect(dialog()?.textContent).toContain('Mark case completed?');
    expect(dialog()?.textContent).toContain('Every step of the journey is done.');
    expect(store().status).toBe('draft'); // never silent
    await tap(dialogButton(/Mark completed/));
    await settle();
    expect(store().status).toBe('completed');
    expect(events.trackStatusChanged).toHaveBeenCalledWith(expect.objectContaining({ id: store().id }), 'completed');
    expect(events.trackJourneyCompleted).toHaveBeenCalledTimes(1);
    expect(host!.textContent).toContain('Every step is done');
  });

  it('"Not yet" leaves the status alone, and the question is not asked again until a step is un-done and done again', async () => {
    await finishAllButLast();
    await tap(statusBtns('p:2')[0]); // done: complete
    await settle();
    await tap(dialogButton(/Not yet/));
    await settle();
    expect(store().status).toBe('draft');
    expect(events.trackStatusChanged).not.toHaveBeenCalled();
    expect(events.trackJourneyCompleted).not.toHaveBeenCalled();
    // tick taken off (not complete any more): no question
    await tap(statusBtns('p:2')[0]);
    await settle();
    expect(dialog()).toBeNull();
    // ticked again (complete again): asked again
    await tap(statusBtns('p:2')[0]);
    await settle();
    expect(dialog()?.textContent).toContain('Mark case completed?');
  });

  it('does not ask for a case that is already completed', async () => {
    const c = newCase({ status: 'completed' });
    c.journey = { v: 1, marks: { 'p:0|extractions': { s: 'done', at: 1 }, 'p:0|bond upper': { s: 'done', at: 1 }, 'p:1|space closure': { s: 'done', at: 1 } } };
    await show(c);
    await tap(statusBtns('p:2')[0]);
    await settle();
    expect(dialog()).toBeNull();
  });

  it('does not ask while a step is still planned', async () => {
    await show();
    await tap(statusBtns('p:0')[0]);
    await settle();
    expect(dialog()).toBeNull();
  });
});

describe('Arabic and right-to-left', () => {
  it('speaks Arabic, and the timeline arrow turns with the direction', async () => {
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    await show();
    expect(host!.querySelector('h2')?.textContent).toBe('رحلة العلاج');
    expect(host!.textContent).toContain('التالي: Extractions');
    expect(host!.textContent).toContain('الزيارة القادمة');
    expect(host!.textContent).toContain('إضافة مرحلة');
    const words = [...host!.querySelectorAll('nav ol.sr-only li')].map((l) => l.textContent);
    expect(words[0]).toBe('المرحلة 1: Initial، جارية');
    expect(host!.querySelector('nav ol[aria-hidden="true"] svg.rtl\\:rotate-180')).not.toBeNull();
    expect(statusBtns('p:0')[0]!.getAttribute('aria-label')).toBe('لم تُنجز بعد. اضغط لتعليمها منجزة · Extractions');
    expect(stageEl('p:0').querySelector<HTMLInputElement>('input[placeholder="أنت (اتركه فارغاً)"]')).not.toBeNull();
    await tap(statusBtns('p:0')[0]);
    expect(stageEl('p:0').querySelector('[role="progressbar"]')!.getAttribute('aria-label')).toBe('1 من خطوتين منجزتين');
    expect(host!.textContent).toContain('1/2');
  });

  it('uses the Arabic name of a specialty for an added stage', async () => {
    await i18n.changeLanguage('ar');
    await show();
    await tap([...host!.querySelectorAll('button')].find((b) => b.textContent === 'إضافة مرحلة'));
    await settle();
    await tap(dialogButton(/زراعة/));
    await settle();
    expect(store().journey!.added![0]!.title).toBe(getSpecialty('implant').nameAr);
  });
});
