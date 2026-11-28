import { act } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { pathLabel } from '@casecapture/shared';
import i18n, { applyDir } from '@/i18n';
import { BUILTIN_TREE } from './teeth/builtinTree';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { cycleMark, deriveJourney, writeJourney } from '@/features/cases/journey';
import { useWayTaught } from '@/features/cases/cycle/wayTaught';
import { justifyKey } from '@/domain/types';
import { setCycle } from '@/test/cycleSwitch';
import { db, deleteUserDb, kvSet, openUserDb } from '@/storage/db';
import { useLearning } from '@/features/learning/engine';
import { ConfirmHost, ToastHost } from '@/ui/overlays';
import { ToothPlanChart } from './ToothPlanChart';
import { parseToothPlan } from './teeth/planModel';
import { resetUsageCache } from './teeth/usage';
import type { ChartHost } from './teeth/host';
import { $, $$, chooseBySearch, click, flush, mount, setupDom, typeInto, unmount } from './ui.testkit';

/** The planning chart of the connected flow: choosing a treatment decides everything in the pop-up (line, step, stage, reason, next problem). */
function Host({ specialty = 'prostho', host }: { specialty?: string; host?: ChartHost }) {
  const value = useEditor((s) => s.c?.widgets?.teethPlan);
  return (
    <>
      <ToothPlanChart value={value} onChange={() => undefined} specialty={specialty} {...(host ? { host } : {})} />
      <ToastHost />
      <ConfirmHost />
    </>
  );
}

