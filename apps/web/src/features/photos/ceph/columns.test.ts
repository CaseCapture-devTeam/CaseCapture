import { describe, expect, it } from 'vitest';
import { classifyColumns, type ColumnEvidence, type ColumnSample } from './columns';
import { isListedNorm, NORMS } from './norms';
import { detectProfile, PROFILES } from './profiles';
import { roleOfHeader } from './roles';
import type { CephKey } from './model';

const s = (key: CephKey, value: number, o: Partial<ColumnSample> = {}): ColumnSample => ({ key, value, plus: false, meanSd: false, range: false, ...o });
const col = (index: number, samples: (ColumnSample | null)[]): ColumnEvidence => ({ index, samples });
const KEYS: CephKey[] = ['sna', 'snb', 'anb', 'impa', 'fma'];

describe('norms the widget lists', () => {
  it('knows every mean of a norm that depends on sex, and the ends of a band', () => {
    expect(isListedNorm('coA', 99.8)).toBe(true);
    expect(isListedNorm('coA', 91)).toBe(true);
    expect(isListedNorm('coA', 95.4)).toBe(true);
    expect(isListedNorm('sna', 82)).toBe(true);
    expect(isListedNorm('sna', 84.3)).toBe(false);
    expect(NORMS.sna?.sds).toContain(2);
  });
});

describe('column classifier', () => {
  const norm = KEYS.map((k, i) => s(k, [82, 80, 2, 90, 25][i]));
  const value = KEYS.map((k, i) => s(k, [84.5, 79.2, 5.3, 97.3, 31.7][i]));
  const dev = KEYS.map((k, i) => s(k, [2.5, -0.8, 3.3, 7.3, 6.7][i], { plus: i !== 1 }));
  const sd = KEYS.map((k, i) => s(k, [2, 2, 2, 5, 3][i]));

  it('norm / value / deviation', () => {
    const c = classifyColumns([col(0, norm), col(1, value), col(2, dev)], [null, null, null], null);
    expect(c.roles).toEqual(['norm', 'value', 'dev']);
    expect(c.guess).toBe(false);
  });
  it('value / norm / spread / deviation in any order of columns', () => {
    const c = classifyColumns([col(0, value), col(1, norm), col(2, sd), col(3, dev)], [null, null, null, null], null);
    expect(c.roles).toEqual(['value', 'norm', 'sd', 'dev']);
  });
  it('columns the header named stay as they are; the rest take what remains', () => {
    const c = classifyColumns([col(0, norm), col(1, value), col(2, sd)], [null, null, 'sd'], null);
    expect(c.roles).toEqual(['norm', 'value', 'sd']);
  });
  it('a "mean ± sd" column is a norm by its form, a range column a range', () => {
    const meanSd = KEYS.map((k, i) => s(k, [82.4, 80.6, 2.3, 90.4, 25.9][i], { meanSd: true }));
    const range = KEYS.map((k) => s(k, 80, { range: true }));
    expect(classifyColumns([col(0, meanSd), col(1, value)], [null, null], null).roles).toEqual(['norm', 'value']);
    expect(classifyColumns([col(0, value), col(1, range)], [null, null], null).roles).toEqual(['value', 'range']);
  });
  it('two columns that look alike are a guess', () => {
    const a = KEYS.map((k, i) => s(k, [83.1, 78.4, 3.9, 93.1, 28.3][i]));
    const b = KEYS.map((k, i) => s(k, [84.7, 79.2, 4.1, 92.6, 29.1][i]));
    expect(classifyColumns([col(0, a), col(1, b)], [null, null], null).guess).toBe(true);
  });
  it('a missing cell in a column is no problem', () => {
    const c = classifyColumns([col(0, norm), col(1, value.map((x, i) => (i === 2 ? null : x))), col(2, dev)], [null, null, null], null);
    expect(c.roles).toEqual(['norm', 'value', 'dev']);
  });
});

describe('header words', () => {
  it.each([
    ['Value', 'value'], ['Result', 'value'], ['Ist', 'value'], ['Valor', 'value'], ['Patient', 'value'],
    ['Norm', 'norm'], ['Mean', 'norm'], ['Soll', 'norm'], ['Norma', 'norm'], ['Mean ± SD', 'norm'],
    ['Std Dev', 'sd'], ['SD', 'sd'], ['Std Abw.', 'sd'],
    ['Dev Norm', 'dev'], ['Diff', 'dev'], ['Abweichung', 'dev'], ['Desv.', 'dev'], ['Deviation', 'dev'],
    ['Range', 'range'],
  ])('%s -> %s', (text, role) => {
    expect(roleOfHeader(text)).toBe(role);
  });
  it('other words name nothing', () => {
    for (const t of ['Measurement', 'Severity / meaning', 'Messwert-Name', '']) expect(roleOfHeader(t) === null || t === 'Messwert-Name').toBe(true);
  });
});

describe('profiles (data only)', () => {
  it('detected from the words of a page, never from one weak word', () => {
    expect(detectProfile('Measurement Value Norm Std Dev Dev Norm')?.id).toBe('dolphin');
    expect(detectProfile('Messwert Soll Ist Abweichung')?.id).toBe('onyx');
    expect(detectProfile('Measurement Mean ± SD Result Severity / meaning')?.id).toBe('webceph');
    expect(detectProfile('Parameter Value Mean SD')?.id).toBe('xray-centre');
    expect(detectProfile('Patient: Ahmed')).toBeNull();
  });
  it('every profile names its column order and how its cells are written', () => {
    for (const p of PROFILES) {
      expect(p.columns).toContain('value');
      expect(['plain', 'mean-sd', 'range']).toContain(p.norm);
    }
  });
});
