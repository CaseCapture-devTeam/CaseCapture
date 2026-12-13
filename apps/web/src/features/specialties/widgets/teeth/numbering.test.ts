import { describe, expect, it } from 'vitest';
import {
  ARCH_ORDER,
  PERMANENT_FDI,
  PRIMARY_FDI,
  compareFdi,
  dentitionNeeded,
  fdiToUniversal,
  isValidFdi,
  parseToothText,
  quadrantOf,
  teethOf,
  toothName,
  toothText,
  toothType,
  universalToFdi,
} from './numbering';

// The published conversion tables, spelled out in full.
const PERMANENT_TABLE: Record<string, [string, string]> = {
  // fdi: [universal, palmer]
  '18': ['1', 'UR8'], '17': ['2', 'UR7'], '16': ['3', 'UR6'], '15': ['4', 'UR5'], '14': ['5', 'UR4'], '13': ['6', 'UR3'], '12': ['7', 'UR2'], '11': ['8', 'UR1'],
  '21': ['9', 'UL1'], '22': ['10', 'UL2'], '23': ['11', 'UL3'], '24': ['12', 'UL4'], '25': ['13', 'UL5'], '26': ['14', 'UL6'], '27': ['15', 'UL7'], '28': ['16', 'UL8'],
  '38': ['17', 'LL8'], '37': ['18', 'LL7'], '36': ['19', 'LL6'], '35': ['20', 'LL5'], '34': ['21', 'LL4'], '33': ['22', 'LL3'], '32': ['23', 'LL2'], '31': ['24', 'LL1'],
  '41': ['25', 'LR1'], '42': ['26', 'LR2'], '43': ['27', 'LR3'], '44': ['28', 'LR4'], '45': ['29', 'LR5'], '46': ['30', 'LR6'], '47': ['31', 'LR7'], '48': ['32', 'LR8'],
};
const PRIMARY_TABLE: Record<string, [string, string]> = {
  '55': ['A', 'URE'], '54': ['B', 'URD'], '53': ['C', 'URC'], '52': ['D', 'URB'], '51': ['E', 'URA'],
  '61': ['F', 'ULA'], '62': ['G', 'ULB'], '63': ['H', 'ULC'], '64': ['I', 'ULD'], '65': ['J', 'ULE'],
  '75': ['K', 'LLE'], '74': ['L', 'LLD'], '73': ['M', 'LLC'], '72': ['N', 'LLB'], '71': ['O', 'LLA'],
  '81': ['P', 'LRA'], '82': ['Q', 'LRB'], '83': ['R', 'LRC'], '84': ['S', 'LRD'], '85': ['T', 'LRE'],
};

describe('FDI ↔ Universal ↔ Palmer', () => {
  it('matches the published table for all 32 permanent teeth', () => {
    expect(Object.keys(PERMANENT_TABLE)).toHaveLength(32);
    for (const [fdi, [uni, palmer]] of Object.entries(PERMANENT_TABLE)) {
      expect(toothText(fdi, 'FDI'), fdi).toBe(fdi);
      expect(toothText(fdi, 'Universal'), fdi).toBe(uni);
      expect(toothText(fdi, 'Palmer'), fdi).toBe(palmer);
    }
  });

  it('matches the published table for all 20 primary teeth', () => {
    expect(Object.keys(PRIMARY_TABLE)).toHaveLength(20);
    for (const [fdi, [uni, palmer]] of Object.entries(PRIMARY_TABLE)) {
      expect(toothText(fdi, 'Universal'), fdi).toBe(uni);
      expect(toothText(fdi, 'Palmer'), fdi).toBe(palmer);
    }
  });

  it('reads every number back to the same tooth, in every system', () => {
    for (const fdi of [...PERMANENT_FDI, ...PRIMARY_FDI]) {
      for (const system of ['FDI', 'Universal', 'Palmer'] as const) expect(parseToothText(toothText(fdi, system), system), `${fdi} ${system}`).toBe(fdi);
      expect(universalToFdi(fdiToUniversal(fdi))).toBe(fdi);
    }
    // case and spaces do not matter
    expect(parseToothText(' ur6 ', 'Palmer')).toBe('16');
    expect(parseToothText('a', 'Universal')).toBe('55');
  });

  it('refuses numbers that are not teeth', () => {
    for (const bad of ['', '19', '09', '56', '86', '1', '161', 'XX']) {
      expect(isValidFdi(bad)).toBe(false);
      expect(parseToothText(bad, 'FDI')).toBeNull();
    }
    expect(parseToothText('33', 'Universal')).toBeNull();
    expect(parseToothText('UR9', 'Palmer')).toBeNull();
    expect(parseToothText('URF', 'Palmer')).toBeNull();
    expect(fdiToUniversal('99')).toBe('');
    expect(toothText('99', 'Palmer')).toBe('99');
  });

  it('uses 32 and 20 distinct Universal numbers', () => {
    expect(new Set(PERMANENT_FDI.map(fdiToUniversal)).size).toBe(32);
    expect(new Set(PRIMARY_FDI.map(fdiToUniversal)).size).toBe(20);
  });
});

describe('layout order', () => {
  it('draws the patient’s right on the viewer’s left (quadrant 1 runs 18 → 11, then 21 → 28)', () => {
    expect(ARCH_ORDER.permanent.upper).toEqual(['18', '17', '16', '15', '14', '13', '12', '11', '21', '22', '23', '24', '25', '26', '27', '28']);
    expect(ARCH_ORDER.permanent.lower).toEqual(['48', '47', '46', '45', '44', '43', '42', '41', '31', '32', '33', '34', '35', '36', '37', '38']);
    expect(ARCH_ORDER.primary.upper).toEqual(['55', '54', '53', '52', '51', '61', '62', '63', '64', '65']);
    expect(ARCH_ORDER.primary.lower).toEqual(['85', '84', '83', '82', '81', '71', '72', '73', '74', '75']);
  });

  it('sorts teeth in chart order', () => {
    expect(['26', '11', '48', '16', '55'].sort(compareFdi)).toEqual(['16', '11', '26', '48', '55']);
  });

  it('knows each tooth’s quadrant and type', () => {
    expect(quadrantOf('16')).toBe('UR');
    expect(quadrantOf('61')).toBe('UL');
    expect(quadrantOf('36')).toBe('LL');
    expect(quadrantOf('85')).toBe('LR');
    expect(toothType('11')).toBe('incisor');
    expect(toothType('13')).toBe('canine');
    expect(toothType('15')).toBe('premolar');
    expect(toothType('18')).toBe('molar');
    expect(toothType('54')).toBe('molar'); // primary teeth have no premolars
    expect(toothType('53')).toBe('canine');
  });

  it('shows the teeth of each dentition and the dentition a set of teeth needs', () => {
    expect(teethOf('permanent')).toHaveLength(32);
    expect(teethOf('primary')).toHaveLength(20);
    expect(teethOf('mixed')).toHaveLength(52);
    expect(dentitionNeeded(['16', '26'])).toBe('permanent');
    expect(dentitionNeeded(['55'])).toBe('primary');
    expect(dentitionNeeded(['16', '55'])).toBe('mixed');
    expect(dentitionNeeded([])).toBe('permanent');
  });

  it('names teeth in plain words, in both languages', () => {
    expect(toothName('16', 'en')).toBe('Upper right first molar');
    expect(toothName('73', 'en')).toBe('Lower left primary canine');
    expect(toothName('11', 'ar')).toBe('القاطع المركزي — أعلى اليمين');
    expect(toothName('99', 'en')).toBe('99');
  });
});