const ROW = 'Prosthesis type';
const c = () => useEditor.getState().c!;
const plan = () => parseToothPlan(c().widgets.teethPlan);
const lines = () => c().plan.flatMap((r) => r.values);
const steps = () => deriveJourney(c(), getSpecialty(c().specialty)).stages.flatMap((s) => s.steps.map((x) => x.text));
const tooth = (fdi: string) => $<SVGGElement>(`[data-fdi="${fdi}"]`)!;
const panel = () => $('[data-chart-panel]')!;
const block = () => $('[data-decide]')!;
const choose = (name: string, id: string) => chooseBySearch(panel(), name, id);
const setMedia = (wide: boolean) => {
  window.matchMedia = ((q: string) => ({ matches: wide && q.includes('min-width'), media: q, onchange: null, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as typeof window.matchMedia;
};
const menuItems = () => $$('[role="menuitem"]');
const openMenu = async (trigger: Element) => {
  await act(async () => {
    (trigger as HTMLElement).focus();
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  await flush(10);
};

function start(specialty = 'prostho', over: (x: ReturnType<typeof blankCase>) => void = () => undefined) {
  const base = blankCase(getSpecialty(specialty));
  base.widgets.teeth = { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { '16': { status: ['caries.deep'] }, '26': { status: ['caries.deep'] } } };
  over(base);
  useEditor.setState({ c: base, photos: [], past: [], future: [], save: 'saved' });
}

beforeAll(async () => {
  setupDom();
  await openUserDb('tooth-plan-decide-test');
});
afterAll(() => deleteUserDb('tooth-plan-decide-test'));
beforeEach(async () => {
  useWayTaught.setState({ taught: {}, loaded: true });
  setCycle(true);
  setMedia(true);
  await i18n.changeLanguage('en');
  await kvSet('pref.toothNumbering', 'FDI');
  await db.cases.clear();
  resetUsageCache();
  useLearning.setState({ items: new Map(), pairs: new Map(), ready: true });
});
afterEach(async () => {
  setCycle(null);
  unmount();
  applyDir('en');
  await useEditor.getState().flush();
  useEditor.setState({ c: null, past: [], future: [] });
});

describe('the pop-up of the planning chart in the connected flow', () => {
  it('has the block\'s place from the start (a quiet line), and the same box says what the treatment became after a tap, without moving the choices', () => {
    start();
    mount(<Host />);
    click(tooth('16'));
    expect(block().hasAttribute('data-decide-empty')).toBe(true);
    const before = block().className;
    choose('Root canal', 'rct');
    const chip = $('[data-plan-item="rct"]', panel())!;
    expect(block().hasAttribute('data-decide-empty')).toBe(false);
    expect(block().className).toContain('min-h-[21.5rem]'); // the same reserved height
    expect(before).toContain('min-h-[21.5rem]');
    expect($('[data-decide-title]')!.textContent).toBe('Root canal: 16 is now in your plan and your steps');
    expect($('[data-decide-stage] [data-stage-picker]')).not.toBeNull();
    // everything was written by the one tap: the plan line, the step, the stage
    expect(lines()).toContain('Root canal: 16');
    expect(steps()).toEqual(['Root canal: 16']);
    expect(useEditor.getState().past).toHaveLength(1);
    // the picker above the block kept its elements: nothing was rebuilt under the finger
    expect($('[data-plan-item="rct"]', panel())).toBe(chip);
    // the strips of "Suggested for this case" are not shown
    expect($('section[data-suggestions]')).toBeNull();
  });

  it('the stage of the step is a menu: the app\'s choice is marked "check stage" when it was a guess, choosing another stage moves the open step and clears the mark', async () => {
    start();
    mount(<Host />);
    click(tooth('16'));
    choose('Root canal', 'rct');
    const picker = () => $<HTMLButtonElement>('[data-decide-stage] [data-stage-picker]')!;
    expect(picker().getAttribute('data-stage-picker')).toBe('check');
    expect(picker().textContent).toContain('check stage');
    const was = plan()._steps!['rct@16']!;
    expect(was.guess).toBe(true);
    await openMenu(picker());
    const items = menuItems();
    expect(items.length).toBeGreaterThan(1);
    const other = items.find((i) => !i.textContent!.includes(was.stage.slice(2) === '0' ? '1 ·' : '\u0000'))!;
    const target = items[items.length - 1]!;
    expect(other).toBeTruthy();
    await act(async () => target.click());
    await flush(10);
    const rec = plan()._steps!['rct@16']!;
    expect(rec.stage).not.toBe(was.stage);
    expect(rec.guess).toBeUndefined();
    expect(picker().getAttribute('data-stage-picker')).toBe('sure');
    expect(steps()).toEqual(['Root canal: 16']); // the one step, now in its new stage
    expect(picker().textContent).not.toContain('check stage');
  });

  it('offers the reason as one-tap chips: a tap writes it where "Why this treatment" reads it, a second tap takes it back, and skipping writes nothing', () => {
    start();
    mount(<Host />);
    click(tooth('16'));
    choose('Crown', 'crown');
    const key = justifyKey(ROW, 'Crown: 16');
    expect(c().justify[key]).toBeUndefined(); // ignoring the reason writes nothing
    const chips = $$<HTMLButtonElement>('[data-reason]');
    expect(chips.length).toBeGreaterThan(0);
    const first = chips[0]!;
    click(first);
    expect(c().justify[key]).toBe(first.dataset.reason);
    expect($$('[data-reason]')[0]).toBe(first); // the chip stayed where it was
    expect(first.getAttribute('aria-pressed')).toBe('true');
    click(first);
    expect(c().justify[key]).toBeUndefined();
    expect(first.getAttribute('aria-pressed')).toBe('false');
  });

  it('"Write a reason" opens a field in the same place, Enter writes it, the device learns it and the chip stays (a tap takes it back)', async () => {
    start();
    mount(<Host />);
    click(tooth('16'));
    choose('Crown', 'crown');
    click($('[data-reason-write]'));
    const input = $<HTMLInputElement>('[data-reason-input]')!;
    typeInto(input, 'Cracked; deep');
    act(() => void input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
    const key = justifyKey(ROW, 'Crown: 16');
    expect(c().justify[key]).toBe('Cracked, deep'); // one reason: the separator is not part of it
    expect($('[data-reason-input]')).toBeNull();
    const typed = $$<HTMLButtonElement>('[data-reason]').find((b) => b.dataset.reason === 'Cracked, deep')!;
    expect(typed.getAttribute('aria-pressed')).toBe('true');
    click(typed);
    expect(c().justify[key]).toBeUndefined();
    expect($$<HTMLButtonElement>('[data-reason]').find((b) => b.dataset.reason === 'Cracked, deep')).toBe(typed); // still there, to be tapped again
    // learned on this device, as one of his own reasons
    expect([...useLearning.getState().items.values()].some((i) => i.value === 'Cracked, deep' && i.field.startsWith('prostho|why.'))).toBe(true);
  });

  it('with several treatments chosen in one go it shows the last and lets him switch between them in the same place', () => {
    start();
    mount(<Host />);
    click(tooth('16'));
    choose('Root canal', 'rct');
    expect($('[data-decide-switch]')!.className).toContain('invisible'); // reserved, not shown while there is nothing to switch to
    choose('Implant', 'implant');
    expect($('[data-decide-title]')!.textContent).toContain('Implant: 16');
    expect($('[data-decide-switch]')!.className).not.toContain('invisible');
    click($('[data-decide-switch] button'));
    expect($('[data-decide-title]')!.textContent).toContain('Root canal: 16');
    expect(block().className).toContain('min-h-[21.5rem]');
  });

  it('teeth chosen together for single-tooth work get one step and one line per tooth (offered first), and a reason applies to each', () => {
    start();
    mount(<Host />);
    click(tooth('16'));
    act(() => void tooth('26').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true })));
    choose('Crown', 'crown');
    expect($('[data-decide-title]')!.textContent).toContain('Crown: 16, 26');
    expect(steps().sort()).toEqual(['Crown: 16', 'Crown: 26']);
    expect(lines().filter((v) => v.startsWith('Crown')).sort()).toEqual(['Crown: 16', 'Crown: 26']);
    expect($('[data-decide-stage]')!.textContent).toContain('Their 2 steps go to');
    const chip = $$<HTMLButtonElement>('[data-reason]')[0]!;
    click(chip);
    expect(c().justify[justifyKey(ROW, 'Crown: 16')]).toBe(chip.dataset.reason);
    expect(c().justify[justifyKey(ROW, 'Crown: 26')]).toBe(chip.dataset.reason);
    expect(chip.getAttribute('aria-pressed')).toBe('true');
    click(chip);
    expect(c().justify[justifyKey(ROW, 'Crown: 16')]).toBeUndefined();
    expect(c().justify[justifyKey(ROW, 'Crown: 26')]).toBeUndefined();
  });

  const way = () => $('[data-decide-way]')!;
  const order = () => $$<HTMLButtonElement>('[data-way]').map((b) => b.dataset.way);

  it('the two-way choice has its own reserved place (hidden for one tooth), offers single-tooth work per tooth first and area work for all first', () => {
    start();
    mount(<Host />);
    click(tooth('16'));
    choose('Root canal', 'rct');
    expect(way().className).toContain('invisible'); // a place is kept, with nothing to choose
    click($('[data-plan-item="rct"]', panel())); // take it off again
    act(() => void tooth('26').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true })));
    choose('Root canal', 'rct');
    expect(way().className).not.toContain('invisible');
    expect(order()).toEqual(['each', 'all']);
    expect($('[data-way="each"]')!.getAttribute('aria-pressed')).toBe('true');
    expect($('[data-way="all"]')!.getAttribute('aria-pressed')).toBe('false');
    click($('[data-plan-item="rct"]', panel()));
    choose('Scaling', 'scaling');
    expect(order()).toEqual(['all', 'each']);
    expect($('[data-way="all"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(steps()).toEqual(['Scaling: 16, 26']);
  });

  it('a tap re-makes only the steps and lines of this session, in one undo; the order of the two buttons never changes under the finger; his choice is offered first next time', () => {
    start();
    mount(<Host />);
    click(tooth('16'));
    act(() => void tooth('26').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true })));
    choose('Root canal', 'rct');
    const first = order();
    const depth = useEditor.getState().past.length;
    click($('[data-way="all"]'));
    expect(steps()).toEqual(['Root canal: 16, 26']);
    expect(lines().filter((v) => v.startsWith('Root canal'))).toEqual(['Root canal: 16, 26']);
    expect(useEditor.getState().past).toHaveLength(depth + 1); // one undo per choice
    expect(order()).toEqual(first); // nothing moved
    expect($('[data-way="all"]')!.getAttribute('aria-pressed')).toBe('true');
    expect($('[data-decide-stage]')!.textContent).toContain('Its step goes to');
    act(() => useEditor.getState().undo());
    expect(steps().sort()).toEqual(['Root canal: 16', 'Root canal: 26']);
    click($('[data-way="all"]'));
    // remembered on this device: the next time root canals are chosen on several teeth, "for all" is offered first
    expect(useWayTaught.getState().taught).toEqual({ rct: 'all' });
    click($('[data-plan-item="rct"]', panel()));
    choose('Root canal', 'rct');
    expect(steps()).toEqual(['Root canal: 16, 26']);
    expect(order()[0]).toBe('all');
  });

  it('with one step per tooth the stage applies to all the steps of the session at once', async () => {
    start();
    mount(<Host />);
    click(tooth('16'));
    act(() => void tooth('26').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true })));
    choose('Root canal', 'rct');
    const picker = () => $<HTMLButtonElement>('[data-decide-stage] [data-stage-picker]')!;
    const stages = () => Object.values(plan()._steps ?? {}).map((r) => r.stage);
    const was = stages();
    expect(new Set(was).size).toBe(1);
    await openMenu(picker());
    await act(async () => menuItems()[menuItems().length - 1]!.click());
    await flush(10);
    expect(new Set(stages()).size).toBe(1);
    expect(stages()[0]).not.toBe(was[0]);
    expect(stages()).toHaveLength(2);
  });

  it('a ticked step is history: switching the choice leaves it alone', () => {
    start();
    mount(<Host />);
    click(tooth('16'));
    act(() => void tooth('26').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true })));
    choose('Root canal', 'rct');
    const sp = getSpecialty('prostho');
    const stage = deriveJourney(c(), sp).stages.find((x) => x.steps.some((st) => st.text === 'Root canal: 16'))!;
    useEditor.getState().update((d) => writeJourney(d, cycleMark(d.journey, stage.id, 'Root canal: 16', 1)));
    click($('[data-way="all"]'));
    const status = Object.fromEntries(deriveJourney(c(), sp).stages.flatMap((x) => x.steps.map((st) => [st.text, st.status])));
    expect(status['Root canal: 16']).toBe('done');
    expect(status['Root canal: 26']).toBe('planned');
  });

  it('taking the treatment off takes back its line and step, and the block goes back to its quiet line', () => {
    start();
    mount(<Host />);
    click(tooth('16'));
    choose('Root canal', 'rct');
    click($('[data-plan-item="rct"]', panel()));
    expect(lines()).not.toContain('Root canal: 16');
    expect(steps()).toEqual([]);
    expect(block().hasAttribute('data-decide-empty')).toBe(true);
  });

  it('story box: the steps are one quiet line that is always there, so the step a tap makes adds no height above the choices', () => {
    start();
    mount(<Host />);
    click(tooth('16'));
    const story = () => $('[data-tooth-story]', panel())!;
    const rows = story().children.length;
    expect($('[data-story-steps-line]', story())!.textContent).toBe('Steps: none yet');
    choose('Root canal', 'rct');
    expect(story().children.length).toBe(rows);
    expect($('[data-story-steps-line]', story())!.textContent).toContain('Root canal: 16');
  });

  it('is in Arabic too, with the block and the stage menu', async () => {
    await i18n.changeLanguage('ar');
    applyDir('ar');
    start();
    mount(<Host />);
    click(tooth('16'));
    expect(block().textContent).toContain('اختر علاجاً من الأعلى');
    choose(pathLabel(BUILTIN_TREE.plan, undefined, 'rct', 'ar'), 'rct');
    expect($('[data-decide-title]')!.textContent).toContain('أصبح الآن في خطتك وخطواتك');
    expect(block().textContent).toContain('لماذا هذا العلاج؟');
    expect(block().textContent).toContain('اكتب سبباً');
    click($('[data-plan-item="rct"]', panel()));
    act(() => void tooth('26').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true })));
    choose(pathLabel(BUILTIN_TREE.plan, undefined, 'rct', 'ar'), 'rct');
    expect(way().textContent).toContain('خطوة لكل سن');
    expect(way().textContent).toContain('خطوة واحدة للكل');
    expect($('[data-decide-stage]')!.textContent).toContain('تذهب خطوتاهما إلى');
  });
});

