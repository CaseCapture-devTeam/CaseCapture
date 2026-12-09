// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { CaseRecord } from '@/domain/types';
import { BUILT_IN_SPECIALTIES } from '@/features/specialties/catalog';
import { deriveJourney } from '@/features/cases/journey';
import {
  COMMENT_MAX,
  REASON_MAX,
  acceptJournal,
  applyDecision,
  makeEntry,
  mergeJournals,
  parseEntry,
  stageIdOfProposal,
  teamView,
  type Author,
  type EntryDraft,
  type JournalEntry,
  type ProposalView,
  type TeamMember,
} from './journal';

const sp = BUILT_IN_SPECIALTIES.endo!;
const tag = (text: string) => ({ text, hl: false });
const LEAD: Author = { userId: 'lead-1', name: 'Dr. Lead' };
const ANA: Author = { userId: 'ana-1', name: 'Dr. Ana' };
const BOB: Author = { userId: 'bob-1', name: 'Dr. Bob' };
const VIEW: Author = { userId: 'view-1', name: 'Dr. Vee' };

const body = (): CaseRecord =>
  ({
    id: 'c1',
    specialty: 'endo',
    steps: { '0': [tag('Local anesthesia'), tag('Access cavity')], '1': [tag('Glide path')], '2': [tag('Master cone fit'), tag('Core build-up')] },
    plan: [{ id: 'row0', label: 'Diagnosis', values: ['Pulpitis'] }],
    journey: undefined,
    updatedAt: 1,
  }) as unknown as CaseRecord;

const members = (): TeamMember[] => [
  { ...LEAD, role: 'lead', joinedAt: 1 },
  { ...ANA, role: 'contributor', joinedAt: 2, stageIds: ['p:1'] },
  { ...BOB, role: 'contributor', joinedAt: 3, stageIds: ['p:2'] },
  // A viewer keeps the list the lead set before switching them (it is remembered, not owned).
  { ...VIEW, role: 'viewer', joinedAt: 4, stageIds: ['p:1'] },
];

let n = 0;
const id = () => `e${String(++n).padStart(11, '0')}`;
const e = (by: Author, at: number, rest: EntryDraft): JournalEntry => ({ id: id(), at, by, ...rest }) as JournalEntry;
const tick = (by: Author, at: number, stageId: string, stepKey: string, status: 'planned' | 'done' | 'skipped' = 'done') => e(by, at, { type: 'step_status', stageId, stepKey, status });
const view = (entries: JournalEntry[], viewer = LEAD.userId, m = members()) => teamView(body(), sp, m, entries, viewer);
const statusOf = (v: ReturnType<typeof view>, stageId: string, key: string) => v.journey.stages.find((s) => s.id === stageId)!.steps.find((s) => s.key === key)!.status;

