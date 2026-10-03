import { describe, expect, it } from 'vitest';
import { fuzzyLabel, weightedDistance } from './fuzzy';
import { matchLabel } from './labels';
import type { CephKey } from './model';

const key = (t: string) => matchLabel(t)?.key ?? null;
const exact = (t: string) => matchLabel(t)?.exact ?? null;

describe('matchLabel: names the programs print', () => {
  it.each([
    // Dolphin
    ['SNA', 'sna'], ['Mand. Plane to SN', 'snmp'], ['MP to FH', 'fma'], ['LAFH (ANS-Me / N-Me)', 'lafh'], ['U1 to SN', 'u1sn'],
    ['Lower Incisor to Mand. Plane', 'impa'], ['Interincisal Angle (U1-L1)', 'interincisal'], ['Nasolabial Angle', 'nla'],
    ['Upper Lip to E-Plane', 'eUpper'], ['Lower Lip to Esthetic Line', 'eLower'], ['Wits Appraisal', 'wits'],
    // WebCeph
    ['FMA (MP-FH)', 'fma'], ['Mandibular plane angle (SN-MP)', 'snmp'], ['Lower facial height ratio', 'lafh'],
    ['Upper incisor inclination (SN)', 'u1sn'], ['IMPA (L1-MP)', 'impa'], ['Upper 1 / Lower 1 angle', 'interincisal'],
    ['Columella-Subnasale-Upper Lip', 'nla'], ['Upper lip to E-line', 'eUpper'], ['Lower lip to E-line', 'eLower'],
    // OnyxCeph / AudaxCeph (German)
    ['ML-NSL', 'snmp'], ['OK1-NSL', 'u1sn'], ['UK1-ML', 'impa'], ['Interincisalwinkel', 'interincisal'], ['Nasolabialwinkel', 'nla'],
    ['Ls-E-Linie', 'eUpper'], ['Li-E-Linie', 'eLower'], ['ANS-Me/N-Me', 'lafh'],
    // Romexis / Vatech / Carestream
    ['FH-MP', 'fma'], ['MP-SN', 'snmp'], ['LAFH', 'lafh'], ['U1-SN', 'u1sn'], ['L1-MP', 'impa'], ['Incisor angle', 'interincisal'],
    ['Naso-labial', 'nla'], ['UL-E', 'eUpper'], ['LL-E', 'eLower'],
    // NemoCeph (Spanish)
    ['Ángulo nasolabial', 'nla'], ['Ángulo interincisal', 'interincisal'], ['Labio superior - Línea E', 'eUpper'], ['Labio inferior - Línea E', 'eLower'],
  ] as [string, CephKey][])('%s -> %s (exact)', (label, k) => {
    expect(key(label)).toBe(k);
    expect(exact(label)).toBe(true);
  });

  it('measurements the app does not track give nothing', () => {
    for (const t of ['Overjet', 'Overbite', 'NL-NSL', 'Z-angle', 'Pogonion to NB', 'Maxilla to Cranial Base', 'Skelett - Wert in Grad', 'Patient: Test']) expect(key(t), t).toBeNull();
  });

  it('two measurements in one cell are not one row label', () => {
    expect(matchLabel('SNA / SNB')).toBeNull();
  });

  it('the angle and the distance of one name stay apart', () => {
    expect(key('U1-NA (mm)')).toBe('u1naMm');
    expect(key('U1-NA (deg)')).toBe('u1na');
  });
});

describe('close resemblance of garbled names', () => {
  it.each([
    ['SN8', 'snb'], ['5NA', 'sna'], ['lMPA', 'impa'], ['U1l-SN', 'u1sn'], ['Ul to SN', 'u1sn'],
  ] as [string, CephKey][])('%s -> %s', (label, k) => {
    expect(matchLabel(label)?.key).toBe(k);
  });

  it('a fuzzy match is reported as not exact', () => {
    for (const t of ['SN8', '5NA', 'lMPA']) expect(matchLabel(t)?.exact, t).toBe(false);
  });

  it('a tie between two measurements is rejected', () => {
    // one character that could make SNB or SND: both are equally far
    expect(fuzzyLabel('sn?')).toBeNull();
    expect(fuzzyLabel('snx')).toBeNull();
  });

  it('a look-alike of a measurement the app does not track is not matched to a tracked one', () => {
    expect(matchLabel('NL-NSL')).toBeNull();
    expect(matchLabel('NL-ML')).toBeNull();
  });

  it('look-alike characters are cheap, other substitutions cost a whole unit', () => {
    expect(weightedDistance('sn8', 'snb')).toBeCloseTo(0.3, 5);
    expect(weightedDistance('5na', 'sna')).toBeCloseTo(0.3, 5);
    expect(weightedDistance('snx', 'snb')).toBeCloseTo(1, 5);
    expect(weightedDistance('abc', 'abc')).toBe(0);
  });
});
