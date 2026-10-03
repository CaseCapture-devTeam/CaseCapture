import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { closeUserDb, db, openUserDb, type LearnedItem } from '@/storage/db';
import { rank, useLearning } from './engine';

/** Dentists whose device learned the old wording keep their usage and their "dismissed" mark after the chip was renamed; nothing is rewritten. */

const OLD = 'STOP-BANG ≥ 3';
const NEW = 'OSA risk factors ≥ 3';
const F = 'sleep|problem.1';
const row = (value: string, over: Partial<LearnedItem> = {}): LearnedItem => ({
  id: `${F}::${value.toLowerCase()}`,
  field: F,
  value,
  count: 3,
  lastUsed: Date.now(),
  custom: false,
  pinned: false,
  hidden: false,
  ...over,
});
const offered = () => rank({ items: useLearning.getState().items, pairs: new Map() }, F, ['Epworth > 10', NEW]).map((s) => s.value);

beforeEach(async () => {
  await openUserDb('alias-test');
  await db.learned.clear();
  useLearning.setState({ items: new Map(), pairs: new Map() });
});

afterAll(() => closeUserDb());

describe('learning engine: a renamed chip', () => {
  it('using the new chip updates the row filed under the old wording instead of adding a second one', () => {
    const old = row(OLD);
    useLearning.setState({ items: new Map([[old.id, old]]) });
    useLearning.getState().use(F, NEW, ['Epworth > 10', NEW]);
    const items = [...useLearning.getState().items.values()];
    expect(items).toHaveLength(1);
    expect(items[0]!.id).toBe(old.id);
    expect(items[0]!.count).toBe(4);
  });

  it('dismissing the new chip is remembered for the old row too, and the chip stays hidden', () => {
    const old = row(OLD, { count: 0 });
    useLearning.setState({ items: new Map([[old.id, old]]) });
    useLearning.getState().setFlag(F, NEW, 'hidden', true);
    expect(offered()).toEqual(['Epworth > 10']);
    // un-dismissing brings it back
    useLearning.getState().setFlag(F, NEW, 'hidden', false);
    expect(offered()).toContain(NEW);
  });

  it('a dismissal made under the old wording still hides the new chip, and picking it again clears every row', () => {
    const hiddenOld = row(OLD, { hidden: true, count: 0 });
    const plainNew = row(NEW, { count: 1 });
    useLearning.setState({ items: new Map([[hiddenOld.id, hiddenOld], [plainNew.id, plainNew]]) });
    expect(offered()).toEqual(['Epworth > 10']);
    useLearning.getState().use(F, NEW, ['Epworth > 10', NEW]);
    expect(offered()).toContain(NEW);
    expect([...useLearning.getState().items.values()].every((i) => !i.hidden)).toBe(true);
  });

  it('stored rows are never moved or deleted by reading them under the new wording', async () => {
    const old = row(OLD);
    await db.learned.put(old);
    useLearning.setState({ items: new Map([[old.id, old]]) });
    useLearning.getState().use(F, NEW, ['Epworth > 10', NEW]);
    await new Promise((r) => setTimeout(r, 20));
    const stored = await db.learned.toArray();
    expect(stored.map((i) => i.id)).toEqual([old.id]);
  });
});
