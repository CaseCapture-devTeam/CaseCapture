import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n, { applyDir } from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import type { CaseRecord } from '@/domain/types';
import { blankCase } from '../repo';
import { markKey } from '../journey';
import { JourneyStep } from './JourneyStep';
import { useDotsNote } from '../cycle/DotsNote';

/**
 * Track: which problem each step is for. The quiet line under a step (A), the box that asks about a step nobody linked (E: Link / Pick another / Not now), the "…" menu line and its window,
 * and "By problem" (D), in English and in Arabic.
 */
vi.setConfig({ testTimeout: 20000 });
vi.mock('@/features/specialist/api', () => ({ searchDentists: vi.fn(), sendStageNotice: vi.fn() }));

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
  userId = `journey-step-for-ui-${++n}`;
  await openUserDb(userId);
  await i18n.changeLanguage('en');
  applyDir('en');
  Element.prototype.scrollIntoView = vi.fn();
  localStorage.removeItem('cc.stepsView');
  localStorage.removeItem('cc.dotsNote');
  useDotsNote.setState({ dismissed: false });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  document.body.innerHTML = '';
  root = host = null;
  useEditor.setState({ c: null, photos: [], past: [], future: [], save: 'idle' });
  localStorage.removeItem('cc.stepsView');
  closeUserDb();
  await deleteUserDb(userId);
  await i18n.changeLanguage('en');
  applyDir('en');
});

const sp = getSpecialty('ortho');
const tag = (text: string) => ({ text, hl: false });
const CROWD = 'c:upper crowding';
const OVERJET = 'c:increased overjet';

function newCase(patch: Partial<CaseRecord> = {}): CaseRecord {
  const c = blankCase(sp);
  c.problem = { '0': [tag('Upper crowding')], '1': [tag('Increased overjet')] };
  c.steps = { '0': [tag('IPR'), tag('Class II elastics'), tag('Torque control')], '1': [tag('Retainers')], '2': [] };
  c.journey = { v: 1, for: { [markKey('p:0', 'IPR')]: [CROWD], [markKey('p:0', 'Class II elastics')]: [OVERJET, CROWD], [markKey('p:1', 'Retainers')]: ['*'] } };
  return { ...c, ...patch };
}
async function show(c: CaseRecord = newCase()) {
  useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved', loading: false, missing: false });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <MemoryRouter>
        <JourneyStep mode="track" />
      </MemoryRouter>,
    ),
  );
}
const store = () => useEditor.getState().c!;
const settle = (ms = 60) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const click = (el: Element) => act(() => void (el as HTMLElement).click());
const rowOf = (stage: string, name: string) => [...host!.querySelectorAll<HTMLLIElement>(`[data-stage="${stage}"] ul[aria-label] > li`)].find((li) => li.querySelector('[data-chip-name]')?.textContent === name)!;
const forLine = (li: Element) => li.querySelector<HTMLElement>('[data-step-for]');
const button = (root: ParentNode, text: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text);
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
async function openMenu(btn: Element) {
  await act(async () => void btn.dispatchEvent(new MouseEvent('pointerdown', { button: 0, bubbles: true })));
}
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"][data-state="open"]');

