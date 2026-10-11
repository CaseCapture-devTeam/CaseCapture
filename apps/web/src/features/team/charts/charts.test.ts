import { describe, expect, it, vi } from 'vitest';
import { getSpecialty } from '@/app/stores';
import type { CaseRecord } from '@/domain/types';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { fingerprintOf } from '@/features/export/kept';
import { patientPageContent, type ContentOptions } from '@/features/patientPage/content';
import { toothStory } from '@/features/specialties/widgets/teeth/story';
import { parseToothChart } from '@/features/specialties/widgets/teeth/model';
import { parseToothPlan } from '@/features/specialties/widgets/teeth/planModel';
import { buildContext, buildPreviewContext } from '@/features/export/context';
import { buildInteractiveHtml } from '@/features/export/html';
import { cycleMark, deriveJourney, markKey, setStepTeeth } from '@/features/cases/journey';
import { buildShareHtml } from '@/features/share/build';
import { TEAM_ENTRY_DATA_MAX } from '@casecapture/shared';
import { parseSharedBody, toSharedBody } from '../body';
import { acceptJournal, makeEntry, parseEntry, teamView, type Author, type EntryDraft, type JournalEntry, type TeamMember } from '../journal';
import { approveChartBatch, refuseChartBatch } from './approve';
import { addPending, keepChartDecisions, recordAnswer, removePending, withoutChartLayer } from './layer';
import { chartWithWaiting, pendingBatches, waitingChartBatches } from './overlay';
import { decidedOf, pendingOf, readChartCore, readChartLayer } from './read';
import { CHART_LIMITS, type ChartBatch, type ChartEditCore } from './types';

const LEAD: Author = { userId: 'lead', name: 'Dr Lead' };
const SARA: Author = { userId: 'sara', name: 'Dr Sara' };
const OMAR: Author = { userId: 'omar', name: 'Dr Omar' };
const lead: TeamMember = { ...LEAD, role: 'lead', joinedAt: 0 };
const sara = (over: Partial<TeamMember> = {}): TeamMember => ({ ...SARA, role: 'contributor', joinedAt: 1, stageIds: ['p:1'], charts: true, ...over });
const omar = (over: Partial<TeamMember> = {}): TeamMember => ({ ...OMAR, role: 'contributor', joinedAt: 1, stageIds: [], ...over });
const joined = (m: TeamMember): JournalEntry => ({ id: `mj-${m.userId}`, at: 1, by: LEAD, type: 'member_joined', member: m });

const ID = (n: number): string => `chart${String(n).padStart(7, '0')}`;
const sp = getSpecialty('endo');
const baseCase = (): CaseRecord => {
  const { c } = fixtureCase('endo');
  c.widgets = {};
  return c;
};

const edit = (by: Author, n: number, over: Record<string, unknown> = {}, at = 1000 + n): JournalEntry =>
  makeEntry(by, { type: 'chart_edit', chartId: ID(n), side: 'findings', ops: [{ fdi: '16', id: 'caries', on: true }], ...over } as EntryDraft, at, `entry-${String(n).padStart(6, '0')}`);
const answer = (by: Author, n: number, decision: 'accepted' | 'declined', at = 5000 + n, note?: string): JournalEntry =>
  makeEntry(by, { type: 'proposal_decision', proposalId: ID(n), decision, ...(note ? { note } : {}) }, at, `ans${String(n).padStart(2, '0')}${by.userId.slice(0, 2)}${at}`.padEnd(12, '_').slice(0, 12));

const view = (c: CaseRecord, members: TeamMember[], entries: JournalEntry[], viewer = 'lead') => teamView(c, sp, [lead], [...members.map(joined), ...entries], viewer);

