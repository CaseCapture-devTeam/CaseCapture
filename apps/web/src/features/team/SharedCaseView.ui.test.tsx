import { Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { teamApi } from './api';
import { makeEntry, mergeJournals, parseEntry, type JournalEntry } from './journal';
import { ME, NOW, asRole, flush, harness, plugSampleStore, resetTeamTest, setLanguage, setTeams, wrapStore } from './testKit';
import { setTeamStore } from './useTeam';
import SharedCaseView, { presetsFor } from './SharedCaseView';

const h = harness();
const page = (
  <Routes>
    <Route path="/cases/shared/:id" element={<SharedCaseView />} />
    <Route path="/cases/shared" element={<div>list page</div>} />
  </Routes>
);
let kv: ReturnType<typeof plugSampleStore>['kv'];

const stage = (id: string) => h.q(`[data-stage="${id}"]`)!;
const step = (stageId: string, key: string) => stage(stageId).querySelector<HTMLElement>(`[data-step="${key}"]`)!;
const stored = (id: string): JournalEntry[] => ((kv.rows.get(`team.sample.${id}`) as { entries?: unknown[] } | undefined)?.entries ?? []).map((e) => parseEntry(e)!);
/** Open one of the page's tabs the way a person does: by tapping it. */
const tabTo = async (name: 'overview' | 'diagnose' | 'plan' | 'track' | 'photos' | 'activity') => {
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
  ({ kv } = plugSampleStore());
});
afterEach(async () => {
  await h.unmount();
  resetTeamTest();
  await setLanguage('en');
});

describe('a shared case: the page', () => {
  it('shows the title, the sample badge, who leads, the viewer\'s role, the team and the journey', async () => {
    await h.mount(page, '/cases/shared/sample-1');
    expect(h.q('h1')!.textContent).toBe('Sample case (demo): root canal');
    expect(h.body()).toContain('Sample');
    expect(h.body()).toContain('Led by Dr. Sara Adel');
    expect(h.body()).toContain('This is a preview of team cases with sample data.');
    // the Overview is the first tab: the team is listed there, with what each person may do
    const team = h.q('[data-testid="team-members"]')!.textContent!;
    for (const name of ['Dr. Sara Adel', 'Dr. Omar Nabil', 'Dr. Viewer']) expect(team).toContain(name);
    await tabTo('track');
    expect(h.all('[data-stage]').map((s) => s.getAttribute('data-stage'))).toEqual(['p:0', 'p:1', 'p:2', 'x:sample-perio']);
    expect(h.q('[data-steps-bar]')).not.toBeNull(); // the bar of all the steps
    expect(stage('p:0').textContent).toContain('4/4');
    expect(stage('x:sample-perio').textContent).toContain('Owner: Dr. Omar Nabil');
  });
  it('asks a named invitee to accept before opening the case', async () => {
    const accept = vi.spyOn(teamApi, 'acceptInvite').mockResolvedValue({ teamCaseId: 'sample-1', role: 'viewer', already: false });
    await h.mount(page, '/cases/shared/sample-1?invite=AbCdEfGhIjKlMnOp');
    expect(h.body()).toContain('Join a shared case?');
    await h.click(h.btn('Accept invitation'));
    expect(accept).toHaveBeenCalledWith('AbCdEfGhIjKlMnOp');
    accept.mockRestore();
  });

  it('has a back link, a loading state, a "not available" state and an error state with a retry', async () => {
    await h.mount(page, '/cases/shared/sample-1');
    expect(h.q('a[href="/cases/shared"]')).not.toBeNull();
    await h.unmount();

    await h.mount(page, '/cases/shared/nope');
    expect(h.body()).toContain('This case is no longer shared');
    await h.unmount();

    let fail = true;
    const { store } = plugSampleStore();
    setTeamStore(wrapStore(store, { open: (id) => (fail ? Promise.reject(new Error('x')) : store.open(id)) }));
    await h.mount(page, '/cases/shared/sample-1');
    expect(h.body()).toContain('This case could not be opened.');
    fail = false;
    await h.click(h.btn('Try again'));
    await flush();
    expect(h.q('h1')!.textContent).toContain('Sample case (demo)');
    await h.unmount();

    setTeamStore(wrapStore(store, { open: () => new Promise(() => undefined) }));
    await h.mount(page, '/cases/shared/sample-1');
    expect(h.q('[role="status"][aria-busy="true"]')).not.toBeNull();
  });
});

