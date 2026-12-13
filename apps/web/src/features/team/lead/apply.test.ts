import { describe, expect, it } from 'vitest';
import type { CaseRecord } from '@/domain/types';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { chipKey } from '@/lib/chipAlias';
import type { Author, EntryDraft, JournalEntry, TeamMember } from '../journal';
import type { StampedRow } from '../pull';
import { applyEntries, importedPhotoId, type ApplyContext } from './apply';

const LEAD: Author = { userId: 'lead', name: 'Dr. Lead' };
const COL: Author = { userId: 'col', name: 'Dr. Col' };
const OTHER: Author = { userId: 'oth', name: 'Dr. Other' };
const VIEWER: Author = { userId: 'vw', name: 'Dr. Viewer' };
const leadMember: TeamMember = { ...LEAD, role: 'lead', joinedAt: 0 };

const joined = (who: Author, role: 'contributor' | 'viewer', stageIds?: string[]): JournalEntry => ({
  id: `mj-${who.userId}`,
  at: 1,
  by: LEAD,
  type: 'member_joined',
  member: { ...who, role, joinedAt: 2, ...(stageIds ? { stageIds } : {}) },
});

let seq = 0;
const row = (by: Author, kind: StampedRow['kind'], entry: EntryDraft & { at?: number; id?: string }): StampedRow => {
  seq += 1;
  const at = entry.at ?? 1_000 + seq;
  return { seq, authorId: by.userId, kind, entry: { ...entry, id: entry.id ?? `e${String(seq).padStart(11, '0')}`, at, by } as JournalEntry };
};

const ctx = (over: Partial<ApplyContext> = {}): ApplyContext => ({ have: new Set(), tombstones: new Set(), lead: leadMember, now: 9_999_999, ...over });

function fresh(): { c: CaseRecord; sp: ReturnType<typeof fixtureCase>['sp']; chip0: string; chip1: string } {
  seq = 0;
  const { c, sp } = fixtureCase('endo');
  return { c, sp, chip0: c.steps['0']![0]!.text, chip1: c.steps['1']![0]!.text };
}

