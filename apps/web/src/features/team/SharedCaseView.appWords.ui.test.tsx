import { Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { chipKey } from '@/lib/chipAlias';
import { slotKey } from '@/features/templates/identity';
import { forgetSeenMemory } from './seen';
import { ME, NOW, asRole, flush, harness, plugSampleStore, resetTeamTest, setLanguage, setTeams } from './testKit';
import type { JournalEntry } from './journal';
import type { SharedCase } from './store';
import { tourBus } from './tour/hook';
import SharedCaseView from './SharedCaseView';

/**
 * The names the APP wrote into a shared case (a step "تاج: 16", a plan line, a finding) follow the language in use on the team page, for display only: the ticks, the
 * suggestions and the journal keep the text the case was saved with, and what the dentist typed is printed as it is.
 */

const h = harness();
const page = (
  <Routes>
    <Route path="/cases/shared/:id" element={<SharedCaseView />} />
    <Route path="/cases/shared" element={<div>list page</div>} />
  </Routes>
);

type Body = SharedCase['body'];
const tag = (text: string, hl = false) => ({ text, hl });
const CROWN_AR = 'تاج: 16';
const EXTRACT_AR = 'خلع: 18';
const TYPED = 'Crown for the front';
const PAIN = 'Pain on biting';

/** The sample root canal (the viewer owns stage p:2), with its last stage, its plan row, its findings and its problem list written by the app in Arabic, plus words the dentist typed. */
const written = (b: Body): void => {
  // the earlier phases are emptied so that the app's crown step is the case's next step
  b.steps = { '0': [], '1': [], '2': [tag(CROWN_AR), tag(EXTRACT_AR), tag(TYPED)] };
  b.findings = [{ text: 'مفقود: 16', flag: true }, { text: PAIN, flag: false }];
  const sp = getSpecialty('endo');
  b.problem = { [slotKey(sp.problem[0]!, 0)]: [tag('مفقود: 16'), tag('Bruxism at night')] };
  b.plan = b.plan.map((r) => (r.label === 'Technique' ? { ...r, values: [CROWN_AR, TYPED] } : r));
};
const seeded =
  (...more: Array<(c: SharedCase) => SharedCase>) =>
  (c: SharedCase): SharedCase => {
    const body = structuredClone(c.body);
    written(body);
    return more.reduce((x, f) => f(x), { ...c, body });
  };
/** The viewer ticked the crown step earlier (so the activity has a line about it). */
const tickedCrown = (c: SharedCase): SharedCase => ({
  ...c,
  journals: [...c.journals, [{ id: 'tst000000001', at: NOW, by: ME, type: 'step_status', stageId: 'p:2', stepKey: chipKey(CROWN_AR), status: 'done', doneAt: NOW } as JournalEntry]],
});

const stage = (id: string) => h.q(`[data-stage="${id}"]`)!;
const stepRow = (text: string) => stage('p:2').querySelector<HTMLElement>(`[data-step="${chipKey(text)}"]`)!;
const text = (sel: string) => h.q(sel)?.textContent ?? '';
const tabTo = async (name: 'overview' | 'diagnose' | 'plan' | 'track' | 'activity') => {
  await h.click(h.q(`[data-testid="team-tab-${name}"]`));
  await flush();
};
const within = (el: HTMLElement, label: string | RegExp) => [...el.querySelectorAll<HTMLElement>('button')].find((b) => (typeof label === 'string' ? (b.textContent ?? '').trim() === label : label.test(b.textContent ?? '')));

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

describe('Overview: the next step', () => {
  it('prints the step the app wrote in the language in use, in the strip and in the header, and the language can be switched while the page is open', async () => {
    plugSampleStore(seeded());
    await h.mount(page, '/cases/shared/sample-1');
    expect(text('[data-testid="next-step-text"] strong')).toBe('Crown: 16');
    expect(text('[data-testid="team-next"]')).toContain('Crown: 16');
    await setLanguage('ar');
    await flush();
    expect(text('[data-testid="next-step-text"] strong')).toBe(CROWN_AR);
    expect(text('[data-testid="team-next"]')).toContain(CROWN_AR);
    expect(text('[data-testid="team-next"]')).not.toContain('Crown');
    await setLanguage('en');
    await flush();
    expect(text('[data-testid="next-step-text"] strong')).toBe('Crown: 16');
  });

  it('Mark done still ticks the step by the text it was saved with', async () => {
    const { store } = plugSampleStore(seeded());
    const append = vi.spyOn(store, 'append');
    await h.mount(page, '/cases/shared/sample-1');
    await h.click(h.q('[data-testid="next-mark-done"]'));
    await flush();
    expect(append).toHaveBeenCalledTimes(1);
    expect(append.mock.calls[0]![1]).toMatchObject({ type: 'step_status', stageId: 'p:2', stepKey: chipKey(CROWN_AR), status: 'done' });
    // the next step is the second one the app wrote
    expect(text('[data-testid="next-step-text"] strong')).toBe('Extraction: 18');
  });
});

describe('Track', () => {
  it('prints the rows, their accessible names and the "Next" line in the language in use; a typed step is printed as it is', async () => {
    plugSampleStore(seeded());
    await h.mount(page, '/cases/shared/sample-1?tab=track');
    // a colleague who owns the stage has the next step in their own strip (the "Next" line is for everyone else, see below)
    expect(text('[data-testid="next-step-text"] strong')).toBe('Crown: 16');
    expect(stepRow(CROWN_AR).textContent).toContain('Crown: 16');
    expect(stepRow(CROWN_AR).querySelector('button')!.getAttribute('aria-label')).toBe('Crown: 16: planned. Tap to change.');
    expect(stepRow(EXTRACT_AR).textContent).toContain('Extraction: 18');
    expect(stepRow(TYPED).textContent).toContain(TYPED);
    await setLanguage('ar');
    await flush();
    expect(stepRow(CROWN_AR).textContent).toContain(CROWN_AR);
    expect(stepRow(EXTRACT_AR).textContent).toContain(EXTRACT_AR);
    expect(stepRow(CROWN_AR).textContent).not.toContain('Crown');
    expect(stepRow(CROWN_AR).querySelector('button')!.getAttribute('aria-label')).toContain(CROWN_AR);
    expect(stepRow(TYPED).textContent).toContain(TYPED);
  });

  it('a tap on the row ticks the step by its stored text, whatever language it is printed in', async () => {
    const { store } = plugSampleStore(seeded());
    const append = vi.spyOn(store, 'append');
    await h.mount(page, '/cases/shared/sample-1?tab=track');
    await h.click(stepRow(EXTRACT_AR).querySelector('button'));
    await flush();
    expect(append.mock.calls[0]![1]).toMatchObject({ type: 'step_status', stageId: 'p:2', stepKey: chipKey(EXTRACT_AR), status: 'done' });
    expect(stepRow(EXTRACT_AR).dataset.status).toBe('done');
    await setLanguage('ar');
    await flush();
    expect(stepRow(EXTRACT_AR).dataset.status).toBe('done');
    expect(stepRow(EXTRACT_AR).textContent).toContain(EXTRACT_AR);
  });

  it('a comment on the stage goes to the stage, and the stage keeps its steps', async () => {
    const { store } = plugSampleStore(seeded());
    const append = vi.spyOn(store, 'append');
    await h.mount(page, '/cases/shared/sample-1?tab=track');
    await h.click(within(stage('p:2'), /^Comments/));
    await h.type(h.q('textarea'), 'The crown is ready.');
    await h.click(h.btn('Send'));
    await flush();
    expect(append.mock.calls[0]![1]).toMatchObject({ type: 'comment', stageId: 'p:2', text: 'The crown is ready.' });
  });
});

describe('Track, for a viewer', () => {
  it('the "Next" line prints the step in the language in use', async () => {
    plugSampleStore(seeded(asRole('viewer')));
    await h.mount(page, '/cases/shared/sample-1?tab=track');
    expect(text('[data-testid="track-next"]')).toContain('Crown: 16');
    await setLanguage('ar');
    await flush();
    expect(text('[data-testid="track-next"]')).toContain(CROWN_AR);
    expect(text('[data-testid="track-next"]')).not.toContain('Crown');
  });
});

describe('Plan', () => {
  it('prints the treatment steps, the plan line and the problems in the language in use; typed words stay', async () => {
    plugSampleStore(seeded());
    await h.mount(page, '/cases/shared/sample-1?tab=plan');
    const steps = text('[data-testid="plan-steps"]');
    expect(steps).toContain('Crown: 16');
    expect(steps).toContain('Extraction: 18');
    expect(steps).toContain(TYPED);
    const plan = h.all('[data-plan-value]').map((e) => e.textContent);
    expect(plan.some((x) => x!.startsWith('Crown'))).toBe(true);
    expect(plan.some((x) => x!.startsWith(TYPED))).toBe(true);
    await setLanguage('ar');
    await flush();
    expect(text('[data-testid="plan-steps"]')).toContain(CROWN_AR);
    expect(text('[data-testid="plan-steps"]')).not.toContain('Crown: 16');
    expect(text('[data-testid="plan-steps"]')).toContain(TYPED);
    expect(h.all('[data-plan-value]').some((e) => (e.textContent ?? '').startsWith('تاج'))).toBe(true);
    expect(h.all('[data-plan-value]').some((e) => (e.textContent ?? '').startsWith(TYPED))).toBe(true);
  });

  it('the suggestion sheet lists the steps in the language in use and sends the stored text', async () => {
    const { store } = plugSampleStore(seeded());
    const append = vi.spyOn(store, 'append');
    await h.mount(page, '/cases/shared/sample-1?tab=track');
    await h.click(within(stage('p:2'), 'Suggest a change'));
    const labels = h.all('input[type="checkbox"]').map((c) => c.closest('label')?.textContent);
    expect(labels).toEqual(['Crown: 16', 'Extraction: 18', TYPED]);
    await h.click(h.all('input[type="checkbox"]').find((c) => c.closest('label')?.textContent === 'Crown: 16'));
    await h.type(h.q('textarea'), 'It is not needed.');
    await h.click(h.btn('Send suggestion'));
    await flush(60);
    expect(append.mock.calls[0]![1]).toMatchObject({ type: 'proposal', target: { kind: 'stage_steps', stageId: 'p:2' }, change: { remove: [CROWN_AR] }, reason: 'It is not needed.' });
    await tabTo('overview');
    const card = h.all('[data-proposal]').find((c) => c.textContent?.includes('It is not needed.'))!;
    expect(card.textContent).toContain('take “Crown: 16” out of');
    await setLanguage('ar');
    await flush();
    const card2 = h.all('[data-proposal]').find((c) => c.textContent?.includes('It is not needed.'))!;
    expect(card2.textContent).toContain(`“${CROWN_AR}”`);
  });
});

describe('Diagnose', () => {
  it('prints the findings and the problem chips in the language in use; typed words stay', async () => {
    plugSampleStore(seeded());
    await h.mount(page, '/cases/shared/sample-1?tab=diagnose');
    expect(text('[data-testid="findings"]')).toContain('Missing: 16');
    expect(text('[data-testid="findings"]')).toContain(PAIN);
    expect(text('[data-testid="problem-list"]')).toContain('Missing: 16');
    expect(text('[data-testid="problem-list"]')).toContain('Bruxism at night');
    await setLanguage('ar');
    await flush();
    expect(text('[data-testid="findings"]')).toContain('مفقود: 16');
    expect(text('[data-testid="findings"]')).not.toContain('Missing');
    expect(text('[data-testid="findings"]')).toContain(PAIN);
    expect(text('[data-testid="problem-list"]')).toContain('مفقود: 16');
    expect(text('[data-testid="problem-list"]')).toContain('Bruxism at night');
  });
});

describe('Activity', () => {
  it('names the step a tick was about in the language in use, and the row still opens its stage', async () => {
    plugSampleStore(seeded(tickedCrown));
    await h.mount(page, '/cases/shared/sample-1?tab=activity');
    const row = h.all('[data-activity="step"]').find((r) => r.textContent?.includes('Crown: 16'));
    expect(row).toBeDefined();
    await setLanguage('ar');
    await flush();
    const rowAr = h.all('[data-activity="step"]').find((r) => r.textContent?.includes(CROWN_AR));
    expect(rowAr).toBeDefined();
    expect(rowAr!.querySelector('button')!.getAttribute('aria-label')).toContain(CROWN_AR);
    await h.click(rowAr!.querySelector('button'));
    await flush();
    expect(h.q('[data-testid="team-panel-track"]')).not.toBeNull();
  });
});

describe('opening the page', () => {
  it('writes nothing: no journal entry, and the shared case is the same after the language is switched', async () => {
    const { store, kv } = plugSampleStore(seeded(tickedCrown));
    const append = vi.spyOn(store, 'append');
    const before = JSON.stringify((await store.open('sample-1')).body);
    const rows = JSON.stringify([...kv.rows.entries()]);
    await h.mount(page, '/cases/shared/sample-1');
    for (const name of ['track', 'plan', 'diagnose', 'activity', 'overview'] as const) await tabTo(name);
    await setLanguage('ar');
    await flush();
    for (const name of ['track', 'plan', 'diagnose', 'activity', 'overview'] as const) await tabTo(name);
    expect(append).not.toHaveBeenCalled();
    expect(JSON.stringify((await store.open('sample-1')).body)).toBe(before);
    expect(JSON.stringify([...kv.rows.entries()])).toBe(rows);
  });
});