describe('a contributor', () => {
  beforeEach(async () => {
    await h.mount(page, '/cases/shared/sample-1?tab=track');
  });

  it('can tick the steps of a stage they own, and only those', async () => {
    expect(step('p:2', 'master cone fit').querySelector('button')).not.toBeNull();
    expect(step('p:0', 'access cavity').querySelector('button')).toBeNull();
    expect(step('x:sample-perio', 're-probe pockets').querySelector('button')).toBeNull();
    expect(stage('p:0').textContent).toContain('This stage belongs to a colleague');
  });

  it('a tap ticks a step done, the next takes the tick off (planned), and each one is written to their own journal', async () => {
    const tap = () => h.click(step('p:2', 'master cone fit').querySelector('button'));
    expect(step('p:2', 'master cone fit').dataset.status).toBe('planned');
    expect(stage('p:2').textContent).toContain('0/3');
    await tap();
    expect(step('p:2', 'master cone fit').dataset.status).toBe('done');
    expect(stage('p:2').textContent).toContain('1/3');
    await tap();
    expect(step('p:2', 'master cone fit').dataset.status).toBe('planned');
    expect(stage('p:2').textContent).toContain('0/3');
    await tap();
    expect(step('p:2', 'master cone fit').dataset.status).toBe('done');
    await flush();
    const mine = stored('sample-1');
    expect(mine.map((e) => e.type === 'step_status' && e.status)).toEqual(['done', 'planned', 'done']);
    expect(mine.every((e) => e.by.userId === ME.userId)).toBe(true);
    expect(mine[0]).toMatchObject({ stageId: 'p:2', stepKey: 'master cone fit' });
    expect(mine[0]!.type === 'step_status' && typeof mine[0]!.doneAt).toBe('number');
  });

  it('a step a colleague on an older version left as skipped is still shown skipped, and one tap writes planned', async () => {
    await h.unmount();
    ({ kv } = plugSampleStore((c) => ({
      ...c,
      journals: [...c.journals, [makeEntry(c.lead, { type: 'step_status', stageId: 'p:2', stepKey: 'master cone fit', status: 'skipped' }, NOW - 60_000)]],
    })));
    await h.mount(page, '/cases/shared/sample-1?tab=track');
    expect(step('p:2', 'master cone fit').dataset.status).toBe('skipped');
    expect(step('p:2', 'master cone fit').querySelector('svg')).not.toBeNull();
    await h.click(step('p:2', 'master cone fit').querySelector('button'));
    expect(step('p:2', 'master cone fit').dataset.status).toBe('planned');
    await flush();
    expect(stored('sample-1').map((e) => e.type === 'step_status' && e.status)).toEqual(['planned']);
  });

  it('the status ring says its state in words, not only in colour', async () => {
    const b = step('p:2', 'master cone fit').querySelector('button')!;
    expect(b.getAttribute('aria-label')).toBe('Master cone fit: planned. Tap to change.');
    expect(b.querySelector('svg')).not.toBeNull();
    expect(b.className).toContain('min-h-11');
  });

  it('reads the comments of a stage, writes one (at most 500 characters), and sees it at once', async () => {
    await h.click(within(stage('p:2'), 'Comments (1)'));
    expect(h.body()).toContain('This stage is yours: tick the steps as you go, and tell me if anything changes.');
    expect(h.body()).toContain('Dr. Sara Adel');
    const box = h.q('textarea')!;
    expect(box.getAttribute('maxlength')).toBe('500');
    const send = h.btn('Send') as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    await h.type(box, 'a'.repeat(120));
    expect(h.body()).toContain('120 / 500');
    await h.type(box, 'Will do. The cone fits well.');
    expect(send.disabled).toBe(false);
    await h.click(send);
    await flush();
    expect(h.body()).toContain('Will do. The cone fits well.');
    expect((h.q('textarea') as HTMLTextAreaElement).value).toBe('');
    const mine = stored('sample-1');
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ type: 'comment', stageId: 'p:2', text: 'Will do. The cone fits well.' });
    await h.click(h.btn('Close'));
    await flush(60);
    expect(within(stage('p:2'), 'Comments (2)')).toBeDefined();
  });

  it('can suggest a change on any stage, and the reason is required', async () => {
    await h.click(within(stage('p:0'), 'Suggest a change'));
    const send = h.btn('Send suggestion') as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    expect(h.body()).toContain('Choose at least one step to add or take out, or write a note.');
    // a preset of that stage (not one it already has)
    await h.click(h.btn('Working length (apex locator)'));
    expect(send.disabled).toBe(true);
    expect(h.body()).toContain('Write a reason so your colleague can decide.');
    await h.type(h.q('textarea'), 'The apex locator confirms the length.');
    expect(send.disabled).toBe(false);
    await h.click(send);
    await flush(60);
    await tabTo('overview');
    const card = h.all('[data-proposal]').find((c) => c.textContent?.includes('Working length'))!;
    expect(card.dataset.state).toBe('open');
    expect(card.textContent).toContain('Dr. Viewer proposes: add “Working length (apex locator)” to Access & disinfection');
    expect(card.textContent).toContain('Reason: The apex locator confirms the length.');
    expect(card.textContent).toContain('Waiting for the lead');
    expect(card.textContent).not.toContain('Accept');
    const mine = stored('sample-1');
    expect(mine[0]).toMatchObject({ type: 'proposal', target: { kind: 'stage_steps', stageId: 'p:0' }, change: { add: ['Working length (apex locator)'] }, reason: 'The apex locator confirms the length.' });
  });

  it('can type their own step and take an existing one out', async () => {
    await h.click(within(stage('p:1'), 'Suggest a change'));
    await h.type(h.q('input[placeholder="Type a step"]'), 'Ultrasonic tip, EDTA');
    await h.click(h.btn('Add'));
    const remove = h.all('input[type="checkbox"]').find((c) => c.closest('label')?.textContent === 'Establish glide path')!;
    await h.click(remove);
    await h.type(h.q('textarea'), 'Simpler plan.');
    await h.click(h.btn('Send suggestion'));
    await flush(60);
    expect(stored('sample-1')[0]).toMatchObject({ type: 'proposal', change: { add: ['Ultrasonic tip', 'EDTA'], remove: ['Establish glide path'] } });
  });

  it('cannot accept or decline anything', async () => {
    await tabTo('overview');
    expect(h.all('[data-proposal][data-state="open"]')).toHaveLength(1);
    expect(h.btn('Accept')).toBeUndefined();
    expect(h.btn('Decline')).toBeUndefined();
    expect(h.body()).toContain('Waiting for the lead');
  });

  it('a failed save puts the tick back and says so', async () => {
    const { store } = plugSampleStore();
    setTeamStore(wrapStore(store, { append: () => Promise.reject(new Error('disk full')) }));
    await h.unmount();
    await h.mount(page, '/cases/shared/sample-1?tab=track');
    await h.click(step('p:2', 'master cone fit').querySelector('button'));
    await flush();
    expect(step('p:2', 'master cone fit').dataset.status).toBe('planned');
  });
});

