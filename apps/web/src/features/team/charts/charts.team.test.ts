// The case and its pictures live in IndexedDB as Blobs: jsdom's Blob does not survive a round trip through fake-indexeddb, Node's own does.
// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSpecialty, useEditor } from '@/app/stores';
import type { CaseRecord } from '@/domain/types';
import { getCase } from '@/features/cases/repo';
import { parseToothChart } from '@/features/specialties/widgets/teeth/model';
import { parseToothPlan } from '@/features/specialties/widgets/teeth/planModel';
import { db } from '@/storage/db';
import { World, makeLeadCase, carriedAnywhere, type Person } from '../teamHarness';
import { getCaseRow } from '../cache';
import { sealJson } from '../crypto';
import { toSharedBody } from '../body';
import { mergeJournals, teamView, type TeamView } from '../journal';
import { importTeamKey, saveTeamKey } from '../keys';
import { decisionEntryId } from '../lead/charts';
import { syncNow } from '../lead/engine';
import { readGrant } from '../pull';
import { pendingFor } from '../outbox';
import { TeamChartError, type SharedCase } from '../store';
import { withoutChartLayer } from './layer';
import { chartWithWaiting, waitingChartBatches } from './overlay';
import { readChartLayer } from './read';
import { CHART_LIMITS, type ChartEditDraft } from './types';
import { settleChart } from '../lead/charts';

vi.setConfig({ testTimeout: 60000 });

let w: World;
let lead: Person;
let col: Person;
beforeEach(() => {
  w = new World();
  lead = w.person('Dr. Lead', 'endo');
  col = w.person('Dr. Colleague', 'perio');
});
afterEach(async () => {
  useEditor.setState({ c: null, past: [], future: [] });
  await w.cleanup();
});

const NOTE_MARKER = 'NOTE-MARKER-Qz9';
const LABEL_MARKER = 'LABEL-MARKER-Qz9';
const viewOf = (c: SharedCase, who: Person): TeamView => teamView(c.body, c.specialty, c.members, mergeJournals(c.journals), who.userId);
const draft = (over: Partial<ChartEditDraft> = {}): ChartEditDraft => ({ side: 'findings', ops: [{ fdi: '16', id: 'caries.deep', on: true }], ...over });

interface Shared {
  caseId: string;
  teamId: string;
  key: string;
}

/** The lead shares a fresh case; `col` joins by a link as a contributor of stage p:1 (with the tooth chart permission unless told not). */
async function setup(opts: { charts?: boolean; role?: 'contributor' | 'viewer' } = {}): Promise<Shared> {
  const shared = await w.as(lead, async () => {
    // a case with no tooth chart of its own yet (the fixture comes with one)
    const { c } = await makeLeadCase((x) => {
      x.widgets = {};
    });
    const { teamCaseId } = await lead.store.share(c.id, { showPatient: false, allowExport: true });
    return { caseId: c.id, teamId: teamCaseId, key: (await getCase(c.id))!.team!.key };
  });
  await join(shared, col, opts);
  return shared;
}