describe('reading a batch (untrusted input)', () => {
  it('keeps valid ops, drops invalid ones, clamps to 64, and says nothing when no op is left', () => {
    const ops = [
      { fdi: '16', id: 'caries', on: true },
      { fdi: '99', id: 'caries', on: true },
      { fdi: '16', id: 'has space', on: true },
      { fdi: '16', id: 'caries', on: 'yes' },
      { fdi: 16, id: 'caries', on: true },
      'junk',
      null,
      { fdi: '26', id: 'caries.deep', on: false },
    ];
    expect(readChartCore({ ops }, 'findings')?.ops).toEqual([
      { fdi: '16', id: 'caries', on: true },
      { fdi: '26', id: 'caries.deep', on: false },
    ]);
    const many = Array.from({ length: 80 }, () => ({ fdi: '16', id: 'caries', on: true }));
    expect(readChartCore({ ops: many }, 'findings')?.ops).toHaveLength(CHART_LIMITS.ops);
    expect(readChartCore({ ops: [] }, 'findings')).toBeNull();
    expect(readChartCore({ ops: [{ fdi: '00', id: 'x', on: true }] }, 'findings')).toBeNull();
    expect(readChartCore({}, 'plan')).toBeNull();
  });

  it('cuts notes to 60 characters, one per tooth, and drops notes of no tooth', () => {
    const core = readChartCore({ ops: [{ fdi: '16', id: 'other', on: true }], note: [{ fdi: '16', text: 'a'.repeat(100) }, { fdi: '16', text: '  later  ' }, { fdi: '77', text: 'x' }, { fdi: '26', text: '   ' }, 5] }, 'findings');
    expect(core?.note).toEqual([{ fdi: '16', text: 'later' }]);
    const long = readChartCore({ ops: [{ fdi: '16', id: 'other', on: true }], note: [{ fdi: '16', text: 'a'.repeat(100) }] }, 'findings');
    expect(long?.note?.[0]?.text).toHaveLength(60);
  });

  it('keeps labels only for options the ops turn on, and stage and steps only on the plan side', () => {
    const raw = {
      ops: [{ fdi: '16', id: 'mine1', on: true }],
      labels: { mine1: { en: 'Mine', ar: 'لي' }, other: { en: 'x', ar: 'y' }, 'bad id!': { en: 'x', ar: 'y' } },
      stageId: 'p:1',
      steps: [{ optionId: 'crown', text: 'Crown', teeth: ['16', '99', '16'] }],
    };
    const plan = readChartCore(raw, 'plan');
    expect(plan?.labels).toEqual({ mine1: { en: 'Mine', ar: 'لي' } });
    expect(plan?.stageId).toBe('p:1');
    expect(plan?.steps).toEqual([{ optionId: 'crown', text: 'Crown', teeth: ['16'] }]);
    const findings = readChartCore(raw, 'findings');
    expect(findings).not.toHaveProperty('stageId');
    expect(findings).not.toHaveProperty('steps');
    // steps need a stage; a bad stage id drops both; steps are clamped
    expect(readChartCore({ ops: raw.ops, steps: raw.steps }, 'plan')).not.toHaveProperty('steps');
    expect(readChartCore({ ...raw, stageId: 'p 1 !' }, 'plan')).not.toHaveProperty('stageId');
    const steps = Array.from({ length: 30 }, (_, i) => ({ optionId: `opt${i}`, text: `Step ${i}`, teeth: ['16'] }));
    expect(readChartCore({ ops: raw.ops, stageId: 'p:1', steps }, 'plan')?.steps).toHaveLength(CHART_LIMITS.steps);
    const longText = readChartCore({ ops: raw.ops, stageId: 'p:1', steps: [{ optionId: 'crown', text: 'z'.repeat(200), teeth: ['16'] }] }, 'plan');
    expect(longText?.steps?.[0]?.text).toHaveLength(80);
  });

  it('parseEntry reads a chart_edit and refuses a bad chart id, side or an empty batch; acceptJournal drops a foreign author', () => {
    const e = edit(SARA, 1);
    expect(parseEntry(e)).toMatchObject({ type: 'chart_edit', chartId: ID(1), side: 'findings' });
    for (const bad of [{ ...e, chartId: 'short' }, { ...e, chartId: 12 }, { ...e, side: 'both' }, { ...e, ops: [] }, { ...e, ops: 'x' }]) expect(parseEntry(bad)).toBeNull();
    expect(acceptJournal('omar', [e])).toEqual([]);
    expect(acceptJournal('sara', [e])).toHaveLength(1);
  });

  it('an entry with the most ops and steps still fits one sealed entry (12,000 characters of base64url)', () => {
    const many = Array.from({ length: CHART_LIMITS.ops }, (_, i) => ({ fdi: '16', id: i % 2 ? 'implant.zirconia.cemented' : 'caries.occlusal', on: i % 3 === 0 }));
    const steps = Array.from({ length: CHART_LIMITS.steps }, (_, i) => ({ optionId: `opt${i}`, text: 'T'.repeat(CHART_LIMITS.stepText), teeth: ['11', '12', '13', '14', '15', '16', '17', '18', '21', '22', '23', '24'] }));
    const json = JSON.stringify({ ...edit(SARA, 1), ops: many, stageId: 'x:abcdef', steps });
    // ciphertext = plaintext + 28 bytes of frame; base64url = 4/3
    expect(Math.ceil(((json.length + 28) * 4) / 3)).toBeLessThanOrEqual(TEAM_ENTRY_DATA_MAX);
  });
});

