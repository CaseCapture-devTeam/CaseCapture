import { afterEach, describe, expect, it } from 'vitest';
import { FOLD_KEY, foldOfHash, isFoldOpen, requestPlanSection, usePlanFold } from './planFold';

afterEach(() => {
  localStorage.removeItem(FOLD_KEY);
  usePlanFold.setState({ saved: {}, forced: {} });
});
const open = (name: 'steps' | 'summary' | 'why') => isFoldOpen(usePlanFold.getState(), name);

describe('the folds of the short Plan page', () => {
  it('start closed, remember how they were left on this device, and close again on a second tap', () => {
    expect(open('steps')).toBe(false);
    usePlanFold.getState().toggle('steps');
    expect(open('steps')).toBe(true);
    expect(JSON.parse(localStorage.getItem(FOLD_KEY)!)).toEqual({ steps: true });
    usePlanFold.getState().toggle('steps');
    expect(open('steps')).toBe(false);
    expect(JSON.parse(localStorage.getItem(FOLD_KEY)!)).toEqual({});
  });

  it('a section opens by itself when something leads into it, without changing what is remembered, and he can close it', () => {
    requestPlanSection('why');
    expect(open('why')).toBe(true);
    expect(localStorage.getItem(FOLD_KEY)).toBeNull();
    usePlanFold.getState().toggle('why');
    expect(open('why')).toBe(false);
  });

  it('reads a link\'s section and ignores anything else', () => {
    expect(foldOfHash('#steps')).toBe('steps');
    expect(foldOfHash('#why')).toBe('why');
    expect(foldOfHash('#nope')).toBeNull();
    expect(foldOfHash('')).toBeNull();
  });

  it('survives storage that is blocked or holds rubbish', () => {
    localStorage.setItem(FOLD_KEY, '{not json');
    usePlanFold.setState({ saved: {}, forced: {} });
    expect(open('summary')).toBe(false);
    usePlanFold.getState().toggle('summary');
    expect(open('summary')).toBe(true);
  });
});
