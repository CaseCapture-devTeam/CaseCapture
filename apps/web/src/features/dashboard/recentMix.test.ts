import { describe, expect, it } from 'vitest';
import type { CaseRecord } from '@/domain/types';
import type { SharedCaseSummary } from '@/features/team/store';
import { homeShared, mergeRecent } from './recentMix';

const own = (id: string, updatedAt: number) => ({ id, updatedAt }) as CaseRecord;
const shared = (id: string, lastActivity: number | null, over: Partial<SharedCaseSummary> = {}): SharedCaseSummary => ({
  id,
  title: id,
  sample: false,
  lead: { userId: 'lead-1', name: 'Dr. Lead' },
  specialtyId: 'endo',
  role: 'contributor',
  stepsDone: 0,
  stepsTotal: 0,
  commentCount: 0,
  openProposals: 0,
  lastActivity,
  locked: false,
  endsAt: null,
  unread: 0,
  ...over,
});
const ids = (list: ReturnType<typeof mergeRecent>) => list.map((x) => (x.kind === 'own' ? x.c.id : x.s.id));

describe('homeShared', () => {
  it('keeps the cases the dentist was invited to and drops the ones they lead and the locked ones', () => {
    const list = [shared('a', 1), shared('b', 2, { role: 'lead' }), shared('c', 3, { locked: true }), shared('d', 4, { role: 'viewer' })];
    expect(homeShared(list).map((s) => s.id)).toEqual(['a', 'd']);
  });
});

describe('mergeRecent', () => {
  it('puts own and shared cases in one list, most recent activity first', () => {
    const out = mergeRecent([own('o1', 500), own('o2', 100)], [shared('s1', 300), shared('s2', 900)], 8);
    expect(ids(out)).toEqual(['s2', 'o1', 's1', 'o2']);
  });

  it('a shared case with no activity counts as 0 (last), and a tie keeps the dentist\'s own case first', () => {
    expect(ids(mergeRecent([own('o1', 0)], [shared('s1', null)], 8))).toEqual(['o1', 's1']);
    expect(ids(mergeRecent([own('o1', 50)], [shared('s1', 50)], 8))).toEqual(['o1', 's1']);
  });

  it('keeps the limit across both kinds', () => {
    const out = mergeRecent([own('o1', 10), own('o2', 8), own('o3', 6)], [shared('s1', 9), shared('s2', 7), shared('s3', 5)], 4);
    expect(ids(out)).toEqual(['o1', 's1', 'o2', 's2']);
  });
});
