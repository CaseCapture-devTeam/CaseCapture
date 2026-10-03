import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { interpret, parseWidgetData, toTable } from '../schema';
import { chipProblems, chipTexts, expectBothLanguages } from './chipsKit.testkit';
import { PULP_SCHEMA, pulpReview, tool } from './pedoPulp.tool';

const keys = (g: Record<string, unknown>) => pulpReview(g).map((n) => `${n.key}:${n.tone}`);
const pagesOf = (data: unknown, lang: 'en' | 'ar' = 'en') => {
  const c = blankCase(getSpecialty('pedo'));
  c.output = { ...c.output, lang };
  return tool.def.pages!(data, { c });
};

describe('prompts: where an entry does not fit the AAPD guideline (the dentist decides)', () => {
  it('indirect pulp treatment and pulpotomy are for a normal pulp or reversible pulpitis', () => {
    expect(keys({ treatment: 'indirect', pulpStatus: 'normal' })).toEqual([]);
    expect(keys({ treatment: 'pulpotomy', pulpStatus: 'reversible', pulpotomyAgent: 'calciumSilicate' })).toEqual([]);
    expect(keys({ treatment: 'indirect', pulpStatus: 'irreversible' })).toEqual(['needsPulpectomy:info']);
    expect(keys({ treatment: 'pulpotomy', pulpStatus: 'necrotic', pulpotomyAgent: 'formocresol' })).toEqual(['needsPulpectomy:info']);
  });

  it('pulpectomy is for irreversible pulpitis or necrosis, and needs a root filling material', () => {
    expect(keys({ treatment: 'pulpectomy', pulpStatus: 'necrotic', obturation: 'zoe' })).toEqual([]);
    expect(keys({ treatment: 'pulpectomy', pulpStatus: 'irreversible' })).toEqual(['obturation:info']);
    expect(keys({ treatment: 'pulpectomy', pulpStatus: 'normal', obturation: 'iodoform' })).toEqual(['vitalPulpectomy:info']);
    expect(keys({ treatment: 'pulpectomy', obturation: 'iodoform' })).toEqual([]); // no pulp status: nothing to compare
  });

  it('direct pulp capping of a carious exposure in a primary tooth is not recommended; a small mechanical exposure is fine', () => {
    expect(keys({ tooth: ['74'], treatment: 'direct', exposure: 'carious' })).toEqual(['carious:info']);
    expect(keys({ tooth: ['74'], treatment: 'direct', exposure: 'mechanical' })).toEqual([]);
    expect(keys({ tooth: ['74'], treatment: 'direct', exposure: 'traumatic' })).toEqual([]);
    expect(keys({ tooth: ['16'], treatment: 'direct', exposure: 'carious' })).toEqual([]);
  });

  it('a pulpotomy without a medicament is asked about; prompts never reach the slide', () => {
    expect(keys({ treatment: 'pulpotomy' })).toEqual(['agent:info']);
    const rows = JSON.stringify(toTable(PULP_SCHEMA, { teeth: [{ id: 'a', tooth: ['74'], treatment: 'direct', exposure: 'carious' }] }, 'en').rows);
    expect(rows).not.toContain('does not recommend');
  });

  it('isolation: no isolation is flagged, rubber dam is the expected answer', () => {
    const iso = (v: string) => interpret(PULP_SCHEMA, { teeth: [{ id: 'a', isolation: v }] }).groups.teeth[0].fields.isolation.status;
    expect([iso('rubberDam'), iso('other'), iso('none')]).toEqual(['normal', 'none', 'flag']);
  });
});

describe('the record, its slides and its chips', () => {
  const data = {
    teeth: [
      { id: 'a', tooth: ['74'], pulpStatus: 'reversible', exposure: 'mechanical', treatment: 'pulpotomy', isolation: 'rubberDam', pulpotomyAgent: 'calciumSilicate', restoration: 'ssc', recall: '6m' },
      { id: 'b', tooth: ['85'], pulpStatus: 'necrotic', treatment: 'pulpectomy', obturation: 'iodoformCaOH', restoration: 'zirconia' },
      { id: 'c', tooth: ['75'], treatment: 'spaceMaintainer', spaceMaintainer: 'bandLoop' },
      { id: 'd', tooth: ['64'], pulpStatus: 'normal', treatment: 'indirect', capMaterial: 'rmgi', restoration: 'glassIonomer' },
    ],
  };

  it('the teeth are one compact table, a row per tooth with its material, crown and space maintainer', () => {
    const pages = pagesOf(data);
    expect(pages).toHaveLength(1);
    const rows = pages[0].table.rows.map((r) => r.map((c) => (typeof c === 'string' ? c : c.text)));
    expect(rows.map((r) => r[0])).toEqual(['Tooth 74: Pulpotomy', 'Tooth 85: Pulpectomy', 'Tooth 75: Space maintainer only', 'Tooth 64: Indirect pulp cap']);
    const text = rows.map((r) => r.join(' | '));
    expect(text[0]).toContain('Calcium silicate cement (MTA type)');
    expect(text[0]).toContain('Stainless steel crown');
    expect(text[1]).toContain('Iodoform and calcium hydroxide paste');
    expect(text[1]).toContain('Zirconia crown');
    expect(text[2]).toContain('Band and loop');
    expect(pagesOf(data, 'ar')[0].table.rows[0][0]).toBe('السن 74: بتر اللب');
    expectBothLanguages(PULP_SCHEMA, data);
  });

  it('keeps all the pulp, crown and space maintainer choices through a load and save', () => {
    const parsed = parseWidgetData(PULP_SCHEMA, data);
    expect(parsed.teeth).toEqual(data.teeth);
    expect(parsed._flagged).toBeUndefined();
  });

  it('chips use the paediatric specialty’s own pulp therapy, restorative and space management wording', () => {
    expect(new Set(chipTexts(PULP_SCHEMA, data, 'pedo'))).toEqual(
      new Set(['plan: Pulpotomy', 'plan: Stainless steel crown', 'plan: Pulpectomy', 'problem: Pulpally involved tooth', 'plan: Band & loop', 'plan: Indirect pulp cap', 'plan: GIC', 'problem: Deep carious lesion']),
    );
    // a zirconia crown has no preset in the specialty, so it offers no chip
    expect(chipTexts(PULP_SCHEMA, { teeth: [{ id: 'z', restoration: 'zirconia' }] }, 'pedo')).toEqual([]);
    expect(chipProblems(PULP_SCHEMA, data, 'pedo')).toEqual([]);
  });

  it('an empty tooth is not a slide, and the norms block names the guideline revision question', () => {
    expect(pagesOf({ teeth: [{ id: 'x' }] })).toEqual([]);
    expect(tool.norms!.rows.every((r) => r.source)).toBe(true);
    expect(tool.norms!.confirm!.some((c) => /revision/i.test(c.item))).toBe(true);
  });
});