/** A tiny deterministic shuffle (so the test does not depend on Math.random). */
function shuffled<T>(list: readonly T[], seed: number): T[] {
  const a = [...list];
  let s = seed;
  for (let i = a.length - 1; i > 0; i--) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    const j = s % (i + 1);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

describe('mergeJournals', () => {
  const list = [tick(LEAD, 30, 'p:0', 'access cavity'), tick(ANA, 10, 'p:1', 'glide path'), e(BOB, 10, { type: 'comment', stageId: 'p:2', text: 'hi' }), tick(LEAD, 20, 'p:0', 'local anesthesia')];

  it('orders by time, then by id', () => {
    const merged = mergeJournals([list]);
    expect(merged.map((x) => x.at)).toEqual([10, 10, 20, 30]);
    const tie = merged.filter((x) => x.at === 10).map((x) => x.id);
    expect(tie).toEqual([...tie].sort());
  });
  it('gives the same result for the same entries in any order and any split into lists', () => {
    const want = JSON.stringify(mergeJournals([list]));
    for (let seed = 1; seed <= 20; seed++) {
      const mixed = shuffled(list, seed);
      expect(JSON.stringify(mergeJournals([mixed]))).toBe(want);
      expect(JSON.stringify(mergeJournals([mixed.slice(0, 2), mixed.slice(2)]))).toBe(want);
      expect(JSON.stringify(mergeJournals([mixed.slice(2), [], mixed.slice(0, 2)]))).toBe(want);
    }
  });
  it('drops an entry that appears twice (the same id in two lists)', () => {
    const merged = mergeJournals([list, list, [list[0]!]]);
    expect(merged).toHaveLength(list.length);
  });
  it('is deterministic even when two entries share an id but differ', () => {
    const a = { ...list[0]!, at: 5 } as JournalEntry;
    const b = { ...list[0]!, at: 7 } as JournalEntry;
    expect(mergeJournals([[a, b]])).toEqual(mergeJournals([[b, a]]));
    expect(mergeJournals([[a, b]])).toHaveLength(1);
  });
  it('does not change its inputs', () => {
    const before = JSON.stringify(list);
    mergeJournals([list]);
    expect(JSON.stringify(list)).toBe(before);
  });
  it('merges 500 entries in well under 50 ms', () => {
    const many = Array.from({ length: 500 }, (_, i) => tick(i % 2 ? ANA : LEAD, 1000 - i, 'p:1', `step ${i % 7}`));
    const t0 = performance.now();
    const merged = mergeJournals([many.slice(0, 250), many.slice(250)]);
    const v = teamView(body(), sp, members(), merged, LEAD.userId);
    expect(performance.now() - t0).toBeLessThan(50);
    expect(merged).toHaveLength(500);
    expect(v.journey.stages).toHaveLength(3);
  });
});

describe('teamView: step status', () => {
  it('shows the lead\'s tick', () => {
    const v = view([tick(LEAD, 10, 'p:0', 'access cavity')]);
    expect(statusOf(v, 'p:0', 'access cavity')).toBe('done');
    expect(v.journey.stepsDone).toBe(1);
  });
  it('the owner of a stage can tick it; the latest tick wins', () => {
    const v = view([tick(ANA, 10, 'p:1', 'glide path'), tick(ANA, 20, 'p:1', 'glide path', 'skipped')]);
    expect(statusOf(v, 'p:1', 'glide path')).toBe('skipped');
    const back = view([tick(ANA, 10, 'p:1', 'glide path'), tick(ANA, 20, 'p:1', 'glide path', 'planned')]);
    expect(statusOf(back, 'p:1', 'glide path')).toBe('planned');
  });
  it('a contributor who does not own the stage is ignored, even when they are later (the owner beats a non-owner)', () => {
    const own = tick(ANA, 10, 'p:1', 'glide path', 'done');
    const intruder = tick(BOB, 99, 'p:1', 'glide path', 'planned');
    const v = view([own, intruder]);
    expect(statusOf(v, 'p:1', 'glide path')).toBe('done');
    expect(v.rejected).toEqual([{ entry: intruder, reason: 'not_owner' }]);
  });
  it('the lead and the owner can both tick one step: the later one wins, in either order of arrival', () => {
    const a = tick(LEAD, 10, 'p:1', 'glide path', 'done');
    const b = tick(ANA, 20, 'p:1', 'glide path', 'skipped');
    expect(statusOf(view([a, b]), 'p:1', 'glide path')).toBe('skipped');
    expect(statusOf(view([b, a]), 'p:1', 'glide path')).toBe('skipped');
    const c = tick(LEAD, 30, 'p:1', 'glide path', 'done');
    expect(statusOf(view([b, c, a]), 'p:1', 'glide path')).toBe('done');
  });
  it('a viewer cannot tick, comment or suggest', () => {
    const entries = [
      tick(VIEW, 10, 'p:0', 'access cavity'),
      e(VIEW, 11, { type: 'comment', stageId: 'p:0', text: 'hello' }),
      e(VIEW, 12, { type: 'proposal', proposalId: 'prop00000001', target: { kind: 'stage_steps', stageId: 'p:0' }, change: { add: ['X'] }, reason: 'why' }),
    ];
    const v = view(entries);
    expect(v.rejected.map((r) => r.reason)).toEqual(['read_only', 'read_only', 'read_only']);
    expect(v.commentCount).toBe(0);
    expect(v.proposals).toHaveLength(0);
    expect(statusOf(v, 'p:0', 'access cavity')).toBe('planned');
  });
  it('keeps the lead\'s own marks in the case as the base', () => {
    const c = body();
    c.journey = { v: 1, marks: { 'p:0|access cavity': { s: 'done', at: 5 } } };
    const v = teamView(c, sp, members(), [], LEAD.userId);
    expect(statusOf(v, 'p:0', 'access cavity')).toBe('done');
    // a later "planned" entry from the lead takes it back
    const v2 = teamView(c, sp, members(), [tick(LEAD, 9, 'p:0', 'access cavity', 'planned')], LEAD.userId);
    expect(statusOf(v2, 'p:0', 'access cavity')).toBe('planned');
  });
  it('dates a done step with its own date when given, else the entry time', () => {
    const v = view([e(LEAD, 100, { type: 'step_status', stageId: 'p:0', stepKey: 'access cavity', status: 'done', doneAt: 50 }), tick(LEAD, 200, 'p:0', 'local anesthesia')]);
    const stage = v.journey.stages[0]!;
    expect(stage.steps.find((s) => s.key === 'access cavity')!.doneAt).toBe(50);
    expect(stage.steps.find((s) => s.key === 'local anesthesia')!.doneAt).toBe(200);
  });
  it('does not change the case it reads', () => {
    const c = body();
    const before = JSON.stringify(c);
    teamView(c, sp, members(), [tick(LEAD, 1, 'p:0', 'access cavity')], LEAD.userId);
    expect(JSON.stringify(c)).toBe(before);
  });
});

describe('teamView: what the viewer may do', () => {
  it('lead: edits every stage, decides, does not suggest', () => {
    const v = view([], LEAD.userId);
    expect(v).toMatchObject({ viewerRole: 'lead', canDecide: true, canPropose: false });
    expect(v.canEdit('p:0') && v.canEdit('p:2')).toBe(true);
  });
  it('contributor: edits only the stages they own, suggests, cannot decide', () => {
    const v = view([], ANA.userId);
    expect(v).toMatchObject({ viewerRole: 'contributor', canDecide: false, canPropose: true });
    expect(v.canEdit('p:1')).toBe(true);
    expect(v.canEdit('p:0')).toBe(false);
    expect(v.stages['p:1']!.canEdit).toBe(true);
    expect(v.stages['p:0']!.canEdit).toBe(false);
    expect(v.stages['p:1']!.owners.map((m) => m.userId)).toEqual([ANA.userId]);
  });
  it('viewer: reads only', () => {
    const v = view([], VIEW.userId);
    expect(v).toMatchObject({ viewerRole: 'viewer', canDecide: false, canPropose: false });
    expect(v.canEdit('p:0')).toBe(false);
  });
  it('someone who is not on the team can do nothing', () => {
    const v = view([], 'stranger');
    expect(v).toMatchObject({ viewerRole: null, canDecide: false, canPropose: false });
    expect(v.canEdit('p:0')).toBe(false);
  });
  it('an entry by someone who is not on the team is ignored', () => {
    const x = tick({ userId: 'stranger', name: 'X' }, 10, 'p:0', 'access cavity');
    const v = view([x]);
    expect(v.rejected).toEqual([{ entry: x, reason: 'not_member' }]);
    expect(statusOf(v, 'p:0', 'access cavity')).toBe('planned');
  });
});

describe('teamView: comments, counts and unread', () => {
  const c1 = e(ANA, 100, { type: 'comment', stageId: 'p:1', text: 'first' });
  const c2 = e(LEAD, 300, { type: 'comment', stageId: 'p:1', text: 'third' });
  const c3 = e(BOB, 200, { type: 'comment', stageId: 'p:2', text: 'other stage' });
  it('groups comments per stage in time order, whatever the arrival order', () => {
    const v = view([c2, c3, c1]);
    expect(v.stages['p:1']!.comments.map((c) => c.text)).toEqual(['first', 'third']);
    expect(v.stages['p:1']!.commentCount).toBe(2);
    expect(v.stages['p:2']!.commentCount).toBe(1);
    expect(v.stages['p:0']!.commentCount).toBe(0);
    expect(v.commentCount).toBe(3);
  });
  it('counts what others wrote after a moment as unread, never the viewer\'s own', () => {
    expect(view([c1, c2, c3], LEAD.userId).unread).toBe(0);
    const v = teamView(body(), sp, members(), [c1, c2, c3], LEAD.userId, { since: 150 });
    expect(v.unread).toBe(1); // c3 only: c1 is before, c2 is the lead's own
    expect(teamView(body(), sp, members(), [c1, c2, c3], ANA.userId, { since: 0 }).unread).toBe(2);
  });
  it('never reports a moment of 0 (the joins a roster is rebuilt from can carry no time): no known time is null', () => {
    const joins = [e(LEAD, 0, { type: 'member_joined', member: { userId: 'x-1', name: 'X', role: 'viewer', joinedAt: 0 } })];
    expect(view(joins).lastActivity).toBeNull();
    expect(view([...joins, tick(LEAD, 0, 'p:1', 'glide path')]).lastActivity).toBeNull();
    expect(view([...joins, c1]).lastActivity).toBe(100);
  });
  it('reports the last activity of the case and of a stage', () => {
    const v = view([c1, c2, c3]);
    expect(v.lastActivity).toBe(300);
    expect(v.stages['p:1']!.lastActivity).toBe(300);
    expect(v.stages['p:0']!.lastActivity).toBeNull();
  });
});

describe('proposals', () => {
  const prop = (at: number, over: Partial<Extract<JournalEntry, { type: 'proposal' }>> = {}) =>
    e(ANA, at, { type: 'proposal', proposalId: 'prop00000001', target: { kind: 'stage_steps', stageId: 'p:2' }, change: { add: ['Crown 16'] }, reason: 'It needs a crown.', ...over });
  const decide = (by: Author, at: number, decision: 'accepted' | 'declined', proposalId = 'prop00000001') => e(by, at, { type: 'proposal_decision', proposalId, decision });

  it('is open until the lead decides', () => {
    const v = view([prop(10)]);
    expect(v.proposals).toHaveLength(1);
    expect(v.proposals[0]).toMatchObject({ proposalId: 'prop00000001', state: 'open', reason: 'It needs a crown.', by: ANA });
    expect(v.openProposals).toBe(1);
  });
  it('the lead accepts or declines', () => {
    const acc = view([prop(10), decide(LEAD, 20, 'accepted')]);
    expect(acc.proposals[0]!.state).toBe('accepted');
    expect(acc.openProposals).toBe(0);
    const dec = view([prop(10), decide(LEAD, 20, 'declined')]);
    expect(dec.proposals[0]!.state).toBe('declined');
  });
  it('a decision by someone who is not the lead is ignored', () => {
    const bad = decide(BOB, 20, 'accepted');
    const v = view([prop(10), bad, decide(ANA, 21, 'accepted')]);
    expect(v.proposals[0]!.state).toBe('open');
    expect(v.rejected.map((r) => r.reason)).toEqual(['not_lead', 'not_lead']);
  });
  it('only the first decision counts', () => {
    const v = view([prop(10), decide(LEAD, 20, 'declined'), decide(LEAD, 30, 'accepted')]);
    expect(v.proposals[0]!.state).toBe('declined');
    expect(v.rejected.map((r) => r.reason)).toEqual(['already_decided']);
  });
  it('a decision for a suggestion that does not exist is ignored', () => {
    const v = view([decide(LEAD, 20, 'accepted', 'nothing00001')]);
    expect(v.rejected.map((r) => r.reason)).toEqual(['unknown_proposal']);
  });
  it('a decision that arrives before its suggestion (a clock difference) waits for nothing: the suggestion is then still open', () => {
    const v = view([decide(LEAD, 5, 'accepted'), prop(10)]);
    expect(v.proposals[0]!.state).toBe('open');
  });
  it('the same suggestion twice is one suggestion', () => {
    const v = view([prop(10), prop(11)]);
    expect(v.proposals).toHaveLength(1);
    expect(v.rejected.map((r) => r.reason)).toEqual(['duplicate']);
  });
  it('the lead edits directly: a suggestion from the lead is not taken', () => {
    const v = view([e(LEAD, 10, { type: 'proposal', proposalId: 'prop00000009', target: { kind: 'stage_steps', stageId: 'p:0' }, change: { add: ['X'] }, reason: 'r' })]);
    expect(v.rejected.map((r) => r.reason)).toEqual(['lead_edits_directly']);
  });
  it('carries the lead\'s note with the decision', () => {
    const v = view([prop(10), e(LEAD, 20, { type: 'proposal_decision', proposalId: 'prop00000001', decision: 'declined', note: 'Not now.' })]);
    expect(v.proposals[0]!.decision).toMatchObject({ by: LEAD, note: 'Not now.' });
  });
});

describe('members: joins and removals', () => {
  it('a removed member\'s later entries are ignored, the earlier ones stay', () => {
    const before = tick(ANA, 10, 'p:1', 'glide path');
    const removal = e(LEAD, 20, { type: 'member_removed', userId: ANA.userId });
    const after = e(ANA, 30, { type: 'comment', stageId: 'p:1', text: 'still here?' });
    const v = view([after, removal, before]);
    expect(statusOf(v, 'p:1', 'glide path')).toBe('done');
    expect(v.commentCount).toBe(0);
    expect(v.rejected).toEqual([{ entry: after, reason: 'not_member' }]);
    expect(v.members.map((m) => m.userId)).toEqual([LEAD.userId, BOB.userId, VIEW.userId]);
    expect(view([removal], ANA.userId).viewerRole).toBeNull();
  });
  it('only the lead removes or adds members; the lead cannot be removed or doubled', () => {
    const x1 = e(BOB, 10, { type: 'member_removed', userId: ANA.userId });
    const x2 = e(LEAD, 11, { type: 'member_removed', userId: LEAD.userId });
    const x3 = e(BOB, 12, { type: 'member_joined', member: { userId: 'new-1', name: 'New', role: 'contributor', joinedAt: 12 } });
    const x4 = e(LEAD, 13, { type: 'member_joined', member: { userId: 'new-2', name: 'Boss', role: 'lead', joinedAt: 13 } });
    const x5 = e(LEAD, 14, { type: 'member_removed', userId: 'nobody-here' });
    const v = view([x1, x2, x3, x4, x5]);
    expect(v.rejected.map((r) => r.reason)).toEqual(['not_lead', 'second_lead', 'not_lead', 'second_lead', 'unknown_member']);
    expect(v.members).toHaveLength(4);
  });
  it('a joined member counts from their join on', () => {
    const early = e({ userId: 'new-1', name: 'New' }, 5, { type: 'comment', stageId: 'p:0', text: 'too early' });
    const join = e(LEAD, 10, { type: 'member_joined', member: { userId: 'new-1', name: 'New', role: 'contributor', joinedAt: 10, stageIds: ['p:0'] } });
    const late = tick({ userId: 'new-1', name: 'New' }, 20, 'p:0', 'access cavity');
    const v = view([late, join, early]);
    expect(v.rejected.map((r) => r.reason)).toEqual(['not_member']);
    expect(statusOf(v, 'p:0', 'access cavity')).toBe('done');
    expect(v.members.map((m) => m.userId)).toContain('new-1');
  });
});

describe('applyDecision', () => {
  const acc = (over: Partial<ProposalView>): ProposalView => ({
    proposalId: 'prop00000001',
    at: 1,
    by: ANA,
    target: { kind: 'stage_steps', stageId: 'p:2' },
    change: { add: ['Crown 16'] },
    reason: 'r',
    state: 'accepted',
    ...over,
  });
  const chips = (c: CaseRecord, slot: string) => c.steps[slot]!.map((t) => t.text);

  it('adds step chips to a stage of the case', () => {
    const out = applyDecision(body(), sp, acc({}));
    expect(chips(out, '2')).toEqual(['Master cone fit', 'Core build-up', 'Crown 16']);
    expect(deriveJourney(out, sp).stages[2]!.steps.map((s) => s.text)).toContain('Crown 16');
  });
  it('removes step chips, and the status of a removed step goes with it', () => {
    const c = body();
    c.journey = { v: 1, marks: { 'p:2|core build-up': { s: 'done', at: 3 } } };
    const out = applyDecision(c, sp, acc({ change: { remove: ['core build-up'] } }));
    expect(chips(out, '2')).toEqual(['Master cone fit']);
    expect(out.journey?.marks).toBeUndefined();
  });
  it('a suggestion that adds steps to a stage the lead removed brings the stage back (nothing is written into a stage that is not shown)', () => {
    const c = body();
    c.steps['2'] = [];
    c.journey = { v: 1, hidden: ['p:2', 'p:0'] };
    expect(deriveJourney(c, sp).stages.map((x) => x.id)).toEqual(['p:1']);
    const out = applyDecision(c, sp, acc({}));
    expect(chips(out, '2')).toEqual(['Crown 16']);
    expect(out.journey?.hidden).toEqual(['p:0']);
    expect(deriveJourney(out, sp).stages.map((x) => x.id)).toEqual(['p:1', 'p:2']);
  });
  it('a suggestion that only removes steps leaves a removed stage removed', () => {
    const c = body();
    c.steps['2'] = [];
    c.journey = { v: 1, hidden: ['p:2'] };
    const out = applyDecision(c, sp, acc({ change: { remove: ['core build-up'] } }));
    expect(out.journey?.hidden).toEqual(['p:2']);
  });
  it('declining (or a suggestion still open) changes nothing', () => {
    const c = body();
    expect(applyDecision(c, sp, acc({ state: 'declined' }))).toBe(c);
    expect(applyDecision(c, sp, acc({ state: 'open' }))).toBe(c);
  });
  it('accepting twice is a no-op the second time', () => {
    const once = applyDecision(body(), sp, acc({}));
    const twice = applyDecision(once, sp, acc({}));
    expect(twice).toEqual(once);
    const rm = acc({ change: { remove: ['Core build-up'] } });
    expect(applyDecision(applyDecision(body(), sp, rm), sp, rm)).toEqual(applyDecision(body(), sp, rm));
  });
  it('does not change the case it was given', () => {
    const c = body();
    const before = JSON.stringify(c);
    applyDecision(c, sp, acc({}));
    expect(JSON.stringify(c)).toBe(before);
  });
  it('adds and removes values in a plan row', () => {
    const out = applyDecision(body(), sp, acc({ target: { kind: 'plan_row', rowId: 'row0' }, change: { add: ['Necrosis'], remove: ['pulpitis'] } }));
    expect(out.plan[0]!.values).toEqual(['Necrosis']);
    expect(applyDecision(body(), sp, acc({ target: { kind: 'plan_row', rowId: 'missing' } }))).toEqual(body());
  });
  it('adds a stage for another specialty, with its steps, once', () => {
    const p = acc({ target: { kind: 'new_stage', specialty: 'prostho', title: 'Prosthodontics' }, change: { add: ['Crown 16'] } });
    const out = applyDecision(body(), sp, p);
    const added = out.journey!.added!;
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ id: stageIdOfProposal('prop00000001'), specialty: 'prostho', title: 'Prosthodontics', steps: [{ text: 'Crown 16', hl: false }] });
    expect(deriveJourney(out, sp).stages.at(-1)!.title).toBe('Prosthodontics');
    expect(applyDecision(out, sp, p)).toEqual(out);
  });
  it('adds steps to a stage the dentist added', () => {
    const withStage = applyDecision(body(), sp, acc({ proposalId: 'prop00000002', target: { kind: 'new_stage', specialty: 'perio', title: 'Periodontics' }, change: { add: ['Scaling'] } }));
    const stageId = stageIdOfProposal('prop00000002');
    const out = applyDecision(withStage, sp, acc({ proposalId: 'prop00000003', target: { kind: 'stage_steps', stageId }, change: { add: ['Re-probe'], remove: ['scaling'] } }));
    expect(out.journey!.added![0]!.steps.map((t) => t.text)).toEqual(['Re-probe']);
    // a suggestion for a stage that is not there changes nothing
    expect(applyDecision(body(), sp, acc({ target: { kind: 'stage_steps', stageId: 'x:gone' } }))).toEqual(body());
  });
  it('writes the clock into updatedAt only when given one', () => {
    expect(applyDecision(body(), sp, acc({}), 777).updatedAt).toBe(777);
    expect(applyDecision(body(), sp, acc({})).updatedAt).toBe(1);
  });
});

