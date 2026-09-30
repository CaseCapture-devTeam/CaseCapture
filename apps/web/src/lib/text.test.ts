import { describe, expect, it } from 'vitest';
import { doctorToSeed, pickDoctorName, splitChipText } from './text';

describe('pickDoctorName', () => {
  it('prefers the name saved in Settings', () => {
    expect(pickDoctorName('Dr. Mona', 'Mona Ali')).toBe('Dr. Mona');
  });
  it('falls back to the account name when Settings has none', () => {
    expect(pickDoctorName('', 'Mona Ali')).toBe('Mona Ali');
    expect(pickDoctorName('   ', ' Mona Ali ')).toBe('Mona Ali');
  });
  it('is empty when there is neither', () => {
    expect(pickDoctorName(undefined, undefined)).toBe('');
  });
});

describe('doctorToSeed', () => {
  it('seeds Settings from the account the first time it is empty', () => {
    expect(doctorToSeed('', false, 'Mona Ali')).toBe('Mona Ali');
  });
  it('never overwrites a name and never seeds twice', () => {
    expect(doctorToSeed('Dr. Mona', false, 'Mona Ali')).toBeNull();
    expect(doctorToSeed('', true, 'Mona Ali')).toBeNull();
  });
  it('does nothing without an account name', () => {
    expect(doctorToSeed('', false, '  ')).toBeNull();
  });
});

describe('splitChipText', () => {
  it('splits on English and Arabic commas and drops empty pieces', () => {
    expect(splitChipText('a, b،c,, ')).toEqual(['a', 'b', 'c']);
    expect(splitChipText('  ')).toEqual([]);
  });
});