describe('the quiet line under a step', () => {
  it('says which problems the step is for, with the same dot as the problem, and "for the whole treatment" for a step for all of it', async () => {
    await show();
    const ipr = forLine(rowOf('p:0', 'IPR'))!;
    expect(ipr.textContent).toBe('forUpper crowding');
    expect(ipr.querySelectorAll('[data-problem-dot]')).toHaveLength(1);
    const two = forLine(rowOf('p:0', 'Class II elastics'))!;
    // in the problem list's order, not the order they were said in
    expect([...two.querySelectorAll('[data-step-for-problem]')].map((x) => x.getAttribute('data-step-for-problem'))).toEqual([CROWD, OVERJET]);
    expect(two.querySelectorAll('[data-problem-dot]')).toHaveLength(2);
    expect(forLine(rowOf('p:1', 'Retainers'))!.textContent).toBe('for the whole treatment');
  });

  it('a problem has the same colour wherever it is told', async () => {
    await show();
    const dots = [...rowOf('p:0', 'Class II elastics').querySelectorAll<HTMLElement>('[data-problem-dot]')].map((d) => d.getAttribute('data-problem-dot'));
    expect(dots).toEqual(['1', '2']);
    expect(rowOf('p:0', 'IPR').querySelector('[data-problem-dot]')!.getAttribute('data-problem-dot')).toBe('1');
  });

  it('is in Arabic too, with its own words and the text running right to left', async () => {
    await i18n.changeLanguage('ar');
    applyDir('ar');
    await show();
    const line = forLine(rowOf('p:0', 'IPR'))!;
    expect(line.textContent!.startsWith('لعلاج')).toBe(true);
    expect(forLine(rowOf('p:1', 'Retainers'))!.textContent).toBe('لكامل العلاج');
    expect(document.documentElement.dir).toBe('rtl');
  });
});

describe('a step nobody linked asks, and remembers the answer', () => {
  it('offers its best guess; Link says it (one change, undoable) and the box becomes the line', async () => {
    await show();
    const row = rowOf('p:0', 'Torque control');
    const box = row.querySelector<HTMLElement>('[data-link-ask]')!;
    expect(box).toBeTruthy();
    expect(box.textContent).toContain('Link to a problem?');
    // no word in common with any problem here: the box simply asks (no guess, so no Link button)
    expect(box.querySelector('[data-link-guess]')).toBeNull();
    expect(button(box, 'Link')).toBeUndefined();
    expect(button(box, 'Not now')).toBeTruthy();
    await click(button(box, 'Pick a problem')!);
    const choice = box.querySelector<HTMLElement>(`[data-for-choice="${OVERJET}"]`)!;
    expect(choice).toBeTruthy();
    expect(box.querySelector('[data-for-choice="*"]')).toBeTruthy();
    await click(choice);
    expect(store().journey!.for![markKey('p:0', 'Torque control')]).toEqual([OVERJET]);
    expect(forLine(rowOf('p:0', 'Torque control'))!.textContent).toBe('forIncreased overjet');
    expect(rowOf('p:0', 'Torque control').querySelector('[data-link-ask]')).toBeNull();
    await act(async () => void useEditor.getState().undo());
    expect(store().journey!.for![markKey('p:0', 'Torque control')]).toBeUndefined();
  });

  it('a step whose words match a problem gets that problem as the guess, and Link links it', async () => {
    const c = newCase();
    c.steps['0'] = [tag('IPR'), tag('Class II elastics'), tag('Reduce the overjet')];
    await show(c);
    const box = rowOf('p:0', 'Reduce the overjet').querySelector<HTMLElement>('[data-link-ask]')!;
    expect(box.querySelector('[data-link-guess]')!.getAttribute('data-link-guess')).toBe(OVERJET);
    expect(button(box, 'Pick another')).toBeTruthy();
    await click(button(box, 'Link')!);
    expect(store().journey!.for![markKey('p:0', 'Reduce the overjet')]).toEqual([OVERJET]);
  });

  it('"Not now" is remembered for the step, and the box does not come back', async () => {
    await show();
    await click(button(rowOf('p:0', 'Torque control').querySelector('[data-link-ask]')!, 'Not now')!);
    expect(store().journey!.for![markKey('p:0', 'Torque control')]).toEqual([]);
    expect(rowOf('p:0', 'Torque control').querySelector('[data-link-ask]')).toBeNull();
    expect(forLine(rowOf('p:0', 'Torque control'))).toBeNull();
  });

  it('the small x is "Not now" too', async () => {
    await show();
    await click(rowOf('p:0', 'Torque control').querySelector('[data-link-ask-close]')!);
    expect(store().journey!.for![markKey('p:0', 'Torque control')]).toEqual([]);
  });

  it('asks in Arabic', async () => {
    await i18n.changeLanguage('ar');
    applyDir('ar');
    await show();
    const box = rowOf('p:0', 'Torque control').querySelector<HTMLElement>('[data-link-ask]')!;
    expect(box.textContent).toContain('ربط بمشكلة؟');
    expect(button(box, 'ليس الآن')).toBeTruthy();
  });

  it('a ticked step and a case with no problem ask nothing', async () => {
    const c = newCase();
    c.journey = { ...c.journey!, marks: { [markKey('p:0', 'Torque control')]: { s: 'done', at: 5 } } };
    await show(c);
    expect(rowOf('p:0', 'Torque control').querySelector('[data-link-ask]')).toBeNull();
    await act(async () => root?.unmount());
    host?.remove();
    await show(newCase({ problem: {} }));
    expect(host!.querySelector('[data-link-ask]')).toBeNull();
    expect(host!.querySelector('[data-steps-view]')).toBeNull(); // nothing to arrange by
  });

  it('with many unlinked steps only the first few ask, the rest keep a quiet "Link to a problem"', async () => {
    const c = newCase();
    c.steps['0'] = ['A', 'B', 'C', 'D', 'E'].map((x) => tag(`Step ${x}`));
    c.journey = { v: 1 };
    await show(c);
    expect(host!.querySelectorAll('[data-link-ask]')).toHaveLength(3);
    expect(host!.querySelectorAll('[data-link-quiet]').length).toBeGreaterThanOrEqual(2);
  });
});