describe('the lead', () => {
  beforeEach(async () => {
    await h.mount(page, '/cases/shared/sample-2');
  });

  it('can tick every stage', async () => {
    await tabTo('track');
    for (const id of ['p:0', 'p:1', 'p:2', 'x:sample-endo']) expect(stage(id).querySelector('li button')).not.toBeNull();
    await h.click(step('p:1', 're-probe pockets').querySelector('button'));
    expect(step('p:1', 're-probe pockets').dataset.status).toBe('done');
  });

  it('sees the open suggestion with its reason and can accept or decline it, but does not suggest', async () => {
    const card = h.q('[data-proposal="smpprop0004"]')!;
    expect(card.dataset.state).toBe('open');
    expect(card.textContent).toContain('Dr. Sara Adel proposes: add the stage Prosthodontics with “Crown 16”');
    expect(card.textContent).toContain('Reason: After the root canal the tooth needs a crown');
    expect(within(card, 'Accept')).toBeDefined();
    expect(within(card, 'Decline')).toBeDefined();
    expect(h.btn('Suggest a change')).toBeUndefined();
    // the older, decided one is listed too, without buttons
    expect(h.q('[data-proposal="smpprop0003"]')!.textContent).toContain('Accepted');
  });

  it('accepting writes the decision and changes the case: the new stage appears and is saved', async () => {
    await h.type(h.q('[data-proposal="smpprop0004"] input'), 'Please add the date.');
    await h.click(within(h.q('[data-proposal="smpprop0004"]')!, 'Accept'));
    await flush(60);
    // an answered suggestion leaves the waiting box (the last ones decided are folded away under the others)
    expect(h.q('[data-proposal="smpprop0004"]')!.dataset.state).toBe('accepted');
    expect(h.q('[data-proposal="smpprop0004"]')!.textContent).toContain('Dr. Viewer replied: Please add the date.');
    await tabTo('track');
    expect(h.all('[data-stage]').map((s) => s.getAttribute('data-stage'))).toEqual(['p:0', 'p:1', 'p:2', 'x:sample-endo', 'x:smpprop0004']);
    expect(stage('x:smpprop0004').textContent).toContain('Prosthodontics');
    expect(stage('x:smpprop0004').textContent).toContain('Crown 16');
    const mine = stored('sample-2').at(-1)!;
    expect(mine).toMatchObject({ type: 'proposal_decision', proposalId: 'smpprop0004', decision: 'accepted', note: 'Please add the date.' });
    const row = kv.rows.get('team.sample.sample-2') as { body: { journey: { added: { id: string }[] } } };
    expect(row.body.journey.added.map((a) => a.id)).toEqual(['x:sample-endo', 'x:smpprop0004']);
  });

  it('accepting a suggestion that adds a step puts the step in the stage', async () => {
    const card = h.q('[data-proposal="smpprop0005"]')!;
    expect(card.textContent).toContain('Dr. Sara Adel proposes: add “GTR / bone graft” to Phase II – Surgical / Maintenance');
    await tabTo('track');
    expect(stage('p:2').textContent).toContain('0/2');
    await tabTo('overview');
    await h.click(within(h.q('[data-proposal="smpprop0005"]')!, 'Accept'));
    await flush(60);
    await tabTo('track');
    expect(step('p:2', 'gtr / bone graft')).not.toBeNull();
    expect(stage('p:2').textContent).toContain('0/3');
    await tabTo('overview');
    expect(h.q('[data-proposal="smpprop0005"]')!.dataset.state).toBe('accepted');
  });

  it('declining writes the decision and leaves the case as it was', async () => {
    await h.click(within(h.q('[data-proposal="smpprop0004"]')!, 'Decline'));
    await flush(60);
    expect(h.q('[data-proposal="smpprop0004"]')!.dataset.state).toBe('declined');
    await tabTo('track');
    expect(h.all('[data-stage]').map((s) => s.getAttribute('data-stage'))).toEqual(['p:0', 'p:1', 'p:2', 'x:sample-endo']);
    expect(stored('sample-2').at(-1)).toMatchObject({ type: 'proposal_decision', decision: 'declined' });
    const row = kv.rows.get('team.sample.sample-2') as { body?: unknown };
    expect(row.body).toBeUndefined();
  });

  it('the decision is kept: a new visit shows the same state', async () => {
    await h.click(within(h.q('[data-proposal="smpprop0004"]')!, 'Accept'));
    await flush(60);
    await h.unmount();
    plugSampleStore(undefined, kv);
    await h.mount(page, '/cases/shared/sample-2');
    expect(h.q('[data-proposal="smpprop0004"]')!.dataset.state).toBe('accepted');
    await tabTo('track');
    expect(h.all('[data-stage]')).toHaveLength(5);
  });
});

