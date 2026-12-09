import { beforeEach, describe, expect, it } from 'vitest';
import { GLANCE_MAX, forgetGlance, glanceKey, readGlance, toGlance, writeGlance, type GlanceSource } from './glance';

const c = (id: string, over: Partial<GlanceSource> = {}): GlanceSource => ({ id, patient: { name: `P ${id}` } as GlanceSource['patient'], specialty: 'endo', status: 'draft', updatedAt: 1, deletedAt: null, ...over });

beforeEach(() => localStorage.clear());

describe('the last known list of cases', () => {
  it("keeps the dentist's own cases, newest first, without the trash, the sample and anything but a few words about each", () => {
    const list = toGlance([c('a', { updatedAt: 1 }), c('b', { updatedAt: 3 }), c('t', { deletedAt: 9 }), c('s', { sample: { v: 1 } }), c('d', { updatedAt: 2 })]);
    expect(list.map((x) => x.id)).toEqual(['b', 'd', 'a']);
    expect(Object.keys(list[0]!).sort()).toEqual(['id', 'name', 'specialty', 'status', 'updatedAt']);
  });

  it('is capped, written only when it changed, read back, and forgotten with its database', () => {
    const many = Array.from({ length: GLANCE_MAX + 15 }, (_, i) => c(`c${i}`, { updatedAt: i }));
    const list = toGlance(many);
    expect(list).toHaveLength(GLANCE_MAX);
    writeGlance('db-1', list);
    expect(readGlance('db-1')).toEqual(list);
    const before = localStorage.getItem(glanceKey('db-1'));
    writeGlance('db-1', list);
    expect(localStorage.getItem(glanceKey('db-1'))).toBe(before);
    expect(readGlance('db-2')).toEqual([]);
    forgetGlance('db-1');
    expect(readGlance('db-1')).toEqual([]);
  });

  it('a damaged or foreign value is simply "no last known list"', () => {
    localStorage.setItem(glanceKey('x'), '{not json');
    expect(readGlance('x')).toEqual([]);
    localStorage.setItem(glanceKey('x'), JSON.stringify({ v: 99, cases: [{ id: 'a' }] }));
    expect(readGlance('x')).toEqual([]);
    localStorage.setItem(glanceKey('x'), JSON.stringify({ v: 1, cases: [{ id: 'a', specialty: 'endo', updatedAt: 3, status: 'weird' }, { nope: 1 }, null] }));
    expect(readGlance('x')).toEqual([{ id: 'a', name: '', specialty: 'endo', status: 'draft', updatedAt: 3 }]);
  });
});