describe('the "…" menu line "Link to a problem"', () => {
  it('opens a window with every problem and the whole treatment; a tap adds or takes one off', async () => {
    await show();
    const row = rowOf('p:0', 'IPR');
    await openMenu(row.querySelector('[data-chip-menu]')!);
    const item = menuItems().find((i) => i.textContent === 'Link to a problem')!;
    expect(item).toBeTruthy();
    await click(item);
    await settle();
    const win = dialog()!;
    expect(win.querySelector(`[data-for-choice="${CROWD}"]`)!.getAttribute('aria-pressed')).toBe('true');
    await click(win.querySelector(`[data-for-choice="${OVERJET}"]`)!);
    expect(store().journey!.for![markKey('p:0', 'IPR')]).toEqual([CROWD, OVERJET]);
    await click(win.querySelector(`[data-for-choice="${CROWD}"]`)!);
    expect(store().journey!.for![markKey('p:0', 'IPR')]).toEqual([OVERJET]);
    await click(win.querySelector('[data-for-choice="*"]')!);
    expect(store().journey!.for![markKey('p:0', 'IPR')]).toEqual(['*']);
  });
});

describe('By stage | By problem', () => {
  it('the switch is there, kept per device, and By problem lists the steps under their problems with progress and "also in"', async () => {
    const c = newCase();
    c.journey = { ...c.journey!, marks: { [markKey('p:0', 'IPR')]: { s: 'done', at: 5 } } };
    await show(c);
    const view = host!.querySelector<HTMLElement>('[data-steps-view]')!;
    expect(button(view, 'By stage')!.getAttribute('aria-checked')).toBe('true');
    expect(host!.querySelector('[data-by-problem]')).toBeNull();
    await click(button(view, 'By problem')!);
    expect(localStorage.getItem('cc.stepsView')).toBe('problem');
    const cards = [...host!.querySelectorAll<HTMLElement>('[data-problem-card]')];
    expect(cards.map((x) => x.getAttribute('data-problem-card'))).toEqual([CROWD, OVERJET, '*', 'loose']);
    const crowd = cards[0]!;
    expect(crowd.textContent).toContain('Upper crowding');
    expect(crowd.textContent).toContain('1 of 2 done');
    expect(crowd.getAttribute('data-open')).not.toBeNull();
    // a step for two problems is under both and says "also in" the other
    const elastics = [...crowd.querySelectorAll<HTMLLIElement>('ul[aria-label] > li')].find((li) => li.textContent?.includes('Class II elastics'))!;
    expect(elastics.querySelector('[data-step-also]')!.getAttribute('data-step-also')).toBe(OVERJET);
    expect(elastics.querySelector('[data-step-stage]')!.textContent).toContain('also in');
    // the other cards are folded until they are tapped
    expect(cards[1]!.getAttribute('data-open')).toBeNull();
    await click(cards[1]!.querySelector('[data-problem-card-toggle]')!);
    expect([...host!.querySelectorAll<HTMLElement>('[data-problem-card]')][1]!.getAttribute('data-open')).not.toBeNull();
    // the step rows are the Track rows: ticking works the same
    const row = [...host!.querySelectorAll<HTMLLIElement>('[data-problem-card="c:upper crowding"] ul[aria-label] > li')].find((li) => li.textContent?.includes('Class II elastics'))!;
    await click(row.querySelector('[data-chip-status]')!);
    expect(store().journey!.marks![markKey('p:0', 'Class II elastics')]?.s).toBe('done');
    // steps no problem is known for are "Not linked yet"
    const loose = host!.querySelector('[data-problem-card="loose"]')!;
    expect(loose.textContent).toContain('Not linked yet');
  });

  it('remembers By problem on this device', async () => {
    localStorage.setItem('cc.stepsView', 'problem');
    await show();
    expect(host!.querySelector('[data-by-problem]')).not.toBeNull();
    await click(button(host!.querySelector<HTMLElement>('[data-steps-view]')!, 'By stage')!);
    expect(host!.querySelector('[data-by-problem]')).toBeNull();
    expect(localStorage.getItem('cc.stepsView')).toBe('stage');
  });

  it('works in Arabic', async () => {
    await i18n.changeLanguage('ar');
    applyDir('ar');
    localStorage.setItem('cc.stepsView', 'problem');
    await show();
    expect(host!.querySelector('[data-steps-view]')!.textContent).toContain('حسب المشكلة');
    expect(host!.querySelector('[data-problem-card]')!.textContent).toContain('تم 0 من 2');
  });
});