describe('the team view: states of a batch', () => {
  it('a batch from a contributor with the permission is waiting, and the viewer sees it with its author', () => {
    const v = view(baseCase(), [sara()], [edit(SARA, 1)]);
    expect(v.chartBatches).toHaveLength(1);
    expect(v.chartBatches[0]).toMatchObject({ chartId: ID(1), side: 'findings', state: 'waiting', applied: false, source: 'journal', by: SARA, entryId: 'entry-000001' });
    expect(waitingChartBatches(v)).toHaveLength(1);
    expect(v.canEditCharts).toBe(false);
    expect(view(baseCase(), [sara()], [], 'sara').canEditCharts).toBe(true);
    expect(view(baseCase(), [sara({ charts: false })], [], 'sara').canEditCharts).toBe(false);
    expect(view(baseCase(), [sara({ role: 'viewer' })], [], 'sara').canEditCharts).toBe(false);
  });

  it('is ignored everywhere when the author has no permission, is a viewer or is the lead; a repeated chartId counts once', () => {
    const v = view(baseCase(), [omar(), sara({ userId: 'vera', name: 'Dr Vera', role: 'viewer', charts: true })], [edit(OMAR, 1), edit({ userId: 'vera', name: 'Dr Vera' }, 2), edit(LEAD, 3), edit(SARA, 4)]);
    expect(v.chartBatches.map((b) => b.chartId)).toEqual([]);
    expect(v.rejected.map((r) => r.reason).sort()).toEqual(['lead_edits_directly', 'no_chart_permission', 'not_member', 'read_only']);
    const two = view(baseCase(), [sara()], [edit(SARA, 4), { ...edit(SARA, 4, {}, 2000), id: 'entry-again1' }]);
    expect(two.chartBatches).toHaveLength(1);
    expect(two.rejected.map((r) => r.reason)).toEqual(['duplicate']);
  });

  it('the permission is judged with the roster of that moment: a colleague removed later keeps what they wrote before', () => {
    const entries = [joined(sara()), edit(SARA, 1, {}, 100), { id: 'mr-sara', at: 200, by: LEAD, type: 'member_removed', userId: 'sara' } as JournalEntry, edit(SARA, 2, {}, 300)];
    const v = teamView(baseCase(), sp, [lead], entries, 'lead');
    expect(v.chartBatches.map((b) => b.chartId)).toEqual([ID(1)]);
    expect(v.rejected.map((r) => r.reason)).toEqual(['not_member']);
  });

  it('only the lead\'s decision answers a batch, the first answer is the only one, and a decision for a suggestion is still a suggestion\'s', () => {
    const v = view(baseCase(), [sara(), omar()], [edit(SARA, 1), answer(OMAR, 1, 'accepted'), answer(LEAD, 1, 'declined', 6000, 'not now'), answer(LEAD, 1, 'accepted', 7000)]);
    expect(v.chartBatches[0]).toMatchObject({ state: 'refused', decision: { by: LEAD, at: 6000, note: 'not now' } });
    expect(v.rejected.map((r) => r.reason).sort()).toEqual(['already_decided', 'not_lead']);
    expect(waitingChartBatches(v)).toEqual([]);
    const ok = view(baseCase(), [sara()], [edit(SARA, 1), answer(LEAD, 1, 'accepted')]);
    expect(ok.chartBatches[0]).toMatchObject({ state: 'approved', applied: false });
    // an approved answer that has not reached the shared copy yet is still drawn
    expect(waitingChartBatches(ok).map((b) => b.chartId)).toEqual([ID(1)]);
    // a decision that names nothing stays an unknown suggestion
    expect(view(baseCase(), [sara()], [answer(LEAD, 9, 'accepted')]).rejected.map((r) => r.reason)).toEqual(['unknown_proposal']);
  });

  it('the lead\'s answer in the case body (_decided) answers it too, and then it is part of the shared copy', () => {
    const c = baseCase();
    c.widgets = { teeth: { formatVersion: 1, teeth: {}, _decided: { [ID(1)]: 'a', [ID(2)]: 'r' } } };
    const v = view(c, [sara()], [edit(SARA, 1), edit(SARA, 2), edit(SARA, 3)]);
    expect(v.chartBatches.map((b) => [b.chartId, b.state, b.applied])).toEqual([
      [ID(1), 'approved', true],
      [ID(2), 'refused', true],
      [ID(3), 'waiting', false],
    ]);
    expect(waitingChartBatches(v).map((b) => b.chartId)).toEqual([ID(3)]);
  });

  it('a batch only the lead\'s _pending holds is shown while its author still may edit, and gone when not', () => {
    const c = addPending(baseCase(), 'findings', ID(7), { by: SARA, at: 50, ops: [{ fdi: '16', id: 'caries', on: true }] });
    expect(view(c, [sara()], []).chartBatches[0]).toMatchObject({ chartId: ID(7), state: 'waiting', source: 'body', by: SARA });
    expect(view(c, [sara({ charts: false })], []).chartBatches).toEqual([]);
    expect(view(c, [], []).chartBatches).toEqual([]);
    // the journal row of the same batch wins, and shows once
    const both = view(c, [sara()], [edit(SARA, 7)]);
    expect(both.chartBatches).toHaveLength(1);
    expect(both.chartBatches[0]!.source).toBe('journal');
  });

  it('no more than 20 batches wait at once: the 21st is left out with a reason, and comes back when one is answered', () => {
    const entries = Array.from({ length: 22 }, (_, i) => edit(SARA, i + 1));
    const v = view(baseCase(), [sara()], entries);
    expect(waitingChartBatches(v)).toHaveLength(CHART_LIMITS.waiting);
    expect(v.rejected.filter((r) => r.reason === 'too_many_waiting')).toHaveLength(2);
    const after = view(baseCase(), [sara()], [...entries, answer(LEAD, 1, 'accepted')]);
    expect(after.chartBatches.filter((b) => b.state === 'waiting')).toHaveLength(CHART_LIMITS.waiting);
    expect(after.chartBatches.find((b) => b.chartId === ID(21))?.state).toBe('waiting');
    expect(after.rejected.filter((r) => r.reason === 'too_many_waiting')).toHaveLength(1);
  });

  it('counts a colleague\'s batch and the lead\'s answer as new for the others', () => {
    const e = [edit(SARA, 1, {}, 500), answer(LEAD, 1, 'accepted', 600)];
    expect(teamView(baseCase(), sp, [lead], [joined(sara()), ...e], 'lead', { since: 100 }).unread).toBe(1);
    expect(teamView(baseCase(), sp, [lead], [joined(sara()), ...e], 'sara', { since: 100 }).unread).toBe(1);
  });
});

