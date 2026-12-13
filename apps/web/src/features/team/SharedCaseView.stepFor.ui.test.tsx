import { Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { slotKey } from '@/features/templates/identity';
import { markKey } from '@/features/cases/journey';
import { forgetSeenMemory } from './seen';
import { flush, harness, plugSampleStore, resetTeamTest, setLanguage, setTeams } from './testKit';
import type { SharedCase } from './store';
import { tourBus } from './tour/hook';
import SharedCaseView from './SharedCaseView';

/** The team page's Track tab says, quietly and read-only, which problem each step is for; the Plan tab's problems wear the same dots. */
const h = harness();
const page = (
  <Routes>
    <Route path="/cases/shared/:id" element={<SharedCaseView />} />
    <Route path="/cases/shared" element={<div>list page</div>} />
  </Routes>
);
const tag = (text: string) => ({ text, hl: false });
const BRUX = 'Bruxism at night';
const SPLINT = 'Night guard';
const CLEAN = 'Cleaning';
const OTHER = 'Impression';

const seeded = (c: SharedCase): SharedCase => {
  const body = structuredClone(c.body);
  const sp = getSpecialty('endo');
  body.steps = { '0': [], '1': [], '2': [tag(SPLINT), tag(CLEAN), tag(OTHER)] };
  body.problem = { [slotKey(sp.problem[0]!, 0)]: [tag(BRUX), tag('Pain on biting')] };
  body.journey = { v: 1, for: { [markKey('p:2', SPLINT)]: ['c:bruxism at night'], [markKey('p:2', CLEAN)]: ['*'] } };
  return { ...c, body };
};
const stage = () => h.q('[data-stage="p:2"]')!;
const stepRow = (text: string) => stage().querySelector<HTMLElement>(`[data-step="${text.toLowerCase()}"]`)!;
const tabTo = async (name: 'plan' | 'track') => {
  await h.click(h.q(`[data-testid="team-tab-${name}"]`));
  await flush();
};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  await setLanguage('en');
  setTeams(true);
  forgetSeenMemory();
});
afterEach(async () => {
  await h.unmount();
  resetTeamTest();
  tourBus.open = null;
  await setLanguage('en');
  vi.restoreAllMocks();
});

describe('Track on the team page', () => {
  it('a step says which problem it is for (with the problem\'s dot), or that it is for the whole treatment; a step nobody linked says nothing, and nothing can be changed here', async () => {
    plugSampleStore(seeded);
    await h.mount(page, '/cases/shared/sample-1?tab=track');
    const line = stepRow(SPLINT).querySelector<HTMLElement>('[data-step-for]')!;
    expect(line.textContent).toBe(`for${BRUX}`);
    expect(line.querySelector('[data-problem-dot]')).not.toBeNull();
    expect(stepRow(CLEAN).querySelector('[data-step-for]')!.textContent).toBe('for the whole treatment');
    expect(stepRow(OTHER).querySelector('[data-step-for]')).toBeNull();
    expect(stepRow(OTHER).querySelector('[data-link-ask]')).toBeNull();
    expect(stage().querySelector('[data-link-quiet]')).toBeNull();
  });

  it('is in Arabic too', async () => {
    plugSampleStore(seeded);
    await setLanguage('ar');
    await h.mount(page, '/cases/shared/sample-1?tab=track');
    expect(stepRow(SPLINT).querySelector('[data-step-for]')!.textContent!.startsWith('لعلاج')).toBe(true);
    expect(stepRow(CLEAN).querySelector('[data-step-for]')!.textContent).toBe('لكامل العلاج');
  });
});

describe('Plan on the team page', () => {
  it('the problems wear their dots in the order of the problem list, the same colour as under their steps', async () => {
    plugSampleStore(seeded);
    await h.mount(page, '/cases/shared/sample-1?tab=plan');
    await tabTo('plan');
    const dots = [...document.querySelectorAll<HTMLElement>('[data-testid="plan-problems-wrap"] [data-problem-dot]')].map((d) => d.getAttribute('data-problem-dot'));
    expect(dots.length).toBeGreaterThan(0);
    expect(dots[0]).toBe('1');
    const planDot = [...document.querySelectorAll<HTMLElement>('[data-testid="plan-problems-wrap"] [data-problem-row]')].find((r) => r.textContent?.includes(BRUX))?.querySelector('[data-problem-dot]')?.getAttribute('data-problem-dot');
    await tabTo('track');
    const trackDot = stepRow(SPLINT).querySelector('[data-problem-dot]')!.getAttribute('data-problem-dot');
    expect(planDot).toBe(trackDot);
  });
});
