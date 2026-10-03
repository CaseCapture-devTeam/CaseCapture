import { describe, expect, it } from 'vitest';
import { CHIP_ALIASES, chipKey, chipSpellings, currentChipList, currentChipText, sameChip } from './chipAlias';
import { eqi } from './text';

const OLD = 'STOP-BANG ≥ 3';
const NEW = 'OSA risk factors ≥ 3';

describe('chip aliases', () => {
  it('the old wording and the new one are the same chip, whatever the case or spacing', () => {
    expect(sameChip(OLD, NEW)).toBe(true);
    expect(sameChip(' stop-bang ≥ 3 ', 'osa RISK factors ≥ 3')).toBe(true);
    expect(sameChip('STOP-BANG >= 3', NEW)).toBe(true);
    expect(eqi(OLD, NEW)).toBe(true);
    expect(sameChip(OLD, 'Epworth > 10')).toBe(false);
    expect(chipKey(OLD)).toBe(chipKey(NEW));
  });

  it('every alias points at wording that is not itself an alias (no chains)', () => {
    for (const now of Object.values(CHIP_ALIASES)) expect(CHIP_ALIASES[now.trim().toLowerCase()]).toBeUndefined();
  });

  it('shows the current wording, and only for a renamed chip', () => {
    expect(currentChipText(OLD)).toBe(NEW);
    expect(currentChipText(NEW)).toBe(NEW);
    expect(currentChipText('Bruxism')).toBe('Bruxism');
  });

  it('lists every spelling of a renamed chip so stored records under the old one can be found', () => {
    expect(chipSpellings(NEW).map((x) => x.toLowerCase())).toEqual(expect.arrayContaining([NEW, OLD, 'STOP-BANG >= 3'].map((x) => x.toLowerCase())));
    expect(chipSpellings('Bruxism')).toEqual(['Bruxism']);
  });

  it('keeps a chip once, in its first place and its current wording', () => {
    expect(currentChipList(['Snoring', OLD, 'Epworth > 10', NEW])).toEqual(['Snoring', NEW, 'Epworth > 10']);
    expect(currentChipList(['a', 'b'])).toEqual(['a', 'b']);
  });
});