describe('the layer in the case', () => {
  const batch = (n: number) => ({ by: SARA, at: n, ops: [{ fdi: '16', id: 'caries', on: true }] });

  it('adds a batch once, never over an answer, never more than 20, and leaves the teeth alone', () => {
    let c = baseCase();
    c.widgets = { teeth: { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { '11': { status: ['missing'] } } } };
    const before = JSON.stringify((c.widgets as { teeth: { teeth: unknown } }).teeth.teeth);
    c = addPending(c, 'findings', ID(1), batch(1));
    expect(addPending(c, 'findings', ID(1), batch(1))).toBe(c);
    expect(pendingOf(c.widgets!.teeth, 'findings')).toHaveLength(1);
    expect(JSON.stringify((c.widgets as { teeth: { teeth: unknown } }).teeth.teeth)).toBe(before);
    const answered = recordAnswer(baseCase(), 'findings', ID(2), 'r');
    expect(addPending(answered, 'findings', ID(2), batch(2))).toBe(answered);
    let full = baseCase();
    for (let i = 1; i <= 21; i++) full = addPending(full, 'findings', ID(i), batch(i));
    expect(readChartLayer(full.widgets).pending).toHaveLength(CHART_LIMITS.waiting);
    expect(readChartLayer(full.widgets).pending.some((p) => p.chartId === ID(21))).toBe(false);
  });

  it('records an answer once, keeps only the newest 500, and removes a pending batch from either chart', () => {
    let c = addPending(baseCase(), 'plan', ID(1), { ...batch(1) });
    c = removePending(c, ID(1));
    expect(c.widgets).toEqual({});
    c = recordAnswer(c, 'plan', ID(1), 'a');
    expect(recordAnswer(c, 'plan', ID(1), 'a')).toBe(c);
    for (let i = 0; i < 505; i++) c = recordAnswer(c, 'plan', `a${String(i).padStart(11, '0')}`, 'a');
    const decided = decidedOf(c.widgets!.teethPlan);
    expect(decided.size).toBe(CHART_LIMITS.decided);
    expect(decided.has(ID(1))).toBe(false);
    expect(decided.has('a00000000504')).toBe(true);
  });

  it('reads damaged layers without throwing', () => {
    const junk = { _pending: { [ID(1)]: 'x', [ID(2)]: { by: { userId: 5 }, at: 1, ops: [] }, notanid: batch(1), [ID(3)]: { ...batch(3), by: { userId: 'u', name: '' } } }, _decided: { [ID(1)]: 'maybe', [ID(2)]: 'a', bad: 'a' } };
    expect(pendingOf(junk, 'findings')).toEqual([]);
    expect([...decidedOf(junk)]).toEqual([[ID(2), 'a']]);
    expect(readChartLayer({ teeth: 5, teethPlan: null })).toEqual({ pending: [], decided: new Map() });
    expect(readChartLayer(undefined).pending).toEqual([]);
  });

  it('withoutChartLayer takes the layer out of a copy (the same object when there is none) and keepChartDecisions carries answers over a restore', () => {
    const c = recordAnswer(addPending(baseCase(), 'findings', ID(1), batch(1)), 'findings', ID(2), 'a');
    const plain = withoutChartLayer(c.widgets);
    expect(plain).toEqual({});
    const w = { teeth: { formatVersion: 1, teeth: {} } };
    expect(withoutChartLayer(w)).toBe(w);
    // a case restored from before: the pending batch the lead answered meanwhile does not come back, and the answer stays
    const restored = addPending(baseCase(), 'findings', ID(3), batch(3));
    const now = recordAnswer(c, 'findings', ID(3), 'r');
    const kept = keepChartDecisions(now, restored);
    expect(readChartLayer(kept.widgets).pending).toEqual([]);
    expect([...readChartLayer(kept.widgets).decided.keys()].sort()).toEqual([ID(2), ID(3)].sort());
    expect(keepChartDecisions(baseCase(), restored)).toBe(restored);
  });
});

describe('the layer travels with the chart', () => {
  it('both chart parsers keep the underscore keys, and the shared copy carries them as a deep copy that a colleague’s device reads back', () => {
    const c = addPending(addPending(baseCase(), 'findings', ID(1), { by: SARA, at: 1, ops: [{ fdi: '16', id: 'caries', on: true }] }), 'plan', ID(2), { by: SARA, at: 2, ops: [{ fdi: '16', id: 'crown', on: true }], stageId: 'p:1', steps: [{ optionId: 'crown', text: 'Crown', teeth: ['16'] }] });
    const answered = recordAnswer(c, 'findings', ID(3), 'a');
    expect(pendingOf(parseToothChart(answered.widgets!.teeth), 'findings').map((p) => p.chartId)).toEqual([ID(1)]);
    expect(decidedOf(parseToothChart(answered.widgets!.teeth)).get(ID(3))).toBe('a');
    expect(pendingOf(parseToothPlan(answered.widgets!.teethPlan), 'plan').map((p) => p.chartId)).toEqual([ID(2)]);
    const body = toSharedBody(answered, sp, [], { showPatient: false, foldedSeq: 0, caseUpdatedAt: 1, salt: 'k' });
    expect(readChartLayer(body.content.widgets).pending.map((p) => p.chartId).sort()).toEqual([ID(1), ID(2)]);
    expect(body.content.widgets.teeth).not.toBe(answered.widgets!.teeth);
    // a change of the case afterwards does not reach the copy
    (answered.widgets!.teeth as { _pending: Record<string, unknown> })._pending = {};
    expect(readChartLayer(body.content.widgets).pending).toHaveLength(2);
    const back = parseSharedBody(JSON.parse(JSON.stringify(body)));
    expect(readChartLayer(back!.content.widgets).pending.map((p) => p.chartId).sort()).toEqual([ID(1), ID(2)]);
    expect(readChartLayer(back!.content.widgets).decided.get(ID(3))).toBe('a');
  });

  it('answering one batch leaves the others waiting', () => {
    let c = addPending(addPending(baseCase(), 'findings', ID(1), { by: SARA, at: 1, ops: [{ fdi: '16', id: 'caries', on: true }] }), 'findings', ID(2), { by: OMAR, at: 2, ops: [{ fdi: '26', id: 'caries', on: true }] });
    c = approveChartBatch(c, { chartId: ID(1), side: 'findings', ops: [{ fdi: '16', id: 'caries', on: true }] }, { sp, now: 3 });
    expect(readChartLayer(c.widgets).pending.map((p) => p.chartId)).toEqual([ID(2)]);
    expect(parseToothChart(c.widgets!.teeth).teeth['26']).toBeUndefined();
  });
});