async function join(s: Shared, who: Person, opts: { charts?: boolean; role?: 'contributor' | 'viewer' } = {}): Promise<void> {
  const role = opts.role ?? 'contributor';
  const inv = await w.as(lead, () => lead.store.invite(s.caseId, { role, stageIds: role === 'contributor' ? ['p:1'] : [], ...(opts.charts === false ? {} : { charts: true }) }));
  await w.server.as(who.userId).acceptInvite(/\/j\/([A-Za-z0-9_-]{16})#/.exec(inv.url)![1]!);
  await w.as(who, () => saveTeamKey(s.teamId, s.key));
}

const pass = (s: Shared, p: Person = lead) => w.as(p, () => syncNow(s.caseId, p.deps));
const write = (s: Shared, batch: ChartEditDraft = draft(), p: Person = col) => w.as(p, () => p.store.writeChartEdit(s.teamId, batch));
const leadCase = (s: Shared, p: Person = lead): Promise<CaseRecord> => w.as(p, async () => (await getCase(s.caseId))!);
const open = (s: Shared, p: Person) => w.as(p, () => p.store.open(s.teamId));
const entriesOf = (s: Shared, kind: string) => w.server.peek(s.teamId)!.entries.filter((e) => e.kind === kind);
const teeth = (c: CaseRecord) => parseToothChart(c.widgets?.teeth).teeth;

describe('the permission sealed in the stage grant', () => {
  it('survives every place a grant is sealed: a link, a dentist added by name, an e-mail invitation and a change of the stages or of the permission', async () => {
    const s = await setup();
    const key = await importTeamKey(s.key);
    const roster = async () => (await w.as(lead, () => lead.store.listMembers(s.caseId))).find((m) => m.userId === col.userId)!;
    // 1. a link
    expect(await roster()).toMatchObject({ role: 'contributor', stageIds: ['p:1'], charts: true });
    // 2. a dentist picked by name
    const sara = w.person('Dr. Sara', 'ortho');
    const added = await w.as(lead, () => lead.store.inviteDentist(s.caseId, { userId: sara.userId, name: sara.name, role: 'contributor', stageIds: ['p:2'], charts: true }));
    await w.server.as(sara.userId).acceptInvite(added.inviteId);
    expect((await w.as(lead, () => lead.store.listMembers(s.caseId))).find((m) => m.userId === sara.userId)).toMatchObject({ stageIds: ['p:2'], charts: true });
    const plainDentist = w.person('Dr. Plain', 'ortho');
    const plain = await w.as(lead, () => lead.store.inviteDentist(s.caseId, { userId: plainDentist.userId, name: plainDentist.name, role: 'contributor', stageIds: ['p:2'] }));
    await w.server.as(plainDentist.userId).acceptInvite(plain.inviteId);
    expect((await w.as(lead, () => lead.store.listMembers(s.caseId))).find((m) => m.userId === plainDentist.userId)).toMatchObject({ charts: false });
    // 3. an invitation by e-mail
    await w.as(lead, () => lead.store.inviteByEmail(s.caseId, { email: 'new@example.com', role: 'contributor', stageIds: ['p:0'], charts: true }));
    await w.as(lead, () => lead.store.inviteByEmail(s.caseId, { email: 'other@example.com', role: 'contributor', stageIds: ['p:0'] }));
    const grants = w.server.emailInvitesOf(s.teamId).map((i) => i.stageGrant);
    expect(await readGrant(grants[0]!, key)).toEqual({ stageIds: ['p:0'], charts: true });
    expect(await readGrant(grants[1]!, key)).toEqual({ stageIds: ['p:0'] });
    // 4. changing ONE of the two keeps the other
    await w.as(lead, () => lead.store.updateMember(s.caseId, col.userId, { stageIds: ['p:0', 'p:1'] }));
    expect(await roster()).toMatchObject({ stageIds: ['p:0', 'p:1'], charts: true });
    await w.as(lead, () => lead.store.updateMember(s.caseId, col.userId, { charts: false }));
    expect(await roster()).toMatchObject({ stageIds: ['p:0', 'p:1'], charts: false });
    await w.as(lead, () => lead.store.updateMember(s.caseId, col.userId, { charts: true }));
    expect(await roster()).toMatchObject({ stageIds: ['p:0', 'p:1'], charts: true });
    // a change of the role alone leaves the grant; a viewer never has the permission, and it comes back with the role
    await w.as(lead, () => lead.store.updateMember(s.caseId, col.userId, { role: 'viewer' }));
    expect(await roster()).toMatchObject({ role: 'viewer', charts: false });
    await w.as(lead, () => lead.store.updateMember(s.caseId, col.userId, { role: 'contributor' }));
    expect(await roster()).toMatchObject({ role: 'contributor', stageIds: ['p:0', 'p:1'], charts: true });
    // a link made for a viewer holds no permission, whatever was asked
    const viewer = w.person('Dr. View', 'perio');
    await join(s, viewer, { role: 'viewer' });
    expect((await w.as(lead, () => lead.store.listMembers(s.caseId))).find((m) => m.userId === viewer.userId)).toMatchObject({ role: 'viewer', charts: false });
    // the server only ever saw ciphertext: the word is nowhere in what the lead sent
    expect(carriedAnywhere(lead.calls, 'charts')).toBe(false);
  });
});

describe('writing a batch (the colleague)', () => {
  it('refuses without the permission (before anything leaves the device), and for a viewer', async () => {
    const s = await setup({ charts: false });
    const before = col.calls.length;
    await expect(write(s)).rejects.toMatchObject({ why: 'not_allowed' });
    await expect(write(s)).rejects.toBeInstanceOf(TeamChartError);
    expect(col.calls.slice(before).some((c) => c.method === 'appendEntry')).toBe(false);
    expect(entriesOf(s, 'chart')).toHaveLength(0);
    expect(await w.as(col, () => pendingFor(s.teamId))).toHaveLength(0);
    // the lead allows it: the very next try works (the server's roster is asked once when the device's copy says no)
    await w.as(lead, () => lead.store.updateMember(s.caseId, col.userId, { charts: true }));
    await expect(write(s)).resolves.toMatchObject({ chartId: expect.stringMatching(/^[A-Za-z0-9_-]{12}$/) });
    expect(entriesOf(s, 'chart')).toHaveLength(1);
    const viewer = w.person('Dr. View', 'perio');
    await join(s, viewer, { role: 'viewer' });
    await expect(write(s, draft(), viewer)).rejects.toMatchObject({ why: 'not_allowed' });
  });

  it('a batch with nothing in it is refused, and what is written is only the word `chart`, the ids and ciphertext (no tooth, no note, no name of an option)', async () => {
    const s = await setup();
    await expect(write(s, { side: 'findings', ops: [] })).rejects.toMatchObject({ why: 'empty' });
    const batch = draft({ ops: [{ fdi: '36', id: 'other', on: true }, { fdi: '16', id: 'mine1', on: true }], note: [{ fdi: '36', text: NOTE_MARKER }], labels: { mine1: { en: LABEL_MARKER, ar: 'اسم' } } });
    const { chartId } = await write(s, batch);
    const [row] = entriesOf(s, 'chart');
    expect(row).toMatchObject({ kind: 'chart', authorId: col.userId });
    expect(carriedAnywhere(col.calls, NOTE_MARKER)).toBe(false);
    expect(carriedAnywhere(col.calls, LABEL_MARKER)).toBe(false);
    expect(carriedAnywhere(col.calls, chartId)).toBe(false);
    expect(JSON.stringify(w.server.peek(s.teamId)!.entries.map((e) => e.data))).not.toMatch(/NOTE-MARKER|LABEL-MARKER/);
    // ...but the colleague's own device reads it back, with the note and the name
    const seen = await open(s, col);
    const [b] = viewOf(seen, col).chartBatches;
    expect(b).toMatchObject({ chartId, state: 'waiting', note: [{ fdi: '36', text: NOTE_MARKER }], labels: { mine1: { en: LABEL_MARKER } } });
  });

  it('works offline: the batch waits in the outbox, shows at once, and is sent once, in order, when the network is back', async () => {
    const s = await setup();
    // the colleague has the case open (that is where the pop-up is): this device knows the roster
    await open(s, col);
    w.server.offline.add(col.userId);
    const { chartId } = await write(s);
    expect(entriesOf(s, 'chart')).toHaveLength(0);
    expect(await w.as(col, () => pendingFor(s.teamId))).toHaveLength(1);
    // the colleague sees it at once, waiting for the lead (offline, from the device)
    const offlineView = viewOf(await open(s, col), col);
    expect(offlineView.chartBatches.map((b) => [b.chartId, b.state])).toEqual([[chartId, 'waiting']]);
    w.server.offline.delete(col.userId);
    await w.as(col, () => col.store.open(s.teamId));
    await w.as(col, async () => {
      const { flushOutbox } = await import('../outbox');
      await flushOutbox(col.deps.api);
    });
    expect(entriesOf(s, 'chart')).toHaveLength(1);
    expect(await w.as(col, () => pendingFor(s.teamId))).toHaveLength(0);
    // sending again changes nothing (the entry id is the row id)
    await w.as(col, async () => {
      const { flushOutbox } = await import('../outbox');
      await flushOutbox(col.deps.api);
    });
    expect(entriesOf(s, 'chart')).toHaveLength(1);
  });

  it('a batch too big for one entry says so instead of failing silently (the names of many options of their own can be)', async () => {
    const s = await setup();
    const ops = Array.from({ length: 40 }, (_, i) => ({ fdi: '16', id: `mine${i}`, on: true }));
    const labels = Object.fromEntries(ops.map((o) => [o.id, { en: 'E'.repeat(60), ar: 'ع'.repeat(60) }]));
    await expect(write(s, { side: 'findings', ops, labels })).rejects.toMatchObject({ why: 'too_big' });
    expect(entriesOf(s, 'chart')).toHaveLength(0);
    expect(await w.as(col, () => pendingFor(s.teamId))).toHaveLength(0);
  });
});

describe('waiting for the lead', () => {
  it('a pass puts the batch into the waiting layer of the real case and leaves the teeth alone; a second pass changes nothing and makes one request', async () => {
    const s = await setup();
    const { chartId } = await write(s, draft({ ops: [{ fdi: '16', id: 'caries.deep', on: true }] }));
    const before = await leadCase(s);
    expect(teeth(before)['16']).toBeUndefined();
    const r = await pass(s);
    expect(r).toMatchObject({ applied: true });
    const c = await leadCase(s);
    const layer = readChartLayer(c.widgets);
    expect(layer.pending.map((p) => [p.chartId, p.side, p.by.userId])).toEqual([[chartId, 'findings', col.userId]]);
    expect(teeth(c)['16']).toBeUndefined();
    expect(layer.decided.size).toBe(0);
    // idempotent
    const widgets = JSON.stringify(c.widgets);
    const from = lead.calls.length;
    expect(await pass(s)).toMatchObject({ applied: false, published: false });
    expect(JSON.stringify((await leadCase(s)).widgets)).toBe(widgets);
    expect(lead.calls.slice(from).map((x) => x.method)).toEqual(['open']);
  });

  it('everybody sees it at once, marked as waiting: the lead, the colleague and a second device of the colleague; the real chart is not changed', async () => {
    const s = await setup();
    const second = w.device(col);
    await w.as(second, () => saveTeamKey(s.teamId, s.key));
    const { chartId } = await write(s);
    // before any pass of the lead's engine the journal already shows it
    for (const [who, label] of [[lead, 'lead'], [col, 'colleague'], [second, 'second device']] as const) {
      const c = await open(s, who);
      const v = viewOf(c, who);
      expect(waitingChartBatches(v).map((b) => b.chartId), label).toEqual([chartId]);
      const o = chartWithWaiting(parseToothChart(c.body.widgets?.teeth), waitingChartBatches(v, 'findings'));
      expect(o.chart.teeth['16']?.status, label).toEqual(['caries.deep']);
      expect(o.waiting['16'], label).toMatchObject({ add: ['caries.deep'], by: [{ userId: col.userId }] });
      expect(parseToothChart(c.body.widgets?.teeth).teeth['16'], label).toBeUndefined();
    }
    // the list of shared cases says how many wait (a badge on the card)
    expect((await w.as(lead, () => lead.store.listShared()))[0]).toMatchObject({ chartsWaiting: 1 });
    // after the lead's pass and publish the colleague sees it from the shared copy too, still once
    await pass(s);
    const after = viewOf(await open(s, col), col);
    expect(after.chartBatches).toHaveLength(1);
    expect(after.chartBatches[0]).toMatchObject({ chartId, state: 'waiting', source: 'journal' });
    expect(after.canEditCharts).toBe(true);
  });

  it('the permission is judged again by every device: a batch from a colleague who lost it is ignored, and the lead\'s pass takes it off the waiting layer', async () => {
    const s = await setup();
    await write(s);
    await pass(s);
    expect(readChartLayer((await leadCase(s)).widgets).pending).toHaveLength(1);
    await w.as(lead, () => lead.store.updateMember(s.caseId, col.userId, { charts: false }));
    const v = viewOf(await open(s, lead), lead);
    expect(v.chartBatches).toEqual([]);
    expect(v.rejected.map((r) => r.reason)).toEqual(['no_chart_permission']);
    await pass(s);
    expect(readChartLayer((await leadCase(s)).widgets)).toMatchObject({ pending: [], decided: new Map() });
  });

  it('no more than 20 batches wait: the 21st is left out with a reason until one is answered', async () => {
    const s = await setup();
    const ids: string[] = [];
    for (let i = 0; i < 21; i++) {
      w.server.advance(1000);
      ids.push((await write(s, draft({ ops: [{ fdi: '16', id: i % 2 ? 'caries' : 'caries.deep', on: true }] }))).chartId);
    }
    await pass(s);
    const v = viewOf(await open(s, lead), lead);
    expect(v.chartBatches.filter((b) => b.state === 'waiting')).toHaveLength(CHART_LIMITS.waiting);
    expect(v.rejected.filter((r) => r.reason === 'too_many_waiting')).toHaveLength(1);
    expect(readChartLayer((await leadCase(s)).widgets).pending).toHaveLength(CHART_LIMITS.waiting);
    // answering one lets the 21st in
    await w.as(lead, () => lead.store.decideChartEdit(s.teamId, ids[0]!, 'declined'));
    await pass(s);
    const again = viewOf(await open(s, lead), lead);
    expect(again.chartBatches.find((b) => b.chartId === ids[20])?.state).toBe('waiting');
    expect(readChartLayer((await leadCase(s)).widgets).pending.map((p) => p.chartId)).toContain(ids[20]);
  });
});

describe('the lead approves', () => {
  it('approving puts the edit into the real case, tells the team, and the colleague sees it as part of the case after the next publish', async () => {
    const s = await setup();
    const { chartId } = await write(s, draft({ ops: [{ fdi: '16', id: 'caries', on: true }, { fdi: '36', id: 'mine1', on: true }], labels: { mine1: { en: 'My finding', ar: 'ملاحظتي' } } }));
    await pass(s);
    await w.as(lead, () => lead.store.decideChartEdit(s.teamId, chartId, 'accepted', 'Looks right'));
    const c = await leadCase(s);
    expect(teeth(c)['16']?.status).toEqual(['caries']);
    expect(teeth(c)['36']?.status).toEqual(['mine1']);
    expect(parseToothChart(c.widgets?.teeth).labels).toEqual({ mine1: { en: 'My finding', ar: 'ملاحظتي' } });
    expect(readChartLayer(c.widgets)).toMatchObject({ pending: [], decided: new Map([[chartId, 'a']]) });
    // the decision entry: kind `decision`, its proposalId is the batch's id, the lead's note rides inside
    const decisions = entriesOf(s, 'decision');
    expect(decisions).toHaveLength(1);
    expect(decisions[0]!.id).toBe(decisionEntryId(chartId));
    // the colleague, after the lead's publish: approved, and already part of the case they read
    await pass(s);
    const seen = await open(s, col);
    const v = viewOf(seen, col);
    expect(v.chartBatches[0]).toMatchObject({ state: 'approved', applied: true, decision: { note: 'Looks right' } });
    expect(waitingChartBatches(v)).toEqual([]);
    expect(parseToothChart(seen.body.widgets?.teeth).teeth['16']?.status).toEqual(['caries']);
    // answering again, by hand or by the engine, changes nothing and writes nothing
    const widgets = JSON.stringify(c.widgets);
    await w.as(lead, () => lead.store.decideChartEdit(s.teamId, chartId, 'accepted'));
    await w.as(lead, () => lead.store.decideChartEdit(s.teamId, chartId, 'declined'));
    await pass(s);
    await pass(s);
    expect(JSON.stringify((await leadCase(s)).widgets)).toBe(widgets);
    expect(entriesOf(s, 'decision')).toHaveLength(1);
  });

  it('on the plan side the steps go into the colleague\'s stage, and the plan follow-ups run', async () => {
    const s = await setup();
    const { chartId } = await write(s, { side: 'plan', ops: [{ fdi: '16', id: 'crown', on: true }], stageId: 'p:1', steps: [{ optionId: 'crown', text: 'Crown', teeth: ['16'] }] });
    await pass(s);
    await w.as(lead, () => lead.store.decideChartEdit(s.teamId, chartId, 'accepted'));
    const c = await leadCase(s);
    expect(parseToothPlan(c.widgets?.teethPlan).teeth['16']?.plan).toEqual(['crown']);
    expect(parseToothPlan(c.widgets?.teethPlan)._steps?.['crown@16']).toMatchObject({ stage: 'p:1', text: 'Crown: 16', teeth: ['16'] });
    expect(c.steps['1']?.map((t) => t.text)).toContain('Crown: 16');
  });

  it('refusing takes it off, leaves the chart as it was, and tells the colleague (with the reason)', async () => {
    const s = await setup();
    const { chartId } = await write(s);
    await pass(s);
    const widgetsBefore = JSON.stringify(teeth(await leadCase(s)));
    await w.as(lead, () => lead.store.decideChartEdit(s.teamId, chartId, 'declined', 'Not this tooth'));
    const c = await leadCase(s);
    expect(JSON.stringify(teeth(c))).toBe(widgetsBefore);
    expect(readChartLayer(c.widgets)).toMatchObject({ pending: [], decided: new Map([[chartId, 'r']]) });
    await pass(s);
    const v = viewOf(await open(s, col), col);
    expect(v.chartBatches[0]).toMatchObject({ state: 'refused', applied: true, decision: { note: 'Not this tooth', by: { userId: lead.userId } } });
    expect(waitingChartBatches(v)).toEqual([]);
  });

  it('only the lead can answer, and a batch nobody wrote is not found', async () => {
    const s = await setup();
    const { chartId } = await write(s);
    await expect(w.as(col, () => col.store.decideChartEdit(s.teamId, chartId, 'accepted'))).rejects.toMatchObject({ why: 'not_allowed' });
    await expect(w.as(lead, () => lead.store.decideChartEdit(s.teamId, 'nosuchchart1', 'accepted'))).rejects.toMatchObject({ name: 'TeamNotFound' });
    expect(entriesOf(s, 'decision')).toHaveLength(0);
  });
});

describe('replays and the lead\'s other device', () => {
  it('the answer given on one device reaches the other without anything being applied twice, in any order of passes', async () => {
    const s = await setup();
    const b = w.device(lead);
    const { chartId } = await write(s, draft({ ops: [{ fdi: '16', id: 'caries.deep', on: true }, { fdi: '26', id: 'missing', on: true }] }));
    await pass(s);
    // device B has a copy of the case from before the answer
    const copy = await leadCase(s);
    await w.as(b, async () => void (await db.cases.put(structuredClone(copy))));
    await w.as(lead, () => lead.store.decideChartEdit(s.teamId, chartId, 'accepted'));
    const a1 = JSON.stringify((await leadCase(s)).widgets);
    // B catches up from the journal: the same chart, the same answers
    await pass(s, b);
    const bCase = await leadCase(s, b);
    expect(teeth(bCase)['16']?.status).toEqual(['caries.deep']);
    expect(teeth(bCase)['26']?.status).toEqual(['missing']);
    expect(readChartLayer(bCase.widgets)).toMatchObject({ pending: [], decided: new Map([[chartId, 'a']]) });
    const b1 = JSON.stringify(bCase.widgets);
    // any number of further passes, on either device, changes nothing and writes no second decision
    for (let i = 0; i < 3; i++) {
      await pass(s, b);
      await pass(s);
    }
    expect(JSON.stringify((await leadCase(s, b)).widgets)).toBe(b1);
    expect(JSON.stringify((await leadCase(s)).widgets)).toBe(a1);
    expect(entriesOf(s, 'decision')).toHaveLength(1);
    // and B cannot answer it again
    await w.as(b, () => b.store.decideChartEdit(s.teamId, chartId, 'declined'));
    expect(readChartLayer((await leadCase(s, b)).widgets).decided.get(chartId)).toBe('a');
    expect(entriesOf(s, 'decision')).toHaveLength(1);
  });

  it('a device that never saw the batch waiting still learns the refusal and does not keep it waiting', async () => {
    const s = await setup();
    const b = w.device(lead);
    const old = await leadCase(s);
    await w.as(b, async () => void (await db.cases.put(structuredClone(old))));
    const { chartId } = await write(s);
    await pass(s);
    await w.as(lead, () => lead.store.decideChartEdit(s.teamId, chartId, 'declined'));
    await pass(s, b);
    expect(readChartLayer((await leadCase(s, b)).widgets)).toMatchObject({ pending: [], decided: new Map([[chartId, 'r']]) });
    expect(teeth(await leadCase(s, b))['16']).toBeUndefined();
  });

  it('a case that remembers as many answers as it can keep does not catch up from the journal by itself (a missing key may only mean an old one was let go)', async () => {
    const s = await setup();
    const b = w.device(lead);
    const { chartId } = await write(s);
    await pass(s);
    const copy = await leadCase(s);
    const full = Object.fromEntries(Array.from({ length: CHART_LIMITS.decided }, (_, i) => [`old${String(i).padStart(9, '0')}`, 'a']));
    copy.widgets = { ...copy.widgets, teeth: { ...(copy.widgets!.teeth as object), _decided: full } };
    await w.as(b, async () => void (await db.cases.put(copy)));
    await w.as(lead, () => lead.store.decideChartEdit(s.teamId, chartId, 'accepted'));
    await pass(s, b);
    expect(teeth(await leadCase(s, b))['16']).toBeUndefined();
    expect(readChartLayer((await leadCase(s, b)).widgets).decided.has(chartId)).toBe(false);
  });

  it('the app closed between applying the answer and sending it: the next pass sends the same decision entry once', async () => {
    const s = await setup();
    const { chartId } = await write(s);
    await pass(s);
    // the first half of an answer, done by hand: the case has it, the journal does not
    await w.as(lead, async () => {
      const c = (await getCase(s.caseId))!;
      await settleChart(s.caseId, { chartId, side: 'findings', ops: [{ fdi: '16', id: 'caries.deep', on: true }] }, 'accepted', { sp: getSpecialty(c.specialty), now: w.server.clock });
    });
    expect(entriesOf(s, 'decision')).toHaveLength(0);
    // the colleague's screen already sees it answered, from the shared copy, once the lead has published (the pass does)
    await pass(s);
    expect(entriesOf(s, 'decision').map((e) => e.id)).toEqual([decisionEntryId(chartId)]);
    await pass(s);
    await pass(s);
    expect(entriesOf(s, 'decision')).toHaveLength(1);
    const v = viewOf(await open(s, col), col);
    expect(v.chartBatches[0]).toMatchObject({ state: 'approved', applied: true });
    expect(v.chartBatches[0]!.decision).toBeDefined();
  });
});

describe('an older lead app', () => {
  it('moving the checkpoint past a batch (an app that does not know the kind drops it and advances foldedSeq) does not make it disappear for a newer device', async () => {
    const s = await setup();
    const { chartId } = await write(s);
    const second = w.device(col);
    await w.as(second, () => saveTeamKey(s.teamId, s.key));
    // The older lead app: it publishes a body that has folded everything up to a far sequence number, and knows nothing of the waiting layer.
    await w.as(lead, async () => {
      const c = (await getCase(s.caseId))!;
      const key = await importTeamKey(s.key);
      const body = toSharedBody({ ...c, widgets: withoutChartLayer(c.widgets) }, getSpecialty(c.specialty), [], { showPatient: false, foldedSeq: 9999, caseUpdatedAt: c.updatedAt, salt: s.key });
      const rev = w.server.peek(s.teamId)!.case.bodyRev;
      await w.server.as(lead.userId).putBody(s.teamId, await sealJson(body, key), rev);
    });
    for (const who of [col, second]) {
      const v = viewOf(await open(s, who), who);
      expect(v.chartBatches.map((b) => [b.chartId, b.state]), who.name).toEqual([[chartId, 'waiting']]);
    }
  });

  it('what an older colleague app does with a chart entry: it does not know the kind, so the entry is skipped; the rest of the case reads as before', async () => {
    const s = await setup();
    await write(s);
    const { stampRow } = await import('../pull');
    const row = w.server.peek(s.teamId)!.entries.find((e) => e.kind === 'chart')!;
    const key = await importTeamKey(s.key);
    const dto = { seq: row.seq, id: row.id, authorId: row.authorId, kind: row.kind, data: row.data, createdAt: row.createdAt };
    // an app whose kind list lacks `chart` finds no matching type for it: simulated by a row that says another kind
    expect(await stampRow({ ...dto, kind: 'comment' }, key, [])).toBeNull();
    expect(await stampRow(dto, key, [])).not.toBeNull();
  });
});

describe('Undo and the lead\'s quiet changes', () => {
  async function openInEditor(s: Shared): Promise<CaseRecord> {
    const c = await leadCase(s);
    useEditor.setState({ c: structuredClone(c), past: [], future: [], save: 'saved' });
    return c;
  }

  it('an approval survives an undo of an unrelated edit (and a redo), because the answer is written into every step of the history', async () => {
    const s = await setup();
    const { chartId } = await write(s);
    await pass(s);
    await w.as(lead, async () => {
      await openInEditor(s);
      // an unrelated edit of the dentist: one undo step
      useEditor.getState().update((d) => {
        d.findings = [...d.findings, { text: 'Unrelated', flag: false }];
      });
      const c = useEditor.getState().c!;
      await settleChart(s.caseId, { chartId, side: 'findings', ops: [{ fdi: '16', id: 'caries.deep', on: true }] }, 'accepted', { sp: getSpecialty(c.specialty), now: w.server.clock });
      expect(teeth(useEditor.getState().c!)['16']?.status).toEqual(['caries.deep']);
      useEditor.getState().undo();
      const undone = useEditor.getState().c!;
      expect(undone.findings.some((f) => f.text === 'Unrelated')).toBe(false);
      expect(teeth(undone)['16']?.status).toEqual(['caries.deep']);
      expect(readChartLayer(undone.widgets)).toMatchObject({ pending: [], decided: new Map([[chartId, 'a']]) });
      useEditor.getState().redo();
      expect(teeth(useEditor.getState().c!)['16']?.status).toEqual(['caries.deep']);
      expect(useEditor.getState().c!.findings.some((f) => f.text === 'Unrelated')).toBe(true);
    });
  });

  it('a restored saved version keeps the answers: a batch the lead already answered does not come back as waiting', async () => {
    const s = await setup();
    const { chartId } = await write(s);
    await pass(s);
    const waiting = await leadCase(s); // has the batch in the waiting layer
    await w.as(lead, async () => {
      await openInEditor(s);
      const c = useEditor.getState().c!;
      await settleChart(s.caseId, { chartId, side: 'findings', ops: [{ fdi: '16', id: 'caries.deep', on: true }] }, 'declined', { sp: getSpecialty(c.specialty), now: w.server.clock });
      useEditor.getState().replace(waiting, undefined);
      const restored = useEditor.getState().c!;
      expect(readChartLayer(restored.widgets)).toMatchObject({ pending: [], decided: new Map([[chartId, 'r']]) });
    });
    // and the engine does not put it back
    await pass(s);
    expect(readChartLayer((await leadCase(s)).widgets).pending).toEqual([]);
  });

  it('a case that is open on screen gets the waiting layer without a new undo step, and the layer is in the history too (an undo does not lose it)', async () => {
    const s = await setup();
    await write(s);
    await w.as(lead, async () => {
      await openInEditor(s);
      useEditor.getState().update((d) => {
        d.findings = [...d.findings, { text: 'Edit', flag: false }];
      });
      const steps = useEditor.getState().past.length;
      expect(steps).toBe(1);
      await syncNow(s.caseId, lead.deps);
      const open = useEditor.getState();
      expect(open.past).toHaveLength(steps);
      expect(readChartLayer(open.c!.widgets).pending).toHaveLength(1);
      expect(readChartLayer(open.past[0]!.widgets).pending).toHaveLength(1);
      open.undo();
      expect(readChartLayer(useEditor.getState().c!.widgets).pending).toHaveLength(1);
      // the saved case has it too
      expect(readChartLayer((await getCase(s.caseId))!.widgets).pending).toHaveLength(1);
    });
  });
});

describe('the case record is only ever changed through the layer', () => {
  it('the lead\'s published shared copy carries the waiting layer for the team, and the cached copy of a colleague never makes it the colleague\'s chart', async () => {
    const s = await setup();
    await write(s);
    await pass(s);
    const row = await w.as(col, async () => {
      await col.store.open(s.teamId);
      return getCaseRow(s.teamId);
    });
    const body = row!.body as { content: { widgets: { teeth?: { _pending?: Record<string, unknown> } } } };
    expect(Object.keys(body.content.widgets.teeth?._pending ?? {})).toHaveLength(1);
    // the colleague's view of the chart (what it draws as the real chart) has no tooth in it
    const c = await open(s, col);
    expect(parseToothChart(c.body.widgets?.teeth).teeth).toEqual({});
  });
});
