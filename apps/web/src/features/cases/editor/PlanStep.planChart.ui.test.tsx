import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { getSpecialty, useEditor, useSpecialties } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { deleteUserDb, openUserDb } from '@/storage/db';
import { preloadEditors } from '@/features/specialties/widgets/editors';
import type { ClinicalConfig } from '@/features/specialties/widgets/clinicalConfig';
import { $, $$, click, flush, mount, setupDom, unmount } from '@/features/specialties/widgets/ui.testkit';
import { setCycle } from '@/test/cycleSwitch';
import { PlanStep } from './PlanStep';

const PLAN = { formatVersion: 1, teeth: { '18': { plan: ['extraction'] }, '28': { plan: ['extraction'] } } };

function startCase(specialty = 'ortho', mutate?: (c: ReturnType<typeof blankCase>) => void) {
  const c = blankCase(getSpecialty(specialty));
  mutate?.(c);
  useEditor.setState({ c, photos: [], past: [], future: [], save: 'saved' });
  return c;
}
const card = () => $('[data-plan-chart]');
/** The header of the chart's fold (a real button saying "Open the planning chart" / "Hide the chart"); none while the chart is locked open by a plan. */
const toggle = () => $<HTMLButtonElement>('[data-plan-chart] button[aria-expanded]');
/** The chart's code is preloaded here (the app loads it on demand): let the effects settle, then its teeth are on the page. */
const chartReady = async () => {
  await flush(30);
  expect($$('[data-fdi]')).toHaveLength(32);
};

beforeAll(async () => {
  setupDom();
  await openUserDb('plan-step-chart-test');
  await preloadEditors(['teethPlan']);
}, 120_000); // cold-loading a form can take a while under load
afterAll(() => deleteUserDb('plan-step-chart-test'));
beforeEach(async () => {
  setCycle(false); // the earlier ten steps: the step hosts the chart and its plan chips are offered as a strip
  await i18n.changeLanguage('en');
});
afterEach(async () => {
  setCycle(null);
  unmount();
  useSpecialties.setState({ custom: [] });
  await useEditor.getState().flush();
  useEditor.setState({ c: null, past: [], future: [] });
});

describe('Treatment plan step: the planning chart card', () => {
  it('sits under the step title as one line with an "Open the planning chart" button while nothing is planned', () => {
    startCase('ortho');
    mount(<PlanStep />);
    expect(card()!.getAttribute('data-plan-chart')).toBe('collapsed');
    expect(card()!.textContent).toContain('Treatment plan chart');
    expect(toggle()!.textContent).toContain('Open the planning chart');
    expect(toggle()!.getAttribute('aria-expanded')).toBe('false');
    expect(toggle()!.getAttribute('aria-controls')).toBeTruthy();
    expect($$('[data-fdi]')).toHaveLength(0); // the chart itself is not drawn yet
    // the card comes before the plan rows
    const rows = $$('input[aria-label]')[0];
    expect(card()!.compareDocumentPosition(rows) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('opens the chart on tap (loaded on demand), and can be hidden again while empty', async () => {
    startCase('ortho');
    mount(<PlanStep />);
    click(toggle());
    await chartReady();
    expect(card()!.getAttribute('data-plan-chart')).toBe('open');
    expect(toggle()!.textContent).toContain('Hide the chart');
    click(toggle());
    expect(card()!.getAttribute('data-plan-chart')).toBe('collapsed');
  });

  it('is open by itself when the case already holds a plan, and the chart cannot be hidden then', async () => {
    startCase('ortho', (c) => {
      c.widgets.teethPlan = structuredClone(PLAN);
    });
    mount(<PlanStep />);
    await chartReady();
    expect(card()!.getAttribute('data-plan-chart')).toBe('open');
    expect(toggle()).toBeNull(); // locked open: a title, no button
    expect($('[data-plan-summary]')!.textContent).toContain('Extraction');
  });

  it('is not shown for a specialty that does not list it, unless the case already holds a plan chart', () => {
    startCase('sleep');
    expect(getSpecialty('sleep').widgets).not.toContain('teethPlan');
    mount(<PlanStep />);
    expect(card()).toBeNull();
    unmount();
    startCase('sleep', (c) => {
      c.widgets.teethPlan = structuredClone(PLAN);
    });
    mount(<PlanStep />);
    expect(card()).toBeTruthy();
  });

  it('follows the dentist’s template: switched off there, it is not offered', () => {
    const base = getSpecialty('ortho');
    const clinical: ClinicalConfig = { v: 1, baseTools: [...base.widgets], tools: base.widgets.map((id) => ({ id, on: id !== 'teethPlan' })) };
    useSpecialties.setState({ custom: [{ ...base, widgets: base.widgets.filter((w) => w !== 'teethPlan'), clinical, builtIn: false } as never] });
    startCase('ortho');
    expect(getSpecialty('ortho').widgets).not.toContain('teethPlan');
    mount(<PlanStep />);
    expect(card()).toBeNull();
  });

  it('keeps its plan chips in the plan rows above and below it', async () => {
    startCase('ortho', (c) => {
      c.widgets.teethPlan = structuredClone(PLAN);
    });
    mount(<PlanStep />);
    await chartReady();
    const chip = $$<HTMLButtonElement>('section[data-suggestions] li > button:first-child').find((b) => b.textContent!.includes('Extraction: 18, 28'))!;
    click(chip);
    expect(useEditor.getState().c!.plan.find((r) => r.label === 'Extractions')!.values).toEqual(['Extraction: 18, 28']);
    await flush();
    expect(document.body.textContent).toContain('Extraction: 18, 28');
  });
});