describe('approving and refusing (the lead\'s real case)', () => {
  const env = { sp, now: 99_000 };
  const findings = (c: CaseRecord) => parseToothChart(c.widgets?.teeth);
  const plan = (c: CaseRecord) => parseToothPlan(c.widgets?.teethPlan);
  const core = (over: Partial<ChartEditCore> = {}): ChartEditCore => ({ ops: [{ fdi: '16', id: 'caries.deep', on: true }], ...over });

  it('applies ops through the chart model: a branch replaces its parent, siblings stay, a clear removes only itself', () => {
    let c = baseCase();
    c.widgets = { teeth: { formatVersion: 1, system: 'Universal', dentition: 'permanent', teeth: { '16': { status: ['caries'] }, '26': { status: ['missing'] } } } };
    c = approveChartBatch(c, { chartId: ID(1), side: 'findings', ...core({ ops: [{ fdi: '16', id: 'caries.deep', on: true }, { fdi: '16', id: 'crown', on: true }, { fdi: '26', id: 'missing', on: false }] }) }, env);
    expect(findings(c).teeth['16']?.status).toEqual(expect.arrayContaining(['caries.deep']));
    expect(findings(c).teeth['16']?.status).not.toContain('caries');
    expect(findings(c).teeth['26']).toBeUndefined();
    // the chart's own numbering survives, and the batch left the waiting layer for the answers
    expect((c.widgets!.teeth as { system: string }).system).toBe('Universal');
    expect(readChartLayer(c.widgets)).toMatchObject({ pending: [], decided: new Map([[ID(1), 'a']]) });
    expect(c.updatedAt).toBe(99_000);
  });

  it('keeps the names of a colleague\'s own option and writes notes on an "other" tooth', () => {
    const c = approveChartBatch(
      baseCase(),
      { chartId: ID(1), side: 'findings', ops: [{ fdi: '36', id: 'myfinding', on: true }, { fdi: '37', id: 'other', on: true }], labels: { myfinding: { en: 'My finding', ar: 'ملاحظتي' } }, note: [{ fdi: '37', text: 'old filling' }] },
      env,
    );
    expect(findings(c).labels).toEqual({ myfinding: { en: 'My finding', ar: 'ملاحظتي' } });
    expect(findings(c).teeth['37']).toEqual({ status: ['other'], note: 'old filling' });
    // a chart that never named a numbering system still names none
    expect(c.widgets!.teeth).not.toHaveProperty('system');
  });

  it('applying twice, or three times, is the same as once; and a refused batch is never approved afterwards', () => {
    const b = { chartId: ID(1), side: 'findings' as const, ...core() };
    const once = approveChartBatch(baseCase(), b, env);
    const thrice = approveChartBatch(approveChartBatch(once, b, env), b, env);
    expect(thrice).toBe(approveChartBatch(thrice, b, env));
    expect(JSON.stringify(thrice.widgets)).toBe(JSON.stringify(once.widgets));
    const refused = refuseChartBatch(baseCase(), b, 5);
    expect(approveChartBatch(refused, b, env)).toBe(refused);
    expect(findings(refused).teeth).toEqual({});
    expect(refuseChartBatch(once, b, 7)).toBe(once);
  });

  it('refuse takes the batch off, leaves the chart untouched and remembers it', () => {
    const base = addPending(baseCase(), 'findings', ID(1), { by: SARA, at: 1, ...core() });
    const c = refuseChartBatch(base, { chartId: ID(1), side: 'findings' }, 42);
    expect(readChartLayer(c.widgets)).toMatchObject({ pending: [], decided: new Map([[ID(1), 'r']]) });
    expect(findings(c).teeth).toEqual({});
    expect(c.updatedAt).toBe(42);
  });

  it('a colleague\'s step on a whole arch is called by the group ("Crown: upper arch"), the key and the linked teeth stay in FDI numbers', () => {
    const upper = ['18', '17', '16', '15', '14', '13', '12', '11', '21', '22', '23', '24', '25', '26', '27', '28'];
    const b = { chartId: ID(1), side: 'plan' as const, ops: upper.map((fdi) => ({ fdi, id: 'crown', on: true })), stageId: 'p:1', steps: [{ optionId: 'crown', text: 'Crown', teeth: upper }] };
    const c = approveChartBatch(baseCase(), b, env);
    expect(c.steps['1']?.map((t) => t.text)).toContain('Crown: upper arch');
    expect(Object.keys(plan(c)._steps ?? {})).toEqual([`crown@${upper.join(',')}`]);
    expect(c.journey?.teeth?.['p:1|crown: upper arch']).toEqual(upper);
    // a colleague who writes in Arabic gets the Arabic words
    const ar = approveChartBatch(baseCase(), { ...b, chartId: ID(2), steps: [{ optionId: 'crown', text: 'تاج', teeth: upper }] }, env);
    expect(ar.steps['1']?.map((t) => t.text)).toContain('تاج: الفك العلوي');
  });

  it('the plan side: ops, then the plan follow-ups, then the steps go into the colleague\'s stage', () => {
    const stage = 'p:1';
    const b = { chartId: ID(1), side: 'plan' as const, ops: [{ fdi: '16', id: 'crown', on: true }, { fdi: '26', id: 'crown', on: true }], stageId: stage, steps: [{ optionId: 'crown', text: 'Crown', teeth: ['16', '26'] }] };
    const c = approveChartBatch(baseCase(), b, env);
    expect(plan(c).teeth['16']?.plan).toEqual(['crown']);
    expect(plan(c)._steps?.['crown@16,26']).toMatchObject({ stage, text: 'Crown: 16, 26', teeth: ['16', '26'] });
    expect(c.steps['1']?.map((t) => t.text)).toContain('Crown: 16, 26');
    // a second batch adds a tooth: the step already added from the plan does NOT take it (a tooth planned later gets a step of its own)
    const more = approveChartBatch(c, { chartId: ID(2), side: 'plan', ops: [{ fdi: '36', id: 'crown', on: true }] }, env);
    expect(plan(more)._steps?.['crown@16,26']?.teeth).toEqual(['16', '26']);
    expect(more.journey?.teeth?.['p:1|crown: 16, 26']).toEqual(['16', '26']);
    // a tooth taken off the plan by a batch leaves the open step, and the step is called by the teeth it has left
    const less = approveChartBatch(c, { chartId: ID(4), side: 'plan', ops: [{ fdi: '26', id: 'crown', on: false }] }, env);
    expect(less.steps['1']?.map((t) => t.text)).toContain('Crown: 16');
    expect(less.steps['1']?.map((t) => t.text)).not.toContain('Crown: 16, 26');
    expect(plan(less)._steps?.['crown@16']).toMatchObject({ stage, text: 'Crown: 16', teeth: ['16'] });
    // the chips follow: a chip this chart put into the plan is replaced when its teeth change
    const withChip = baseCase();
    withChip.plan = [{ id: 'row1', label: 'Additional dental TTT', values: ['Crown: 16'] }];
    withChip.widgets = { teethPlan: { formatVersion: 1, teeth: { '16': { plan: ['crown'] } }, _applied: { crown: 'Crown: 16' } } };
    const chipped = approveChartBatch(withChip, { chartId: ID(3), side: 'plan', ops: [{ fdi: '26', id: 'crown', on: true }] }, env);
    expect(chipped.plan[0]!.values).toEqual(['Crown: 16, 26']);
  });

  it('with the connected flow the plan lines follow the groups: one batch is one step as selected, its lines are not written, the lines that are there follow their group', () => {
    const grouped = { ...env, cycle: true };
    const stage = 'p:1';
    const first = approveChartBatch(baseCase(), { chartId: ID(1), side: 'plan', ops: [{ fdi: '16', id: 'crown', on: true }, { fdi: '26', id: 'crown', on: true }], stageId: stage, steps: [{ optionId: 'crown', text: 'Crown', teeth: ['16', '26'] }] }, grouped);
    expect(first.steps['1']?.map((t) => t.text)).toContain('Crown: 16, 26'); // as selected: ONE step for the batch, whatever the smart default
    expect(first.plan.flatMap((r) => r.values).some((v) => v.startsWith('Crown'))).toBe(false); // nothing new is written for a colleague's batch
    // a line of one group (written by the lead's own chart) follows that group; a second group is its own line
    const c = baseCase();
    c.plan = [{ id: 'row1', label: 'Additional dental TTT', values: ['Crown: 16', 'Crown: 36'] }];
    c.justify = { 'Additional dental TTT|Crown: 16': 'Open margin' };
    c.widgets = { teethPlan: { formatVersion: 1, teeth: { '16': { plan: ['crown'] }, '36': { plan: ['crown'] } }, _applied: { 'crown@16': 'Crown: 16', 'crown@36': 'Crown: 36' }, _steps: { 'crown@16': { stage, text: 'Crown: 16', teeth: ['16'] }, 'crown@36': { stage, text: 'Crown: 36', teeth: ['36'] } } } };
    c.steps = { ...c.steps, '1': [{ text: 'Crown: 16', hl: false }, { text: 'Crown: 36', hl: false }] };
    c.journey = setStepTeeth(setStepTeeth(undefined, stage, 'Crown: 16', ['16']), stage, 'Crown: 36', ['36']);
    const gone = approveChartBatch(c, { chartId: ID(2), side: 'plan', ops: [{ fdi: '36', id: 'crown', on: false }] }, grouped);
    expect(gone.plan[0]!.values).toEqual(['Crown: 16']); // the line of the group that left goes
    expect(gone.justify['Additional dental TTT|Crown: 16']).toBe('Open margin'); // the other keeps its reason
    expect(plan(gone)._applied).toEqual({ 'crown@16': 'Crown: 16' });
    // an older joined line is rewritten only when its treatment changes
    const old = baseCase();
    old.plan = [{ id: 'row1', label: 'Additional dental TTT', values: ['Crown: 16, 36'] }];
    old.widgets = { teethPlan: { formatVersion: 1, teeth: { '16': { plan: ['crown'] }, '36': { plan: ['crown'] }, '11': { plan: ['rct'] } }, _applied: { crown: 'Crown: 16, 36' } } };
    const other = approveChartBatch(old, { chartId: ID(3), side: 'plan', ops: [{ fdi: '11', id: 'rct', on: false }] }, grouped);
    expect(other.plan[0]!.values).toEqual(['Crown: 16, 36']);
  });

  it('a treatment the colleague proposes never lands in a closed step: a ticked step (or one an older version left skipped) is history, the new one is its own', () => {
    const stage = 'p:1';
    const b = { chartId: ID(1), side: 'plan' as const, ops: [{ fdi: '26', id: 'crown', on: true }], stageId: stage, steps: [{ optionId: 'crown', text: 'Crown', teeth: ['26'] }] };
    for (const how of ['done', 'skipped'] as const) {
      const c0 = baseCase();
      c0.steps = { ...c0.steps, '1': [{ text: 'Crown', hl: false }, { text: 'Crown: 26', hl: false }] };
      let journey = setStepTeeth(undefined, stage, 'Crown', ['16']);
      // "done" is what a tap makes; "skipped" is what an older version left behind (a tap can no longer make it)
      if (how === 'done') journey = cycleMark(cycleMark(journey, stage, 'Crown', 1), stage, 'Crown: 26', 1);
      else journey = { ...journey, marks: { [markKey(stage, 'Crown')]: { s: 'skipped' }, [markKey(stage, 'Crown: 26')]: { s: 'skipped' } } };
      c0.journey = journey;
      const c = approveChartBatch(c0, b, env);
      const steps = deriveJourney(c, sp).stages.find((x) => x.id === stage)!.steps;
      // "Crown" (16) and "Crown: 26" are both closed: the batch's step gets the next free wording, open, linked to 26 only
      expect(steps.map((x) => [x.text, x.status === 'planned' ? 'open' : 'closed', x.teeth])).toEqual([
        ['Crown', 'closed', ['16']],
        ['Crown: 26', 'closed', []],
        ['Crown: 26 (2)', 'open', ['26']],
      ]);
      expect(plan(c)._steps?.['crown@26']).toMatchObject({ stage, text: 'Crown: 26 (2)', teeth: ['26'] });
    }
  });

  it('puts no step into a stage the case does not have, or for an option that is not planned, and the plan is still applied', () => {
    const gone = approveChartBatch(baseCase(), { chartId: ID(1), side: 'plan', ops: [{ fdi: '16', id: 'crown', on: true }], stageId: 'x:nope', steps: [{ optionId: 'crown', text: 'Crown', teeth: ['16'] }] }, env);
    expect(plan(gone).teeth['16']?.plan).toEqual(['crown']);
    expect(plan(gone)._steps).toBeUndefined();
    expect(gone.steps['1']?.map((t) => t.text) ?? []).not.toContain('Crown');
    const stale = approveChartBatch(baseCase(), { chartId: ID(2), side: 'plan', ops: [{ fdi: '16', id: 'crown', on: true }, { fdi: '16', id: 'crown', on: false }], stageId: 'p:1', steps: [{ optionId: 'crown', text: 'Crown', teeth: ['16'] }] }, env);
    expect(plan(stale)._steps).toBeUndefined();
  });

  it('the waiting layer never changes what the case says: the teeth are the same bytes with or without it', () => {
    const c = baseCase();
    c.widgets = { teeth: { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { '11': { status: ['missing'] } } } };
    const waiting = addPending(c, 'findings', ID(1), { by: SARA, at: 1, ops: [{ fdi: '16', id: 'caries', on: true }] });
    expect(toothStory(waiting)).toEqual(toothStory(c));
    expect(parseToothChart(waiting.widgets!.teeth).teeth).toEqual(parseToothChart(c.widgets!.teeth).teeth);
  });
});

