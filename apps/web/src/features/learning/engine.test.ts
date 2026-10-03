import { describe, expect, it } from 'vitest';
import type { LearnedItem } from '@/storage/db';
import { rank } from './engine';

const item = (field: string, value: string, over: Partial<LearnedItem> = {}): LearnedItem => ({
  id: `${field}::${value.toLowerCase()}`,
  field,
  value,
  count: 1,
  lastUsed: Date.now(),
  custom: true,
  pinned: false,
  hidden: false,
  ...over,
});
const state = (...items: LearnedItem[]) => ({ items: new Map(items.map((i) => [i.id, i])), pairs: new Map<string, number>() });
const values = (list: { value: string }[]) => list.map((s) => s.value);

describe('rank', () => {
  it('keeps the curated order when nothing was learned and no pool is set', () => {
    expect(values(rank(state(), 'ortho|steps.0', ['A', 'B', 'C']))).toEqual(['A', 'B', 'C']);
  });

  it('ignores other fields without a pool', () => {
    expect(values(rank(state(item('ortho|steps.1', 'Elastics')), 'ortho|steps.0', ['A']))).toEqual(['A']);
  });

  describe('with a pool', () => {
    const opts = { pool: 'ortho|' };

    it('adds values learned in sibling fields after the ones learned in this exact field', () => {
      const s = state(item('ortho|steps.1', 'Elastics', { count: 9 }), item('ortho|steps.0', 'Bonding', { count: 1 }));
      expect(values(rank(s, 'ortho|steps.0', ['A'], opts))).toEqual(['Bonding', 'Elastics', 'A']);
    });

    it('merges the same value learned in several fields into one suggestion (case-insensitive)', () => {
      const s = state(item('ortho|steps.1', 'Elastics'), item('ortho|plan.appliance', 'elastics'), item('ortho|steps.2', 'Wire'));
      const out = rank(s, 'ortho|steps.0', [], opts);
      expect(values(out).filter((v) => v.toLowerCase() === 'elastics')).toHaveLength(1);
      expect(out).toHaveLength(2);
      expect(out[0].value.toLowerCase()).toBe('elastics'); // used twice, so it leads
    });

    it('does not repeat a value that is also learned in this field', () => {
      const s = state(item('ortho|steps.0', 'Elastics', { count: 3 }), item('ortho|steps.1', 'elastics', { count: 5 }));
      const out = rank(s, 'ortho|steps.0', [], opts);
      expect(out).toHaveLength(1);
      expect(out[0].value).toBe('Elastics');
    });

    it('keeps the preset spelling when a pooled value matches a preset', () => {
      const s = state(item('ortho|steps.1', 'bonding'));
      const out = rank(s, 'ortho|steps.0', ['Bonding'], opts);
      expect(values(out)).toEqual(['Bonding']);
      expect(out[0].learned).toBe(true);
    });

    it('never pools other specialties, rationales, chief complaints or case types', () => {
      const s = state(
        item('perio|steps.1', 'Other specialty'),
        item('ortho|why.diag.x', 'Because'),
        item('ortho|cc', 'Pain'),
        item('ortho|casetype', 'Class II'),
      );
      expect(rank(s, 'ortho|steps.0', [], opts)).toEqual([]);
    });

    it('skips hidden pooled values and respects excludes', () => {
      const s = state(item('ortho|steps.1', 'Hidden one', { hidden: true }), item('ortho|steps.1', 'Shown'), item('ortho|steps.1', 'Taken'));
      expect(values(rank(s, 'ortho|steps.0', [], { ...opts, exclude: ['taken'] }))).toEqual(['Shown']);
    });

    it('lists the presets of the pooled fields after this field’s own presets', () => {
      const out = rank(state(), 'ortho|steps.0', ['Own'], { ...opts, poolPresets: ['Own', 'Other'] });
      expect(values(out)).toEqual(['Own', 'Other']);
    });
  });

  describe('a renamed chip (STOP-BANG ≥ 3 is now OSA risk factors ≥ 3)', () => {
    const OLD = 'STOP-BANG ≥ 3';
    const NEW = 'OSA risk factors ≥ 3';
    const F = 'sleep|problem.1';

    it('is offered once, under the preset’s wording, when the dentist learned the old one', () => {
      const out = rank(state(item(F, OLD, { count: 4, custom: false })), F, ['Epworth > 10', NEW]);
      expect(values(out).filter((v) => v === OLD || v === NEW)).toEqual([NEW]);
      expect(out[0]!.value).toBe(NEW);
      expect(out[0]!.learned).toBe(true); // the old usage counts for the new chip
    });

    it('stays dismissed when it was dismissed under the old wording', () => {
      const out = rank(state(item(F, OLD, { hidden: true, count: 0 })), F, ['Epworth > 10', NEW]);
      expect(values(out)).toEqual(['Epworth > 10']);
    });

    it('does not offer it again when the case already holds the old wording', () => {
      expect(values(rank(state(), F, ['Epworth > 10', NEW], { exclude: [OLD] }))).toEqual(['Epworth > 10']);
    });

    it('shows a value learned elsewhere in the current wording, once', () => {
      const s = state(item('sleep|problem.0', OLD, { count: 2 }), item('sleep|problem.2', NEW, { count: 1 }));
      const out = rank(s, F, [], { pool: 'sleep|' });
      expect(values(out)).toEqual([NEW]);
    });

    it('keeps co-occurrence learned under the old wording', () => {
      const pairs = new Map([[`sleep|problem.0=loud snoring||${F}=stop-bang ≥ 3`, 5]]);
      const withPairs = rank({ items: new Map(), pairs }, F, ['Epworth > 10', NEW], { context: ['sleep|problem.0=loud snoring'] });
      expect(withPairs[0]!.value).toBe(NEW);
    });
  });

  it('reads values learned under an older key too (alsoFields)', () => {
    const s = state(item('ortho|plan.old label', 'Braces', { count: 4 }));
    expect(values(rank(s, 'ortho|plan.row-0', ['Aligners'], { alsoFields: ['ortho|plan.old label'] }))).toEqual(['Braces', 'Aligners']);
  });
});
