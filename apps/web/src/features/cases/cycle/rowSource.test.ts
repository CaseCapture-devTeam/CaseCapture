import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getSpecialty, useEditor } from '@/app/stores';
import i18n from '@/i18n';
import { closeUserDb, openUserDb } from '@/storage/db';
import { useLearning } from '@/features/learning/engine';
import { BUILTIN_TREE } from '@/features/specialties/widgets/teeth/builtinTree';
import { CEPH_SETS } from '@/features/specialties/widgets/tools/ceph.tool';
import { setPointKind } from '../pointKinds';
import { itemsOf, parseProblemPlans } from '../problemPlans';
import { coverageOf, type CoverageRow } from './coverage';
import { current, openCase, writeTool } from './cycle.testkit';
import { chooseOtherNow, targetOf } from './otherPlanActions';
import { sourceLine } from './sourceLine';

vi.setConfig({ testTimeout: 30000 });
beforeAll(async () => {
  await openUserDb('row-source-test');
  await useLearning.getState().load();
});
afterAll(() => closeUserDb());

const cover = (lang: 'en' | 'ar' = 'en') => coverageOf(current(), getSpecialty('ortho'), BUILTIN_TREE, lang);
const rowOf = (text: string, lang: 'en' | 'ar' = 'en'): CoverageRow => cover(lang).rows.find((r) => r.text === text)!;
const line = (r: CoverageRow, lng: 'en' | 'ar' = 'en') => sourceLine(i18n.getFixedT(lng), r);

function records() {
  openCase('ortho');
  writeTool('ceph', { formatVersion: 1, gonial: 115, saddle: 123, articular: 143, _sets: CEPH_SETS.map((s) => s.id) });
  writeTool('orthoAnalysis', { formatVersion: 1, overjet: 7, boltonAnterior: 84, spee: 3.5, habits: ['mouth'], molarL: 'II-half' });
}

describe('every row of Other problems says where it comes from', () => {
  it('a point a tool wrote names the tool, the measure and the value, in the case language', async () => {
    await i18n.changeLanguage('en');
    records();
    expect(line(rowOf('Deep curve of Spee'))).toBe('Dental problem · from Orthodontic analysis: Curve of Spee depth (lower) 3.5 mm');
    expect(rowOf('Mouth breather').source?.from).toMatchObject({ tool: 'Orthodontic analysis', measure: 'Oral habits' });
    expect(rowOf('Deep curve of Spee', 'ar').source?.from?.tool).toBe('تحليل التقويم');
  });

  it('a reading from your records names its tool and measure', async () => {
    await i18n.changeLanguage('en');
    records();
    const r = rowOf('Small gonial angle (closed, horizontal form)');
    expect(line(r)).toBe('From Cephalometric analysis: Gonial angle (Ar–Go–Me) 115°');
  });

  it('a key finding the dentist typed says so; one with no column and no tool is not mistaken for a column problem', async () => {
    await i18n.changeLanguage('en');
    records();
    useEditor.getState().update((d) => {
      d.findings = [...d.findings, { text: 'Asymmetric smile', flag: true }];
      d.pointKinds = setPointKind(d.pointKinds, 'c:asymmetric smile', 'p');
    });
    const r = rowOf('Asymmetric smile');
    expect(r).toMatchObject({ isKey: true });
    expect(r.source).toBeUndefined();
    expect(line(r)).toBe('Key finding you typed');
  });

  it('a column chip the dentist typed says "<column> problem"', async () => {
    await i18n.changeLanguage('en');
    records();
    useEditor.getState().update((d) => {
      d.problem['2'] = [...(d.problem['2'] ?? []), { text: 'Gummy smile', hl: false }];
    });
    expect(line(rowOf('Gummy smile'))).toBe('Dental problem');
  });

  it('is worded in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    records();
    const text = line(rowOf('Deep curve of Spee', 'ar'), 'ar');
    expect(text).toContain('من تحليل التقويم');
    await i18n.changeLanguage('en');
  });
});

describe('the same problem told twice is ONE row', () => {
  it('a key finding, a column problem and the reading both come from are one row that is a key finding, with the reading named', () => {
    records();
    const rows = cover().rows;
    expect(rows.filter((r) => ['Increased OJ', 'Increased overjet'].includes(r.text))).toHaveLength(1);
    expect(rows.filter((r) => ['Class II', 'Class II molar relationship'].includes(r.text))).toHaveLength(1);
    const r = rowOf('Increased overjet');
    expect(r).toMatchObject({ isKey: true, column: 'Dental', source: { from: { tool: 'Orthodontic analysis', measure: 'Overjet', value: '7 mm' } } });
    expect(r.alsoKeys).toEqual(expect.arrayContaining(['i:orthoAnalysis|findings||increased oj', 'r:orthoAnalysis|overjet']));
    expect(line(r)).toBe('Key finding · Dental problem · from Orthodontic analysis: Overjet 7 mm');
  });

  it('treatments chosen under an old key still show, and the next change moves them under the surviving key (and the old note travels empty)', () => {
    records();
    const survivor = rowOf('Increased overjet');
    // chosen long ago, when the key finding and the reading were rows of their own
    chooseOtherNow([{ key: 'i:orthoAnalysis|findings||increased oj', text: 'Increased OJ', slot: '' }], { row: 'Appliance', value: 'MBT' });
    chooseOtherNow([{ key: 'r:orthoAnalysis|overjet', text: 'Overjet', slot: '', about: { label: 'Overjet' } }], { row: 'Anchorage', value: 'Maximum' });
    const joined = rowOf('Increased overjet');
    expect(joined.otherPlans?.map((p) => p.value)).toEqual(['MBT', 'Maximum']);
    expect(survivor.key).toBe(joined.key);
    // one more choice: everything now sits under the surviving key
    expect(chooseOtherNow([targetOf(joined)], { row: 'Special procedure', value: 'Miniscrew' })).toBe(true);
    const pp = current().problemPlans;
    expect(itemsOf(pp, joined.key).map((i) => i.value)).toEqual(['MBT', 'Maximum', 'Miniscrew']);
    expect(itemsOf(pp, 'r:orthoAnalysis|overjet')).toEqual([]);
    expect(itemsOf(pp, 'i:orthoAnalysis|findings||increased oj')).toEqual([]);
    expect(Object.keys(parseProblemPlans(pp) ?? {})).toContain('r:orthoAnalysis|overjet');
    expect(rowOf('Increased overjet').otherPlans?.map((p) => p.value)).toEqual(['MBT', 'Maximum', 'Miniscrew']);
  });
});