describe('the overlay the chart screens draw', () => {
  const batches = (view: ReturnType<typeof teamView>): ChartBatch[] => waitingChartBatches(view);

  it('shows the chart as it will look and marks what waits, per tooth and per option', () => {
    const c = baseCase();
    c.widgets = { teeth: { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { '16': { status: ['caries'] }, '26': { status: ['missing'] } } } };
    const v = view(c, [sara()], [edit(SARA, 1, { ops: [{ fdi: '16', id: 'caries.deep', on: true }, { fdi: '26', id: 'missing', on: false }, { fdi: '36', id: 'crown', on: true }, { fdi: '37', id: 'crown', on: true }, { fdi: '37', id: 'crown', on: false }] })]);
    const o = chartWithWaiting(parseToothChart(c.widgets!.teeth), batches(v));
    expect(o.count).toBe(1);
    expect(o.chart.teeth['16']?.status).toEqual(['caries.deep']);
    expect(o.chart.teeth['26']).toBeUndefined();
    expect(o.waiting['16']).toMatchObject({ add: ['caries.deep'], remove: ['caries'], by: [SARA], chartIds: [ID(1)] });
    expect(o.waiting['26']).toMatchObject({ add: [], remove: ['missing'] });
    expect(o.waiting['36']).toMatchObject({ add: ['crown'], remove: [] });
    // a tooth the batch leaves as it was has no mark
    expect(o.waiting['37']).toBeUndefined();
    expect(Object.keys(o.waiting)).toEqual(['16', '26', '36']);
    // the real chart was not touched
    expect(parseToothChart(c.widgets!.teeth).teeth['16']?.status).toEqual(['caries']);
  });

  it('the lead’s case alone (its waiting layer) is enough to draw the overlay in the case editor', () => {
    const c = addPending(addPending(baseCase(), 'findings', ID(1), { by: SARA, at: 5, ops: [{ fdi: '16', id: 'caries', on: true }] }), 'plan', ID(2), { by: SARA, at: 6, ops: [{ fdi: '16', id: 'crown', on: true }] });
    const answered = recordAnswer(c, 'findings', ID(3), 'a');
    const list = pendingBatches(answered.widgets);
    expect(list.map((b) => [b.chartId, b.side, b.state, b.source])).toEqual([[ID(1), 'findings', 'waiting', 'body'], [ID(2), 'plan', 'waiting', 'body']]);
    expect(chartWithWaiting(parseToothChart(undefined), list).waiting['16']).toMatchObject({ add: ['caries'], by: [SARA] });
    expect(pendingBatches(undefined)).toEqual([]);
  });

  it('works for the plan chart, ignores batches of the other chart, and returns the input when nothing waits', () => {
    const c = baseCase();
    const v = view(c, [sara()], [edit(SARA, 1, { side: 'plan', ops: [{ fdi: '16', id: 'crown', on: true }] }), edit(SARA, 2, { ops: [{ fdi: '17', id: 'caries', on: true }] })]);
    const chart = parseToothPlan(undefined);
    const o = chartWithWaiting(chart, batches(v), undefined, 'plan');
    expect(o.chart.teeth['16']?.plan).toEqual(['crown']);
    expect(o.chart.teeth['17']).toBeUndefined();
    expect(o.waiting['16']).toMatchObject({ add: ['crown'] });
    const none = chartWithWaiting(chart, [], undefined, 'plan');
    expect(none.chart).toBe(chart);
    expect(none).toMatchObject({ waiting: {}, count: 0 });
    // two batches on one tooth
    const two = view(c, [sara()], [edit(SARA, 1, { ops: [{ fdi: '16', id: 'caries', on: true }] }, 100), edit(SARA, 2, { ops: [{ fdi: '16', id: 'caries.deep', on: true }] }, 200)]);
    const t = chartWithWaiting(parseToothChart(undefined), batches(two));
    expect(t.chart.teeth['16']?.status).toEqual(['caries.deep']);
    expect(t.waiting['16']!.chartIds).toEqual([ID(1), ID(2)]);
  });
});