describe('parseEntry', () => {
  const ok = tick(ANA, 5, 'p:1', 'glide path');
  it('accepts every known type and gives back a clean copy', () => {
    const samples: JournalEntry[] = [
      ok,
      e(ANA, 5, { type: 'comment', stageId: 'p:1', text: 'x' }),
      e(ANA, 5, { type: 'proposal', proposalId: 'prop00000001', target: { kind: 'new_stage', specialty: 'perio', title: 'T' }, change: { add: ['a'] }, reason: 'r' }),
      e(LEAD, 5, { type: 'proposal_decision', proposalId: 'prop00000001', decision: 'declined', note: 'no' }),
      e(LEAD, 5, { type: 'member_joined', member: { userId: 'm-1', name: 'M', role: 'viewer', joinedAt: 1 } }),
      e(LEAD, 5, { type: 'member_removed', userId: 'm-1' }),
      e(ANA, 5, { type: 'photo_added', stageId: 'p:1', blobId: 'AbCd_fGh-JkLmNoP', r: 'b', w: 1600, h: 1200 }),
      e(ANA, 5, { type: 'photo_added', stageId: 'p:1', blobId: 'AbCd_fGh-JkLmNoP', stepKey: 'glide path', r: 'a', w: 800, h: 600 }),
      e(ANA, 5, { type: 'photo_added', stageId: 'dx', blobId: 'AbCd_fGh-JkLmNoP', pointKey: 'c:deep bite', r: 'd', w: 800, h: 600 }),
    ];
    for (const s of samples) expect(parseEntry(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });
  it('drops a type it does not know, without throwing (a newer app\'s entry)', () => {
    expect(parseEntry({ ...ok, type: 'hologram' })).toBeNull();
  });
  it('a picture on a line of the diagnosis carries a point key of typed words (c:...) and nothing else is read', () => {
    const photo = (pointKey: unknown) => parseEntry({ ...e(ANA, 5, { type: 'photo_added', stageId: 'dx', blobId: 'AbCd_fGh-JkLmNoP', r: 'd', w: 1, h: 1 }), pointKey });
    expect(photo('c:deep bite')).toMatchObject({ pointKey: 'c:deep bite' });
    for (const bad of ['', 'deep bite', 'i:teeth|caries', 'c:', 7, null, {}, 'c:' + 'x'.repeat(201)]) expect(photo(bad), String(bad)).toBeNull();
    // without one it is the picture of a stage or a step, as ever
    expect(parseEntry(e(ANA, 5, { type: 'photo_added', stageId: 'p:1', blobId: 'AbCd_fGh-JkLmNoP', r: 'd', w: 1, h: 1 }))).not.toHaveProperty('pointKey');
  });
  it('drops anything that is not an entry, without throwing', () => {
    for (const bad of [null, undefined, 5, 'x', [], {}, { ...ok, id: '' }, { ...ok, id: 'has space' }, { ...ok, at: 'now' }, { ...ok, at: -1 }, { ...ok, by: null }, { ...ok, by: { userId: 'a' } }, { ...ok, status: 'maybe' }, { ...ok, stageId: '' }]) {
      expect(() => parseEntry(bad)).not.toThrow();
      expect(parseEntry(bad)).toBeNull();
    }
    expect(parseEntry({ get id(): string { throw new Error('boom'); } })).toBeNull();
  });
  it('limits the lengths: a comment of at most 500, a reason of at most 300 and never empty', () => {
    const comment = (text: string) => parseEntry({ ...e(ANA, 1, { type: 'comment', stageId: 'p:1', text: 'x' }), text });
    expect(comment('a'.repeat(COMMENT_MAX))).not.toBeNull();
    expect(comment('a'.repeat(COMMENT_MAX + 1))).toBeNull();
    expect(comment('   ')).toBeNull();
    const proposal = (reason: unknown) => parseEntry({ ...e(ANA, 1, { type: 'proposal', proposalId: 'prop00000001', target: { kind: 'stage_steps', stageId: 'p:1' }, change: { add: ['a'] }, reason: 'x' }), reason });
    expect(proposal('r'.repeat(REASON_MAX))).not.toBeNull();
    expect(proposal('r'.repeat(REASON_MAX + 1))).toBeNull();
    expect(proposal('')).toBeNull();
    expect(proposal(undefined)).toBeNull();
  });
  it('needs a change in a proposal, trims and de-duplicates its steps', () => {
    const p = (change: unknown) => parseEntry({ ...e(ANA, 1, { type: 'proposal', proposalId: 'prop00000001', target: { kind: 'stage_steps', stageId: 'p:1' }, change: { add: ['a'] }, reason: 'x' }), change });
    expect(p({})).toBeNull();
    expect(p({ add: [] })).toBeNull();
    expect(p({ add: 'x' })).toBeNull();
    expect(p({ add: [' Crown ', 'crown', '', 'Post'] })).toMatchObject({ change: { add: ['Crown', 'Post'] } });
    expect(p({ note: 'just a note' })).toMatchObject({ change: { note: 'just a note' } });
  });
  it('checks the target and the decision', () => {
    const target = (t: unknown) => parseEntry({ ...e(ANA, 1, { type: 'proposal', proposalId: 'prop00000001', target: { kind: 'stage_steps', stageId: 'p:1' }, change: { add: ['a'] }, reason: 'x' }), target: t });
    expect(target({ kind: 'stage_steps' })).toBeNull();
    expect(target({ kind: 'nope' })).toBeNull();
    expect(target({ kind: 'new_stage', specialty: 'perio' })).toBeNull();
    expect(parseEntry({ ...e(LEAD, 1, { type: 'proposal_decision', proposalId: 'prop00000001', decision: 'accepted' }), decision: 'maybe' })).toBeNull();
  });
});

describe('acceptJournal', () => {
  it('keeps a member\'s own good entries and drops damaged and foreign ones', () => {
    const mine = tick(ANA, 5, 'p:1', 'glide path');
    const foreign = tick(BOB, 6, 'p:2', 'master cone fit');
    const out = acceptJournal(ANA.userId, [mine, foreign, { type: 'future' }, null, 'x']);
    expect(out).toEqual([mine]);
    expect(acceptJournal(ANA.userId, 'not a list')).toEqual([]);
  });
});

describe('makeEntry', () => {
  it('stamps id, time and author', () => {
    const entry = makeEntry(ANA, { type: 'comment', stageId: 'p:1', text: 'hi' }, 123);
    expect(entry).toMatchObject({ type: 'comment', at: 123, by: ANA, stageId: 'p:1', text: 'hi' });
    expect(entry.id).toMatch(/^[a-z0-9]{12}$/);
    expect(parseEntry(entry)).toEqual(entry);
  });
});