describe('applyEntries', () => {
  it('ticks a step only on a stage the colleague owns, only from a contributor, and never replays the lead own tick over the case', () => {
    const { c, sp, chip0, chip1 } = fresh();
    const events = [joined(COL, 'contributor', ['p:1']), joined(VIEWER, 'viewer')];
    const rows = [
      row(COL, 'step', { type: 'step_status', stageId: 'p:1', stepKey: chipKey(chip1), status: 'done' }),
      row(COL, 'step', { type: 'step_status', stageId: 'p:0', stepKey: chipKey(chip0), status: 'done' }),
      row(VIEWER, 'step', { type: 'step_status', stageId: 'p:1', stepKey: chipKey(chip1), status: 'skipped' }),
      row(LEAD, 'step', { type: 'step_status', stageId: 'p:2', stepKey: chipKey(c.steps['2']![0]!.text), status: 'done' }),
    ];
    const r = applyEntries(c, sp, rows, 0, ctx(), events);
    expect(r.changed).toBe(true);
    expect(r.c.journey?.marks?.[`p:1|${chipKey(chip1)}`]?.s).toBe('done');
    expect(Object.keys(r.c.journey?.marks ?? {})).toEqual([`p:1|${chipKey(chip1)}`]);
    expect(r.appliedSeq).toBe(4);
    // The input case was not touched.
    expect(c.journey?.marks).toBeUndefined();
  });

  it('the latest tick of a step wins and an un-tick clears the mark', () => {
    const { c, sp, chip1 } = fresh();
    const events = [joined(COL, 'contributor', ['p:1'])];
    const key = chipKey(chip1);
    const rows = [
      row(COL, 'step', { type: 'step_status', stageId: 'p:1', stepKey: key, status: 'done', at: 100 }),
      row(COL, 'step', { type: 'step_status', stageId: 'p:1', stepKey: key, status: 'planned', at: 200 }),
    ];
    const r = applyEntries(c, sp, rows, 0, ctx(), events);
    expect(r.c.journey?.marks?.[`p:1|${key}`]).toBeUndefined();
    const rows2 = [rows[0]!, row(COL, 'step', { type: 'step_status', stageId: 'p:1', stepKey: key, status: 'skipped', at: 300 })];
    expect(applyEntries(c, sp, rows2, 0, ctx(), events).c.journey?.marks?.[`p:1|${key}`]).toEqual({ s: 'skipped' });
  });

  it("a colleague's un-tick is remembered in journey.cleared (at the entry's own time), a new tick forgets it, and absorbing the same entries twice changes nothing", () => {
    const { c, sp, chip1 } = fresh();
    const events = [joined(COL, 'contributor', ['p:1'])];
    const key = chipKey(chip1);
    const mark = `p:1|${key}`;
    const tick = row(COL, 'step', { type: 'step_status', stageId: 'p:1', stepKey: key, status: 'done', at: 100 });
    const untick = row(COL, 'step', { type: 'step_status', stageId: 'p:1', stepKey: key, status: 'planned', at: 200 });
    const first = applyEntries(c, sp, [tick], 0, ctx(), events);
    expect(first.c.journey?.marks?.[mark]?.s).toBe('done');
    expect(first.c.journey?.cleared).toBeUndefined();
    const second = applyEntries(first.c, sp, [tick, untick], tick.seq, ctx(), events);
    expect(second.changed).toBe(true);
    expect(second.c.journey?.marks?.[mark]).toBeUndefined();
    expect(second.c.journey?.cleared).toEqual({ [mark]: 200 });
    // Absorbing it again (another pass above the same floor) changes nothing.
    const again = applyEntries(second.c, sp, [tick, untick], tick.seq, ctx(), events);
    expect(again.changed).toBe(false);
    expect(again.c.journey).toEqual(second.c.journey);
    // A tick after that forgets the memory.
    const retick = row(COL, 'step', { type: 'step_status', stageId: 'p:1', stepKey: key, status: 'done', at: 300 });
    const third = applyEntries(second.c, sp, [tick, untick, retick], untick.seq, ctx(), events);
    expect(third.c.journey?.marks?.[mark]?.s).toBe('done');
    expect(third.c.journey?.cleared).toBeUndefined();
  });

  it('an un-tick of a step this device never saw ticked is remembered too (another device may hold that tick)', () => {
    const { c, sp, chip1 } = fresh();
    const events = [joined(COL, 'contributor', ['p:1'])];
    const key = chipKey(chip1);
    const r = applyEntries(c, sp, [row(COL, 'step', { type: 'step_status', stageId: 'p:1', stepKey: key, status: 'planned', at: 250 })], 0, ctx(), events);
    expect(r.c.journey?.cleared).toEqual({ [`p:1|${key}`]: 250 });
  });

  it('a tick from a colleague who was removed before it was written does not count (the roster decides, in time order)', () => {
    const { c, sp, chip1 } = fresh();
    const events: JournalEntry[] = [joined(COL, 'contributor', ['p:1']), { id: 'mr-col', at: 500, by: LEAD, type: 'member_removed', userId: 'col' }];
    const rows = [
      row(COL, 'step', { type: 'step_status', stageId: 'p:1', stepKey: chipKey(chip1), status: 'done', at: 400 }),
      row(COL, 'step', { type: 'step_status', stageId: 'p:1', stepKey: chipKey(c.steps['1']![1]!.text), status: 'done', at: 600 }),
    ];
    const r = applyEntries(c, sp, rows, 0, ctx(), events);
    expect(Object.keys(r.c.journey?.marks ?? {})).toEqual([`p:1|${chipKey(chip1)}`]);
  });

  it('only rows above the floor change the case: what was absorbed before (by this or another device) is not replayed', () => {
    const { c, sp, chip1 } = fresh();
    const events = [joined(COL, 'contributor', ['p:1'])];
    const rows = [row(COL, 'step', { type: 'step_status', stageId: 'p:1', stepKey: chipKey(chip1), status: 'done' })];
    const none = applyEntries(c, sp, rows, 1, ctx(), events);
    expect(none.changed).toBe(false);
    expect(none.c).toBe(c);
    expect(none.appliedSeq).toBe(1);
  });

  it('absorbing twice gives the same case (the second pass starts at the floor the first one reached)', () => {
    const { c, sp, chip1 } = fresh();
    const events = [joined(COL, 'contributor', ['p:1'])];
    const rows = [
      row(COL, 'step', { type: 'step_status', stageId: 'p:1', stepKey: chipKey(chip1), status: 'done' }),
      row(COL, 'photo', { type: 'photo_added', stageId: 'p:1', blobId: 'BBBBBBBBBBBBBBBB', stepKey: chipKey(chip1), r: 'a', w: 100, h: 80 }),
    ];
    const once = applyEntries(c, sp, rows, 0, ctx(), events);
    const replay = applyEntries(once.c, sp, rows, 0, ctx({ have: new Set([importedPhotoId('BBBBBBBBBBBBBBBB')]) }), events);
    expect(replay.c.journey).toEqual(once.c.journey);
    const next = applyEntries(once.c, sp, rows, once.appliedSeq, ctx(), events);
    expect(next.changed).toBe(false);
  });

  it('an accepted suggestion is applied once, and a declined or open one never', () => {
    const { c, sp } = fresh();
    const events = [joined(COL, 'contributor', ['p:1'])];
    const proposal = (id: string, add: string) =>
      row(COL, 'proposal', { type: 'proposal', proposalId: id, target: { kind: 'stage_steps', stageId: 'p:1' }, change: { add: [add] }, reason: 'because' });
    const rows = [
      proposal('prop00000001', 'Added by accept'),
      proposal('prop00000002', 'Declined one'),
      proposal('prop00000003', 'Still open'),
      row(LEAD, 'decision', { type: 'proposal_decision', proposalId: 'prop00000001', decision: 'accepted' }),
      row(LEAD, 'decision', { type: 'proposal_decision', proposalId: 'prop00000002', decision: 'declined' }),
    ];
    const r = applyEntries(c, sp, rows, 0, ctx(), events);
    const texts = r.c.steps['1']!.map((t) => t.text);
    expect(texts).toContain('Added by accept');
    expect(texts).not.toContain('Declined one');
    expect(texts).not.toContain('Still open');
    // A second pass over the same rows (no floor, the case already has it) adds nothing twice.
    const again = applyEntries(r.c, sp, rows, 0, ctx(), events);
    expect(again.c.steps['1']!.filter((t) => t.text === 'Added by accept')).toHaveLength(1);
    // A decision that is not by the lead does not count.
    const forged = [proposal('prop00000009', 'Forged'), row(COL, 'decision', { type: 'proposal_decision', proposalId: 'prop00000009', decision: 'accepted' })];
    expect(applyEntries(c, sp, forged, 0, ctx(), events).c.steps['1']!.map((t) => t.text)).not.toContain('Forged');
  });

  it('a colleague picture becomes an import with a deterministic 12-character id, linked under its step; a stage-level one is imported without a link', () => {
    const { c, sp, chip1 } = fresh();
    const events = [joined(COL, 'contributor', ['p:1'])];
    const rows = [
      row(COL, 'photo', { type: 'photo_added', stageId: 'p:1', blobId: 'ABCDEFGHIJKLMNOP', stepKey: chipKey(chip1), r: 'b', w: 400, h: 300 }),
      row(COL, 'photo', { type: 'photo_added', stageId: 'p:1', blobId: 'QRSTUVWXYZabcdef', r: 'd', w: 400, h: 300 }),
    ];
    const r = applyEntries(c, sp, rows, 0, ctx(), events);
    expect(importedPhotoId('ABCDEFGHIJKLMNOP')).toBe('tpABCDEFGHIJ');
    expect(importedPhotoId('ABCDEFGHIJKLMNOP')).toHaveLength(12);
    expect(r.imports.map((i) => [i.localId, i.blobId, i.role, i.stepKey ?? null])).toEqual([
      ['tpABCDEFGHIJ', 'ABCDEFGHIJKLMNOP', 'b', chipKey(chip1)],
      ['tpQRSTUVWXYZ', 'QRSTUVWXYZabcdef', 'd', null],
    ]);
    expect(r.c.journey?.photos).toEqual({ [`p:1|${chipKey(chip1)}`]: [{ id: 'tpABCDEFGHIJ', r: 'b' }] });
  });

  it('a photo the dentist deleted for good (a tombstone) is not brought back, and one already in the case is not imported twice', () => {
    const { c, sp, chip1 } = fresh();
    const events = [joined(COL, 'contributor', ['p:1'])];
    const rows = [row(COL, 'photo', { type: 'photo_added', stageId: 'p:1', blobId: 'ABCDEFGHIJKLMNOP', stepKey: chipKey(chip1), r: 'a', w: 400, h: 300 })];
    const dead = applyEntries(c, sp, rows, 0, ctx({ tombstones: new Set(['tpABCDEFGHIJ']) }), events);
    expect(dead.imports).toEqual([]);
    expect(dead.c.journey?.photos).toBeUndefined();
    const have = applyEntries(c, sp, rows, 0, ctx({ have: new Set(['tpABCDEFGHIJ']) }), events);
    expect(have.imports).toEqual([]);
    expect(have.c.journey?.photos?.[`p:1|${chipKey(chip1)}`]).toEqual([{ id: 'tpABCDEFGHIJ', r: 'a' }]);
  });

  it('a picture on a stage the colleague does not own, or from a viewer, is not imported', () => {
    const { c, sp, chip0 } = fresh();
    const events = [joined(COL, 'contributor', ['p:1']), joined(VIEWER, 'viewer')];
    const rows = [
      row(COL, 'photo', { type: 'photo_added', stageId: 'p:0', blobId: 'ABCDEFGHIJKLMNOP', stepKey: chipKey(chip0), r: 'a', w: 400, h: 300 }),
      row(VIEWER, 'photo', { type: 'photo_added', stageId: 'p:1', blobId: 'QRSTUVWXYZabcdef', r: 'a', w: 400, h: 300 }),
      row(OTHER, 'photo', { type: 'photo_added', stageId: 'p:1', blobId: 'ZZZZZZZZZZZZZZZZ', r: 'a', w: 400, h: 300 }),
    ];
    expect(applyEntries(c, sp, rows, 0, ctx(), events).imports).toEqual([]);
  });

  it('stops before an entry it could not finish (`until`): what is before it is absorbed, it and what follows wait', () => {
    const { c, sp, chip1 } = fresh();
    const events = [joined(COL, 'contributor', ['p:1'])];
    const key = chipKey(chip1);
    const rows = [
      row(COL, 'step', { type: 'step_status', stageId: 'p:1', stepKey: key, status: 'done' }),
      row(COL, 'photo', { type: 'photo_added', stageId: 'p:1', blobId: 'ABCDEFGHIJKLMNOP', stepKey: key, r: 'a', w: 400, h: 300 }),
      row(COL, 'step', { type: 'step_status', stageId: 'p:1', stepKey: key, status: 'planned' }),
    ];
    const r = applyEntries(c, sp, rows, 0, ctx({ until: rows[1]!.seq }), events);
    expect(r.appliedSeq).toBe(rows[0]!.seq);
    expect(r.c.journey?.marks?.[`p:1|${key}`]?.s).toBe('done');
    expect(r.imports).toEqual([]);
  });

  it('drops a tick for a step that is not in the case any more', () => {
    const { c, sp } = fresh();
    const events = [joined(COL, 'contributor', ['p:1'])];
    const rows = [row(COL, 'step', { type: 'step_status', stageId: 'p:1', stepKey: 'a step nobody has', status: 'done' })];
    const r = applyEntries(c, sp, rows, 0, ctx(), events);
    expect(r.c.journey?.marks).toBeUndefined();
  });
});
