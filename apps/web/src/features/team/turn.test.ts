import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEAM_TURN_MAX_RECIPIENTS } from '@casecapture/shared';
import { closeUserDb, deleteUserDb, openUserDb } from '@/storage/db';
import type { TeamMember } from './journal';
import { announceTurn, claimTurn, releaseTurn, turnRecipients, type TurnInput } from './turn';

const stage = (id: string, done: number, total: number) => ({ id, done, total });
const lead: TeamMember = { userId: 'lead', name: 'Lead', role: 'lead', joinedAt: 0 };
const col = (userId: string, stageIds: string[], role: TeamMember['role'] = 'contributor'): TeamMember => ({ userId, name: userId, role, joinedAt: 1, stageIds });
const input = (stages: ReturnType<typeof stage>[], members: TeamMember[]): TurnInput => ({ journey: { stages }, members });

describe('turnRecipients: who hears that it is their turn', () => {
  const stages = [stage('p:0', 2, 2), stage('p:1', 0, 3), stage('p:2', 0, 1)];

  it('tells the colleagues who may edit the NEXT stage, never the author', () => {
    const v = input(stages, [lead, col('a', ['p:0']), col('b', ['p:1']), col('c', ['p:1']), col('d', ['p:2'])]);
    expect(turnRecipients(v, 'p:0', 'a')).toEqual(['b', 'c']);
    // the author owns the next stage too: nobody else does, so nobody is told (the lead is not a fallback for a stage that has an owner)
    expect(turnRecipients(input(stages, [lead, col('a', ['p:0', 'p:1'])]), 'p:0', 'a')).toEqual([]);
    expect(turnRecipients(v, 'p:0', 'b')).toEqual(['c']);
  });

  it('a viewer, and a contributor of another stage, are never told', () => {
    const v = input(stages, [lead, col('v', ['p:1'], 'viewer'), col('o', ['p:2'])]);
    // no contributor owns p:1: the lead is told
    expect(turnRecipients(v, 'p:0', 'x')).toEqual(['lead']);
  });

  it('falls back to the lead when nobody but the lead may edit the next stage, but not when the lead is the author', () => {
    const v = input(stages, [lead, col('a', ['p:0'])]);
    expect(turnRecipients(v, 'p:0', 'a')).toEqual(['lead']);
    expect(turnRecipients(v, 'p:0', 'lead')).toEqual([]);
  });

  it('skips a stage with no steps and a stage that is already done', () => {
    const s = [stage('p:0', 1, 1), stage('p:1', 0, 0), stage('p:2', 4, 4), stage('x:q', 0, 2)];
    const v = input(s, [lead, col('a', ['p:0']), col('z', ['x:q']), col('m', ['p:1'])]);
    expect(turnRecipients(v, 'p:0', 'a')).toEqual(['z']);
  });

  it('looks at an earlier open stage when nothing open comes after', () => {
    const s = [stage('p:0', 0, 2), stage('p:1', 1, 1)];
    expect(turnRecipients(input(s, [lead, col('a', ['p:0']), col('b', ['p:1'])]), 'p:1', 'b')).toEqual(['a']);
  });

  it('nobody is told when the journey is complete, or when the stage is not finished', () => {
    const done = [stage('p:0', 2, 2), stage('p:1', 3, 3)];
    expect(turnRecipients(input(done, [lead, col('a', ['p:0'])]), 'p:0', 'a')).toEqual([]);
    expect(turnRecipients(input(stages, [lead, col('b', ['p:1'])]), 'p:1', 'a')).toEqual([]);
    expect(turnRecipients(input(stages, [lead]), 'p:9', 'a')).toEqual([]);
    expect(turnRecipients(input([stage('p:0', 0, 0), stage('p:1', 1, 2)], [lead]), 'p:0', 'a')).toEqual([]);
  });

  it('tells at most TEAM_TURN_MAX_RECIPIENTS people', () => {
    const many = Array.from({ length: 9 }, (_, i) => col(`u${i}`, ['p:1']));
    const got = turnRecipients(input(stages, [lead, ...many]), 'p:0', 'author');
    expect(got).toHaveLength(TEAM_TURN_MAX_RECIPIENTS);
    expect(got).toEqual(many.slice(0, TEAM_TURN_MAX_RECIPIENTS).map((m) => m.userId));
  });
});

describe('the memory: one announcement per finished stage', () => {
  let n = 0;
  let db = '';
  beforeEach(async () => {
    db = `turn-memory-${++n}`;
    await openUserDb(db);
  });
  afterEach(async () => {
    closeUserDb();
    await deleteUserDb(db);
  });

  it('claims a stage once, per case, and gives it back on release', async () => {
    expect(await claimTurn('caseAAAAAAAAAAAA', 'p:1')).toBe(true);
    expect(await claimTurn('caseAAAAAAAAAAAA', 'p:1')).toBe(false);
    expect(await claimTurn('caseAAAAAAAAAAAA', 'p:2')).toBe(true);
    expect(await claimTurn('caseBBBBBBBBBBBB', 'p:1')).toBe(true);
    await releaseTurn('caseAAAAAAAAAAAA', 'p:1');
    expect(await claimTurn('caseAAAAAAAAAAAA', 'p:1')).toBe(true);
  });

  it('announceTurn calls the store once, and again only after a failed attempt', async () => {
    const turn = vi.fn(async () => true);
    expect(await announceTurn({ turn }, 'caseAAAAAAAAAAAA', 'p:1', ['b'])).toBe(true);
    expect(await announceTurn({ turn }, 'caseAAAAAAAAAAAA', 'p:1', ['b'])).toBe(false);
    expect(turn).toHaveBeenCalledTimes(1);
    expect(turn).toHaveBeenCalledWith('caseAAAAAAAAAAAA', ['b']);
    const failing = vi.fn(async () => false);
    expect(await announceTurn({ turn: failing }, 'caseAAAAAAAAAAAA', 'p:2', ['b'])).toBe(false);
    expect(await announceTurn({ turn }, 'caseAAAAAAAAAAAA', 'p:2', ['b'])).toBe(true);
    // nobody to tell: nothing is claimed, nothing is called
    expect(await announceTurn({ turn }, 'caseAAAAAAAAAAAA', 'p:3', [])).toBe(false);
    expect(await claimTurn('caseAAAAAAAAAAAA', 'p:3')).toBe(true);
  });

  it('never throws, whatever the store does', async () => {
    const boom = vi.fn(async () => {
      throw new Error('x');
    });
    await expect(announceTurn({ turn: boom }, 'caseAAAAAAAAAAAA', 'p:7', ['b'])).resolves.toBe(false);
  });
});
