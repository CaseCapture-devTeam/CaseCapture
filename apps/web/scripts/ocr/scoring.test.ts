import { describe, expect, it } from 'vitest';
import { scoreCeph, scorePatient, sameField, type CephTruth, type XrayTruth } from './scoring';

const truth: CephTruth = {
  kind: 'ceph',
  id: 't',
  layout: 'dolphin',
  variant: 'clean',
  rows: [
    { key: 'sna', label: 'SNA', value: 82.5 },
    { key: 'snb', label: 'SNB', value: 79 },
    { key: 'anb', label: 'ANB', value: 3.5 },
    { key: 'wits', label: 'Wits', value: null },
    { key: 'fma', label: 'FMA', value: -1.5 },
    { key: null, label: 'Overjet', value: 2.5 },
  ],
  values: { sna: 82.5, snb: 79, anb: 3.5, fma: -1.5 },
};

describe('scoreCeph', () => {
  it('counts correct, wrong, missing and spurious per measurement', () => {
    const s = scoreCeph(truth, [
      { key: 'sna', value: 82.5 },
      { key: 'snb', value: 78 },
      { key: 'wits', value: 1.2 },
    ]);
    expect(s.correct).toEqual(['sna']);
    expect(s.wrong).toEqual([{ key: 'snb', got: 78, want: 79 }]);
    expect(s.missing).toEqual(['anb', 'fma']);
    expect(s.spurious).toEqual([{ key: 'wits', got: 1.2 }]);
    expect(s.tally).toEqual({ correct: 1, wrong: 1, missing: 2, spurious: 1 });
  });
  it('accepts a one-decimal rounding difference but not a misread digit', () => {
    expect(scoreCeph(truth, [{ key: 'sna', value: 82.55 }]).correct).toEqual(['sna']);
    expect(scoreCeph(truth, [{ key: 'sna', value: 82.0 }]).wrong).toHaveLength(1);
  });
  it('ignores rows with no key (decoys)', () => {
    expect(scoreCeph(truth, [{ key: 'overjet', value: 2.5 }]).tally.spurious).toBe(0);
  });
});

const xray: XrayTruth = { kind: 'xray', id: 'x', arrangement: 'a', fields: { name: 'John A Smith', dob: '12-03-1985', age: '39 Y', fileNo: '55012' } };

describe('scorePatient', () => {
  it('scores each printed field and flags values for fields that are not printed', () => {
    const s = scorePatient(xray, { name: 'john  a smith', dob: '12-03-1986', gender: 'Male' });
    expect(s.fields).toEqual({ name: 'correct', dob: 'wrong', age: 'missing', fileNo: 'missing' });
    expect(s.spurious).toEqual(['gender']);
    expect(s.tally).toEqual({ correct: 1, wrong: 1, missing: 2, spurious: 1 });
  });
  it('treats no reading as everything missing', () => {
    expect(scorePatient(xray, null).tally).toEqual({ correct: 0, wrong: 0, missing: 4, spurious: 0 });
  });
  it('compares an age by its number only', () => {
    expect(sameField('age', '39 Y', '39')).toBe(true);
    expect(sameField('age', '39 Y', '38 Y')).toBe(false);
    expect(sameField('fileNo', 'A-77421', 'a-77421')).toBe(true);
  });
});