describe('a waiting batch stays inside the lead\'s gate: files, links and the patient\'s page read the same case', () => {
  // one case, copied: a fixture makes up a new random id every time
  const original = (() => {
    const { c } = fixtureCase('endo');
    c.widgets = { teeth: { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { '16': { status: ['caries'] } } }, teethPlan: { formatVersion: 1, teeth: { '16': { plan: ['rct'] } } } };
    return c;
  })();
  const withTeeth = (): CaseRecord => structuredClone(original);
  const waiting = (c: CaseRecord): CaseRecord => addPending(addPending(c, 'findings', ID(1), { by: SARA, at: 1, ops: [{ fdi: '26', id: 'missing', on: true }] }), 'plan', ID(2), { by: SARA, at: 1, ops: [{ fdi: '26', id: 'crown', on: true }], stageId: 'p:1', steps: [{ optionId: 'crown', text: 'Crown', teeth: ['26'] }] });

  it('the export context, the finished web pages (export and share link) are byte-identical, and so is the story of the teeth', async () => {
    const plain = withTeeth();
    const held = waiting(withTeeth());
    expect(held.widgets).not.toEqual(plain.widgets);
    // The context holds the case itself (and so the layer); everything an engine PRINTS comes from the teeth. With the layer taken out nothing else differs.
    const ctx = (c: CaseRecord) => {
      const x = buildPreviewContext(c, getSpecialty('endo'), []);
      return JSON.stringify({ ...x, c: { ...x.c, widgets: withoutChartLayer(x.c.widgets) } });
    };
    expect(ctx(held)).toBe(ctx(plain));
    expect(JSON.stringify(toothStory(held))).toBe(JSON.stringify(toothStory(plain)));
    // the finished web page of a share link and of an export (the whole file, text for text)
    vi.stubGlobal('fetch', vi.fn(async () => ({ blob: async () => new Blob(['asset']) })));
    try {
      for (const scope of ['full', 'highlights'] as const) {
        const page = async (c: CaseRecord) => (await buildShareHtml(c, getSpecialty('endo'), [], { hidePatient: false, scope, origin: 'https://casecapture.test' })).html;
        const a = await page(plain);
        expect(a.length).toBeGreaterThan(1000);
        expect(await page(held)).toBe(a);
      }
      const html = async (c: CaseRecord) => buildInteractiveHtml(await buildContext(c, getSpecialty('endo'), [], {}), { hidePatient: false });
      expect(await html(held)).toBe(await html(plain));
      // ...and the same files DO change once the lead approves (so the comparison above can see a chart at all)
      const approved = approveChartBatch(held, { chartId: ID(1), side: 'findings', ops: [{ fdi: '26', id: 'missing', on: true }] }, { sp, now: 1 });
      expect(await html(approved)).not.toBe(await html(plain));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('the patient\'s page content is byte-identical', () => {
    const opts: ContentOptions = { lang: 'en', photoIds: [], showName: false, say: {}, photos: [], clinic: 'Clinic', doctor: '', logo: null, whatsapp: null, madeWith: true, today: '2026-10-08' };
    const a = patientPageContent(withTeeth(), getSpecialty('endo'), null, opts);
    const b = patientPageContent(waiting(withTeeth()), getSpecialty('endo'), null, opts);
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    expect(a.teeth).toBeDefined();
  });

  it('the "files are old" fingerprint does not move for a waiting batch, and does after approval', () => {
    const plain = withTeeth();
    const held = waiting(withTeeth());
    expect(fingerprintOf(held)).toBe(fingerprintOf(plain));
    // answering without changing the chart (a refusal) is not a change of the files either
    const refused = refuseChartBatch(held, { chartId: ID(1), side: 'findings' }, 1);
    expect(fingerprintOf(refused)).toBe(fingerprintOf(plain));
    const approved = approveChartBatch(held, { chartId: ID(1), side: 'findings', ops: [{ fdi: '26', id: 'missing', on: true }] }, { sp, now: 1 });
    expect(fingerprintOf(approved)).not.toBe(fingerprintOf(plain));
  });
});
