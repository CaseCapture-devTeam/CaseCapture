import { describe, expect, it } from 'vitest';
import type { PointKinds, PointPhotos, ProblemPlans } from '@/domain/types';
import { carryRowLinks, heirsOf, type RowLinks } from './rowLinks';
import type { RowRef } from './toothRows';

const K = (id: string) => `i:teeth|${id}`;
const rows = (...r: Array<[string, string[]]>): RowRef[] => r.map(([id, teeth]) => ({ id, option: id.split('@')[0]!, teeth }));
const photos = (points: PointPhotos['points']): PointPhotos => ({ v: 1, points });
const carry = (links: RowLinks, now: RowRef[], before?: RowRef[]) => carryRowLinks(links, now, { at: 1000, ...(before ? { before } : {}) });

const PULP = 'pulpitis.irreversible';
/** An option that was one row on 16 and 46 and is now one row for each tooth. */
const TWO = rows([`${PULP}@16`, ['16']], [`${PULP}@46`, ['46']]);

describe('the links of a row that is gone follow its teeth', () => {
  it('nothing moves when every stored key is still a row (or none is about the tooth chart)', () => {
    expect(carry({ pointPhotos: photos({ [K(`${PULP}@16`)]: [{ id: 'a' }], 'c:words': [{ id: 'b' }], 'i:ceph|x': [{ id: 'c' }] }) }, TWO)).toBeNull();
    expect(carry({}, TWO)).toBeNull();
    expect(carry({ pointPhotos: photos({ [K(PULP)]: [{ id: 'a' }] }) }, [])).toBeNull();
  });

  it('an option that was ONE row and is now one row for each tooth: a photo of a tooth goes to that tooth, a photo of none is asked about on the first row', () => {
    const moved = carry({ pointPhotos: photos({ [K(PULP)]: [{ id: 'a', t: '46' }, { id: 'b', t: '16' }, { id: 'c' }] }) }, TWO)!;
    expect(moved.pointPhotos!.points).toEqual({
      [K(`${PULP}@16`)]: [{ id: 'b', t: '16' }, { id: 'c', q: true }],
      [K(`${PULP}@46`)]: [{ id: 'a', t: '46' }],
    });
  });

  it('the app never guesses: a photo that names no tooth waits with a question, whatever the rows are', () => {
    const three = rows([`${PULP}@16`, ['16']], [`${PULP}@11`, ['11']], [`${PULP}@46`, ['46']]); // (the order of the chart: 16 comes before 11)
    const moved = carry({ pointPhotos: photos({ [K(PULP)]: [{ id: 'a' }, { id: 'b' }] }) }, three)!;
    expect(moved.pointPhotos!.points[K(`${PULP}@16`)]).toEqual([{ id: 'a', q: true }, { id: 'b', q: true }]);
    expect(moved.pointPhotos!.points[K(`${PULP}@11`)]).toBeUndefined();
  });

  it('a photo whose tooth has no row stays where it was (nothing is destroyed)', () => {
    const moved = carry({ pointPhotos: photos({ [K(PULP)]: [{ id: 'a', t: '36' }, { id: 'b', t: '46' }] }) }, TWO)!;
    expect(moved.pointPhotos!.points[K(PULP)]).toEqual([{ id: 'a', t: '36' }]);
    expect(moved.pointPhotos!.points[K(`${PULP}@46`)]).toEqual([{ id: 'b', t: '46' }]);
  });

  it('a row that kept one tooth and lost the other: the photos of the tooth that is left follow it, and no question is asked of a single row', () => {
    const now = rows([`${PULP}`, ['16']]);
    const moved = carry({ pointPhotos: photos({ [K(`${PULP}@16,46`)]: [{ id: 'a', t: '16' }, { id: 'b' }, { id: 'c', t: '46' }] }) }, now)!;
    expect(moved.pointPhotos!.points[K(PULP)]).toEqual([{ id: 'a', t: '16' }, { id: 'b' }]);
    expect(moved.pointPhotos!.points[K(`${PULP}@16,46`)]).toEqual([{ id: 'c', t: '46' }]);
  });

  it('two rows joined into one: both rows\' photos go to it, once each', () => {
    const now = rows([`${PULP}@16,26,46`, ['16', '26', '46']]);
    const moved = carry({ pointPhotos: photos({ [K(`${PULP}@16`)]: [{ id: 'a', t: '16' }, { id: 'x' }], [K(`${PULP}@46`)]: [{ id: 'b', t: '46' }, { id: 'x' }] }) }, now)!;
    expect(moved.pointPhotos!.points).toEqual({ [K(`${PULP}@16,26,46`)]: [{ id: 'a', t: '16' }, { id: 'x' }, { id: 'b', t: '46' }] });
  });

  it('a row that gained a tooth keeps its photos: the key the caller knew a moment ago names its teeth exactly', () => {
    // 16+46 were ONE row (the id was the option itself); now 26 is chosen alone: two rows, and the old photos belong to 16+46 and not to 26
    const now = rows([`${PULP}@16,46`, ['16', '46']], [`${PULP}@26`, ['26']]);
    const before = rows([PULP, ['16', '46']]);
    const moved = carry({ pointPhotos: photos({ [K(PULP)]: [{ id: 'a' }, { id: 'b', t: '46' }] }) }, now, before)!;
    expect(moved.pointPhotos!.points).toEqual({ [K(`${PULP}@16,46`)]: [{ id: 'a' }, { id: 'b', t: '46' }] });
    // without that knowledge the old key names every tooth of the option, and the photo of no tooth must be asked about
    const unknown = carry({ pointPhotos: photos({ [K(PULP)]: [{ id: 'a' }] }) }, now)!;
    expect(unknown.pointPhotos!.points[K(`${PULP}@16,46`)]).toEqual([{ id: 'a', q: true }]);
  });

  it('a photo already asked about keeps its question when it moves again', () => {
    const moved = carry({ pointPhotos: photos({ [K(`${PULP}@16,46`)]: [{ id: 'a', q: true }] }) }, rows([`${PULP}@16,36,46`, ['16', '46', '36']]))!;
    expect(moved.pointPhotos!.points[K(`${PULP}@16,36,46`)]).toEqual([{ id: 'a', q: true }]);
  });

  it('a row that is not full is the only one that takes photos: a full row leaves the photo where it was', () => {
    const full = Array.from({ length: 40 }, (_, i) => ({ id: `p${i}` }));
    // nothing could move: nothing to save
    expect(carry({ pointPhotos: photos({ [K(`${PULP}@16`)]: full, [K(PULP)]: [{ id: 'z', t: '16' }] }) }, TWO)).toBeNull();
  });

  it('the finding-or-problem choice goes to every row that has none of its own', () => {
    const kinds: PointKinds = { v: 1, k: { [K(PULP)]: 'f', [K(`${PULP}@46`)]: 'p' } };
    const moved = carry({ pointKinds: kinds }, TWO)!;
    expect(moved.pointKinds!.k).toEqual({ [K(`${PULP}@16`)]: 'f', [K(`${PULP}@46`)]: 'p' });
  });

  it('a whole-mouth treatment chosen for the old row goes to each row, and the old key keeps an emptied note that carries the move to another device', () => {
    const plans: ProblemPlans = { [K(PULP)]: { items: [{ row: 'Plan', value: 'Hawley retainer' }, { row: 'Plan', value: 'Crown', item: 'crown', teeth: ['16', '46'] }], at: 500, label: 'Pulpitis' } };
    const moved = carry({ problemPlans: plans }, TWO)!;
    const p = moved.problemPlans!;
    expect(p[K(`${PULP}@16`)]).toEqual({ items: [{ row: 'Plan', value: 'Hawley retainer' }, { row: 'Plan', value: 'Crown', item: 'crown', teeth: ['16'] }], at: 500, label: 'Pulpitis' });
    expect(p[K(`${PULP}@46`)]!.items.map((i) => i.teeth ?? null)).toEqual([null, ['46']]);
    expect(p[K(PULP)]).toEqual({ items: [], at: 1000 });
  });

  it('is idempotent: carrying what is carried changes nothing', () => {
    const links: RowLinks = {
      pointPhotos: photos({ [K(PULP)]: [{ id: 'a', t: '16' }, { id: 'b' }] }),
      pointKinds: { v: 1, k: { [K(PULP)]: 'f' } },
      problemPlans: { [K(PULP)]: { items: [{ row: 'Plan', value: 'Splint' }], at: 5 } },
    };
    const once = carry(links, TWO)!;
    expect(carry({ ...links, ...once }, TWO)).toBeNull();
  });

  it('is deterministic whatever order the keys are stored in', () => {
    const a = carry({ pointPhotos: photos({ [K(`${PULP}@16`)]: [{ id: 'a' }], [K(`${PULP}@46`)]: [{ id: 'b' }] }) }, rows([`${PULP}@16,46`, ['16', '46']]))!;
    const b = carry({ pointPhotos: photos({ [K(`${PULP}@46`)]: [{ id: 'b' }], [K(`${PULP}@16`)]: [{ id: 'a' }] }) }, rows([`${PULP}@16,46`, ['16', '46']]))!;
    expect(a.pointPhotos).toEqual(b.pointPhotos);
  });

  it('a key of another option, or of a row with no tooth left in common, is left alone', () => {
    expect(carry({ pointPhotos: photos({ [K('caries.deep@16')]: [{ id: 'a' }], [K(`${PULP}@36`)]: [{ id: 'b' }] }) }, TWO)).toBeNull();
  });
});

describe('who inherits a row', () => {
  it('the rows of the same option that hold any of its teeth', () => {
    const now = rows([`${PULP}@16`, ['16']], [`${PULP}@26,36`, ['26', '36']], ['caries@16', ['16']]);
    expect(heirsOf(`${PULP}@16,26`, now).map((r) => r.id)).toEqual([`${PULP}@16`, `${PULP}@26,36`]);
    expect(heirsOf(PULP, now).map((r) => r.id)).toEqual([`${PULP}@16`, `${PULP}@26,36`]);
    expect(heirsOf(`${PULP}@46`, now)).toEqual([]);
    expect(heirsOf(PULP, now, new Map([[PULP, ['36']]])).map((r) => r.id)).toEqual([`${PULP}@26,36`]);
  });
});