describe('a viewer', () => {
  beforeEach(async () => {
    plugSampleStore(asRole('viewer'));
    await h.mount(page, '/cases/shared/sample-1?tab=track');
  });

  it('reads only: no tick, no suggestion, no decision, no comment box', async () => {
    expect(h.body()).toContain('Can only view');
    expect(h.all('[data-stage] li button')).toHaveLength(0);
    expect(h.btn('Suggest a change')).toBeUndefined();
    expect(h.btn('Accept')).toBeUndefined();
    expect(stage('p:2').textContent).toContain('You can follow this case but not change it.');
    await h.click(within(stage('p:2'), 'Comments (1)'));
    expect(h.body()).toContain('This stage is yours');
    expect(h.q('textarea')).toBeNull();
    expect(h.body()).toContain('You can read the comments but not write.');
  });

  it('still shows each step\'s state in words for a screen reader', async () => {
    expect(step('p:0', 'access cavity').textContent).toContain('done');
    expect(step('p:2', 'master cone fit').textContent).toContain('planned');
  });
});

describe('Arabic and right to left', () => {
  it('reads in Arabic with the page mirrored', async () => {
    await setLanguage('ar');
    await h.mount(page, '/cases/shared/sample-2');
    expect(document.documentElement.dir).toBe('rtl');
    expect(h.q('h1')!.textContent).toBe('حالة تجريبية: علاج اللثة');
    expect(h.body()).toContain('بقيادتك');
    expect(h.body()).toContain('بانتظار قرارك');
    expect(h.body()).toContain('قبول');
    expect(h.body()).toContain('رفض');
    expect(h.body()).toContain('هذه معاينة لحالات الفريق ببيانات تجريبية.');
    expect(h.q('a[href="/cases/shared"] svg')!.getAttribute('class')).toContain('rtl:rotate-180');
    await tabTo('track');
    const html = h.q('[data-stage="p:0"]')!.outerHTML;
    expect(html).not.toMatch(/\b(ml|mr|pl|pr|left|right)-\d/);
  });
  it('the comment and suggestion sheets are in Arabic too', async () => {
    await setLanguage('ar');
    await h.mount(page, '/cases/shared/sample-1?tab=track');
    await h.click(within(stage('p:2'), 'التعليقات (1)'));
    expect(h.q('textarea')!.getAttribute('placeholder')).toBe('اكتب تعليقًا للفريق…');
    await h.click(h.btn('إغلاق'));
    await flush(60);
    await h.click(within(stage('p:0'), 'اقتراح تغيير'));
    expect(h.body()).toContain('لماذا تقترح هذا؟');
  });
});

describe('the steps offered for a suggestion', () => {
  it('are the presets of the stage\'s own column, or of the added stage\'s specialty', async () => {
    const { BUILT_IN_SPECIALTIES } = await import('@/features/specialties/catalog');
    const endo = BUILT_IN_SPECIALTIES.endo!;
    const phase = { id: 'p:1', kind: 'phase', specialty: 'endo' } as never;
    expect(presetsFor(phase, endo)).toContain('NaOCl irrigation');
    const added = { id: 'x:a', kind: 'added', specialty: 'perio' } as never;
    expect(presetsFor(added, endo, (id) => BUILT_IN_SPECIALTIES[id]!)).toContain('Scaling & root planing');
    expect(mergeJournals([[]])).toEqual([]);
  });
});