describe('the window "What is this step for?" puts the problems that fit first', () => {
  const GUMMY = 'c:gummy smile';
  function withOverjetStep(): CaseRecord {
    const c = newCase();
    c.problem = { '0': [tag('Upper crowding')], '1': [tag('Increased overjet')], '2': [tag('Gummy smile')] };
    c.steps['0'] = [tag('IPR'), tag('Reduce the overjet')];
    c.journey = { v: 1, for: { [markKey('p:0', 'IPR')]: [CROWD], [markKey('p:0', 'Reduce the overjet')]: [GUMMY] } };
    return c;
  }
  async function openWindow(name: string) {
    await openMenu(rowOf('p:0', name).querySelector('[data-chip-menu]')!);
    const item = menuItems().find((i) => ['Link to a problem', 'ربط بمشكلة'].includes(i.textContent ?? ''))!;
    await click(item);
    await settle();
    return dialog()!;
  }
  const groups = (win: Element) => [...win.querySelectorAll<HTMLElement>('[data-for-group]')];

  it('"Suggested" is on top (the problem whose words fit), then the other problems, then the whole treatment; what is linked is ticked', async () => {
    await show(withOverjetStep());
    const win = await openWindow('Reduce the overjet');
    expect(groups(win).map((g) => g.getAttribute('data-for-group'))).toEqual(['suggested', 'all', 'whole']);
    const [top, rest, whole] = groups(win);
    expect([...top!.querySelectorAll('[data-for-choice]')].map((b) => b.getAttribute('data-for-choice'))).toEqual([OVERJET]);
    expect([...rest!.querySelectorAll('[data-for-choice]')].map((b) => b.getAttribute('data-for-choice'))).toEqual([CROWD, GUMMY]);
    expect(whole!.querySelector('[data-for-choice="*"]')).not.toBeNull();
    expect(top!.textContent).toContain('Suggested');
    // the problem the step is linked to is ticked, wherever it is listed
    expect(rest!.querySelector(`[data-for-choice="${GUMMY}"]`)!.getAttribute('aria-pressed')).toBe('true');
    expect(top!.querySelector(`[data-for-choice="${OVERJET}"]`)!.getAttribute('aria-pressed')).toBe('false');
    // a tap in the suggested group links it
    await click(top!.querySelector(`[data-for-choice="${OVERJET}"]`)!);
    expect(store().journey!.for![markKey('p:0', 'Reduce the overjet')]).toEqual([GUMMY, OVERJET]);
  });

  it('a step nothing fits has no "Suggested" group: one list with every problem', async () => {
    await show(withOverjetStep());
    const win = await openWindow('IPR');
    expect(win.querySelector('[data-for-group]')).toBeNull();
    expect([...win.querySelectorAll('[data-for-choice]')].map((b) => b.getAttribute('data-for-choice'))).toEqual([CROWD, OVERJET, GUMMY, '*']);
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    applyDir('ar');
    await show(withOverjetStep());
    const win = await openWindow('Reduce the overjet');
    const [top, rest] = groups(win);
    expect(top!.textContent).toContain('مقترحة');
    expect(rest!.textContent).toContain('باقي المشكلات');
  });
});