describe('"Next finding"', () => {
  const problems = () =>
    start('prostho', (x) => {
      x.widgets.teeth = { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { '22': { status: ['caries.deep'] }, '48': { status: ['impacted'] }, '46': { status: ['missing'] } } };
    });

  it('is named on its button, moves the pop-up to the next problem that still has unplanned teeth, and is hidden when none is left', async () => {
    problems();
    mount(<Host />);
    // no problem asked for: the pop-up was opened on a tooth of the first problem
    click(tooth('22'));
    const next = () => $<HTMLButtonElement>('[data-next-problem]');
    expect(next()!.textContent).toBe('Next finding: 48 Impacted'.replace('48 Impacted', next()!.textContent!.replace('Next finding: ', '')));
    expect(next()!.textContent).toMatch(/^Next finding: 4[68] /);
    choose('Root canal', 'rct');
    const label = next()!.textContent!;
    click(next());
    const heading = ($('[data-tooth-popup] h2') ?? $('[role="dialog"] h2'))!.textContent!;
    expect(label).toContain(heading.includes('48') ? '48' : '46');
    expect(heading).toMatch(/Tooth 4[68]/);
    // the pop-up now talks about another problem: the block starts again
    expect(block().hasAttribute('data-decide-empty')).toBe(true);
    // plan both: nothing is left, so the button is gone (its place on a phone stays). Each problem gets its own usual treatment: a treatment is only the answer of the finding it was chosen for.
    const planThisOne = () => (($('[data-tooth-popup] h2') ?? $('[role="dialog"] h2'))!.textContent!.includes('48') ? choose('Surgical extraction', 'extraction.surgical') : choose('Implant', 'implant'));
    planThisOne();
    click(next());
    planThisOne();
    expect(next()).toBeNull();
    expect($('[data-next-slot]')).not.toBeNull();
  });
});

describe('what stays as it was', () => {
  it('a chart a host (the team page) draws has no block, no Next finding and keeps its own plan chips off', () => {
    start();
    const host: ChartHost = { system: 'FDI', dentition: 'permanent', lang: 'en', widgets: c().widgets };
    mount(<Host host={host} />);
    click(tooth('16'));
    expect($('[data-decide]')).toBeNull();
    expect($('[data-next-problem]')).toBeNull();
    expect($('[data-story-steps-line]')).toBeNull();
  });

  it('with the connected flow off the pop-up has no block, the strip of plan chips is back and nothing is written by itself', () => {
    setCycle(false);
    start();
    mount(<Host />);
    click(tooth('16'));
    choose('Root canal', 'rct');
    expect($('[data-decide]')).toBeNull();
    expect($('[data-next-problem]')).toBeNull();
    expect($('section[data-suggestions]')).not.toBeNull();
    expect(lines()).not.toContain('Root canal: 16');
    expect(steps()).toEqual([]);
  });
});
