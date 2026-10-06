import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { deleteUserDb, openUserDb } from '@/storage/db';
import { $, $$, button, click, mount, setupDom, unmount } from '@/features/specialties/widgets/ui.testkit';
import { PlanStep } from './PlanStep';

const PLAN = { formatVersion: 1, teeth: { '14': { plan: ['extraction'] }, '24': { plan: ['extraction'] } } };

function startCase(specialty = 'ortho', mutate?: (c: ReturnType<typeof blankCase>) => void) {
  const c = blankCase(getSpecialty(specialty));
  mutate?.(c);
  useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved' });
  return c;
}
const group = () => $('[role="group"]')!;
const types = () => $$<HTMLButtonElement>('button[data-case-type]');
const type = (name: string) => types().find((b) => b.textContent === name)!;
const hint = () => $('[data-case-type-hint]');

beforeAll(async () => {
  setupDom();
  await openUserDb('plan-step-casetype-test');
});
afterAll(() => deleteUserDb('plan-step-casetype-test'));
beforeEach(async () => {
  await i18n.changeLanguage('en');
});
afterEach(async () => {
  unmount();
  await useEditor.getState().flush();
  useEditor.setState({ c: null, past: [], future: [] });
});

describe('Treatment plan step: the case type is a toggle group', () => {
  it('a new case has no case type: nothing is pressed and a visible "Not set" says so', () => {
    startCase();
    mount(<PlanStep />);
    expect(useEditor.getState().c!.casetype).toBe('');
    expect(types().map((b) => b.textContent)).toEqual(['Extraction Case', 'Non-Extraction Case', 'Therapeutic Diagnosis']);
    expect(types().map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'false']);
    expect($('[data-case-type-unset]')!.textContent).toBe('Not set');
  });

  it('tapping a type sets it; tapping the pressed one clears it (one undo step); tapping another switches', () => {
    startCase();
    mount(<PlanStep />);
    click(type('Non-Extraction Case'));
    expect(useEditor.getState().c!.casetype).toBe('Non-Extraction Case');
    expect(type('Non-Extraction Case').getAttribute('aria-pressed')).toBe('true');
    expect($('[data-case-type-unset]')).toBeNull();
    click(type('Extraction Case'));
    expect(useEditor.getState().c!.casetype).toBe('Extraction Case');
    expect(type('Non-Extraction Case').getAttribute('aria-pressed')).toBe('false');
    const past = useEditor.getState().past.length;
    click(type('Extraction Case'));
    expect(useEditor.getState().c!.casetype).toBe('');
    expect(useEditor.getState().past.length).toBe(past + 1);
    expect($('[data-case-type-unset]')).toBeTruthy();
    useEditor.getState().undo();
    expect(useEditor.getState().c!.casetype).toBe('Extraction Case');
  });

  it('is made of real buttons (keyboard: Tab, then Space or Enter), 44 px tall, in a labelled group', () => {
    startCase();
    mount(<PlanStep />);
    expect(group().getAttribute('aria-label')).toBe('Case type');
    for (const b of types()) {
      expect(b.tagName).toBe('BUTTON');
      expect(b.getAttribute('type')).toBe('button');
      expect(b.className).toContain('min-h-11');
    }
  });

  it('keeps a saved case type as it is (a case from before keeps its value)', () => {
    startCase('ortho', (c) => void (c.casetype = 'Extraction Case'));
    mount(<PlanStep />);
    expect(type('Extraction Case').getAttribute('aria-pressed')).toBe('true');
    expect(useEditor.getState().c!.casetype).toBe('Extraction Case');
  });

  it('never erases a saved value the specialty no longer lists', () => {
    startCase('ortho', (c) => void (c.casetype = 'Old custom type'));
    mount(<PlanStep />);
    expect(types().every((b) => b.getAttribute('aria-pressed') === 'false')).toBe(true);
    expect(useEditor.getState().c!.casetype).toBe('Old custom type');
  });

  it('is in Arabic too: the words, and the hint with its teeth', async () => {
    await i18n.changeLanguage('ar');
    startCase('ortho', (c) => void (c.widgets.teethPlan = structuredClone(PLAN)));
    mount(<PlanStep />);
    expect($('[data-case-type-unset]')!.textContent).toBe('غير محدد');
    expect(hint()!.textContent).toContain('14, 24');
  });
});

describe('Treatment plan step: the case-type hint', () => {
  it('offers the extraction type with the planned teeth, and a tap on its button sets it, after which the line is gone', () => {
    startCase('ortho', (c) => void (c.widgets.teethPlan = structuredClone(PLAN)));
    mount(<PlanStep />);
    expect(hint()!.textContent).toContain('The tooth chart plans extractions on');
    expect(hint()!.textContent).toContain('14, 24');
    click(button('Use Extraction Case', hint()!));
    expect(useEditor.getState().c!.casetype).toBe('Extraction Case');
    expect(type('Extraction Case').getAttribute('aria-pressed')).toBe('true');
    expect(hint()).toBeNull();
  });

  it('offers the non-extraction type when the chart plans other treatment only', () => {
    startCase('ortho', (c) => void (c.widgets.teethPlan = { formatVersion: 1, teeth: { '16': { plan: ['crown'] } } }));
    mount(<PlanStep />);
    expect(hint()!.textContent).toContain('plans treatment with no extractions');
    click(button('Use Non-Extraction Case', hint()!));
    expect(useEditor.getState().c!.casetype).toBe('Non-Extraction Case');
  });

  it('comes back when the case type differs from what the chart says, and not at all without a chart', () => {
    startCase('ortho', (c) => {
      c.casetype = 'Non-Extraction Case';
      c.widgets.teethPlan = structuredClone(PLAN);
    });
    mount(<PlanStep />);
    expect(hint()).toBeTruthy();
    unmount();
    startCase('ortho');
    mount(<PlanStep />);
    expect(hint()).toBeNull();
  });
});