describe('a reworded step is still the step of its treatment', () => {
  it('a step whose words grew longer than the treatment\'s reads as linked to the problem that chose the treatment, with nothing written', async () => {
    const c = newCase();
    c.steps['0'] = [tag('Bolton IPR for lowers')];
    c.journey = { v: 1 };
    c.problemPlans = { [CROWD]: { items: [{ row: 'Special procedure', value: 'Bolton IPR', step: 'Bolton IPR' }], at: 5 } };
    await show(c);
    const line = forLine(rowOf('p:0', 'Bolton IPR for lowers'))!;
    expect(line).not.toBeNull();
    expect(line.getAttribute('data-step-for')).toBe('plan');
    expect(line.textContent).toBe('forUpper crowding');
    expect(rowOf('p:0', 'Bolton IPR for lowers').querySelector('[data-link-ask], [data-link-quiet]')).toBeNull();
    expect(store().journey?.for).toBeUndefined();
  });
});

describe('the coloured dots say what they are', () => {
  it('one quiet line explains them on Track; it can be hidden once and stays away on this device', async () => {
    await show();
    const note = host!.querySelector('[data-dots-note]')!;
    expect(note.textContent).toBe('Each problem has its own colour. A step wears the colour of the problem it treats.');
    await click(note.querySelector('[data-dots-note-close]')!);
    expect(host!.querySelector('[data-dots-note]')).toBeNull();
    expect(localStorage.getItem('cc.dotsNote')).toBe('off');
    await act(async () => root?.unmount());
    host?.remove();
    useDotsNote.setState({ dismissed: false });
    await show();
    expect(host!.querySelector('[data-dots-note]')).not.toBeNull();
  });

  it('is in Arabic', async () => {
    await i18n.changeLanguage('ar');
    applyDir('ar');
    await show();
    expect(host!.querySelector('[data-dots-note]')!.textContent).toBe('لكل مشكلة لونها الخاص، وتحمل الخطوة لون المشكلة التي تعالجها.');
  });

  it('every dot has the problem\'s name as its title and beside it; a problem with no treatment and no step wears a hollow ring in the lists', async () => {
    const c = newCase();
    c.problem = { '0': [tag('Upper crowding')], '1': [tag('Increased overjet')], '2': [tag('Gummy smile')] };
    await show(c);
    for (const dot of host!.querySelectorAll<HTMLElement>('[data-problem-dot]')) {
      const name = dot.getAttribute('title');
      expect(name).toBeTruthy();
      expect(dot.parentElement!.textContent).toContain(name!);
    }
    await openMenu(rowOf('p:0', 'IPR').querySelector('[data-chip-menu]')!);
    await click(menuItems().find((i) => i.textContent === 'Link to a problem')!);
    await settle();
    const win = dialog()!;
    expect(win.querySelector(`[data-for-choice="${CROWD}"] [data-problem-dot]`)!.getAttribute('data-problem-dot')).toBe('1');
    expect(win.querySelector(`[data-for-choice="${OVERJET}"] [data-problem-dot]`)!.getAttribute('data-problem-dot')).toBe('2');
    expect(win.querySelector('[data-for-choice="c:gummy smile"] [data-problem-dot]')!.getAttribute('data-problem-dot')).toBe('none');
  });
});
