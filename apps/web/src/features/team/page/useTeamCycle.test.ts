import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import type { CaseRecord } from '@/domain/types';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { makeEntry, teamView, type Author, type EntryDraft, type JournalEntry, type TeamMember } from '../journal';
import { chainBodyOf, cycleOf } from './useTeamCycle';

/**
 * The numbers of the chain on the team page. The lead's shared copy is the case; a tooth-chart edit a colleague made counts once the lead has approved it (even before it
 * reached the shared copy, because the charts already draw it as part of the chart), and does not count while it waits (the chart draws it marked).
 */

const LEAD: Author = { userId: 'lead', name: 'Dr Lead' };
const SARA: Author = { userId: 'sara', name: 'Dr Sara' };
const lead: TeamMember = { ...LEAD, role: 'lead', joinedAt: 0 };
const sara: TeamMember = { ...SARA, role: 'contributor', joinedAt: 1, stageIds: ['p:1'], charts: true };
const joined = (m: TeamMember): JournalEntry => ({ id: `mj-${m.userId}`, at: 1, by: LEAD, type: 'member_joined', member: m });
const sp = getSpecialty('endo');
const tree = BUILTIN_TREE;

const baseCase = (): CaseRecord => {
  const { c } = fixtureCase('endo');
  c.widgets = { teeth: { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { '16': { status: ['caries.deep'] }, '36': { status: ['caries'] } } } };
  return c;
};
const ID = 'chart0000001';
const planEdit = (): JournalEntry => makeEntry(SARA, { type: 'chart_edit', chartId: ID, side: 'plan', ops: [{ fdi: '16', id: 'rct', on: true }] } as EntryDraft, 1000, 'entry-000001');
const answer = (decision: 'accepted' | 'declined'): JournalEntry => makeEntry(LEAD, { type: 'proposal_decision', proposalId: ID, decision }, 5000, 'ans01lead500');
const view = (c: CaseRecord, entries: JournalEntry[]) => teamView(c, sp, [lead], [joined(lead), joined(sara), ...entries], 'lead');
const numbers = (c: CaseRecord, entries: JournalEntry[]) => {
  const v = view(c, entries);
  return { v, chain: cycleOf(chainBodyOf(c, v, tree), sp, tree, v.journey, 'en').chain };
};

describe('the chain numbers of the team page', () => {
  it('count what the lead recorded and planned, and the steps of the live journey', () => {
    const c = baseCase();
    const { v, chain } = numbers(c, []);
    expect(chain.stepsDone).toBe(v.journey.stepsDone);
    expect(chain.stepsTotal).toBe(v.journey.stepsTotal);
    expect(chain.planned).toBe(0);
    expect(chain.toPlan).toBeGreaterThan(0);
  });

  it('do not count an addition that still waits for the lead (the chart draws it, marked), and use the body itself so nothing is rebuilt', () => {
    const c = baseCase();
    const { v, chain } = numbers(c, [planEdit()]);
    expect(v.chartBatches).toHaveLength(1);
    expect(v.chartBatches[0]!.state).toBe('waiting');
    expect(chainBodyOf(c, v, tree)).toBe(c);
    expect(chain.planned).toBe(0);
  });

  it('count an addition the lead approved even before the shared copy has it (the chart no longer marks it)', () => {
    const c = baseCase();
    const before = numbers(c, [planEdit()]).chain;
    const { v, chain } = numbers(c, [planEdit(), answer('accepted')]);
    expect(v.chartBatches[0]).toMatchObject({ state: 'approved', applied: false });
    const body = chainBodyOf(c, v, tree);
    expect(body).not.toBe(c);
    expect(c.widgets.teethPlan).toBeUndefined(); // the shared copy itself is never changed
    expect(chain.planned).toBe(before.planned + 1);
    expect(chain.toPlan).toBe(before.toPlan - 1);
  });

  it('do not count a refused addition', () => {
    const c = baseCase();
    const { chain } = numbers(c, [planEdit(), answer('declined')]);
    expect(chain.planned).toBe(0);
  });

  it('give an empty reading, not an error, for a case that cannot be read', () => {
    const c = baseCase();
    const v = view(c, []);
    const broken = { ...c, widgets: { teeth: 'garbage', teethPlan: [1] }, problem: null, findings: null } as unknown as CaseRecord;
    expect(() => cycleOf(broken, sp, tree, v.journey, 'en')).not.toThrow();
    expect(cycleOf(broken, sp, tree, v.journey, 'en').chain.stepsTotal).toBe(v.journey.stepsTotal);
  });
});

describe('the lead\'s finding-or-problem split on the team page', () => {
  const body = (): CaseRecord => {
    const c = baseCase();
    c.problem = { '0': [{ text: 'Reversible pulpitis', hl: false }, { text: 'Normal apical tissues', hl: false }] };
    return c;
  };
  const cycle = (c: CaseRecord, findingWords?: readonly string[]) => cycleOf(c, sp, tree, view(c, []).journey, 'en', findingWords);

  it('a copy without the words shows every point as a problem (as the lead\'s older app does)', () => {
    const got = cycle(body());
    expect(got.coverage.rows.every((r) => r.kind === 'problem')).toBe(true);
    expect(got.chain).toMatchObject({ found: got.chain.found, problems: got.chain.found });
  });

  it('the words decide, exactly: a tooth item and a chip named there are findings, the rest are problems', () => {
    const c = body();
    const all = cycle(c);
    const tooth = all.coverage.rows.find((r) => r.status)!;
    const got = cycle(c, ['Normal apical tissues', tooth.text]);
    expect(got.coverage.rows.find((r) => r.text === 'Normal apical tissues')).toMatchObject({ kind: 'finding' });
    expect(got.coverage.rows.find((r) => r.text === 'Reversible pulpitis')).toMatchObject({ kind: 'problem' });
    const flipped = got.coverage.rows.find((r) => r.text === tooth.text)!;
    expect(flipped.kind).toBe('finding');
    expect(flipped.status).toBeUndefined();
    // the numbers drop both: they wait for no treatment (the finding chip is a problem that is not tied to a tooth, and such problems wait for one now)
    expect(got.coverage.toPlan).toBe(all.coverage.toPlan - 2);
    expect(got.chain.found).toBe(all.chain.found);
    // (the tooth item has no chip in this copy, so only the chip counts among the points the case says)
    expect(got.chain.problems).toBe(all.chain.found - 1);
  });
});
