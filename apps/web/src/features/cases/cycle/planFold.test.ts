import { describe, expect, it } from 'vitest';
import { FOLDS, foldOfHash } from './planFold';

describe('the parts of the Plan page a link can lead into', () => {
  it('names them in the order the dentist goes through them', () => {
    expect(FOLDS).toEqual(['choose', 'steps', 'summary', 'why']);
  });

  it('reads #choose, #steps, #summary and #why from the end of an address, and nothing else', () => {
    expect(foldOfHash('#choose')).toBe('choose');
    expect(foldOfHash('#steps')).toBe('steps');
    expect(foldOfHash('#summary')).toBe('summary');
    expect(foldOfHash('#why')).toBe('why');
    expect(foldOfHash('#stepsx')).toBeNull();
    expect(foldOfHash('')).toBeNull();
  });
});
