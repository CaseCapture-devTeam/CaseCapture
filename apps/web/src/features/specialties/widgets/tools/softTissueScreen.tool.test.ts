import { describe, expect, it } from 'vitest';
import { interpret, parseWidgetData, suggestions, toTable } from '../schema';
import { proposeReferral, SOFT_TISSUE, SOFT_TISSUE_SCHEMA } from './softTissueScreen.tool';

const refer = (found: string[] | undefined, weeks?: number) => proposeReferral({ found, weeks })?.value;
const reading = (d: Record<string, unknown>) => interpret(SOFT_TISSUE_SCHEMA, d);

describe('oral cancer screening: the suggested referral (NICE NG12, ADA)', () => {
  it('suggests nothing until something was found or ticked', () => {
    expect(refer(undefined)).toBeUndefined();
    expect(refer([])).toBeUndefined();
  });

  it('nothing abnormal found, on its own → no referral', () => {
    expect(refer(['none'])).toBe('none');
    expect(proposeReferral({ found: ['none'] })?.reason.en).toBe('nothing abnormal found');
    // a contradiction is never read as normal
    expect(refer(['none', 'red'])).toBe('refer');
  });

  it('red, mixed red and white, a lump, a hard area, a hard neck node, numbness: refer now (whatever the duration)', () => {
    for (const k of ['red', 'mixed', 'lump', 'hard', 'node', 'numb']) {
      expect(refer([k]), k).toBe('refer');
      expect(refer([k], 1), k).toBe('refer');
    }
    expect(proposeReferral({ found: ['lump', 'red'] })?.reason.en).toBe('a red patch, a lump or swelling (NICE NG12 and the ADA guideline: refer for assessment)');
  });

  it('an ulcer or a white patch: re-examine up to 3 weeks, refer after more than 3 weeks; the line is strictly “more than”', () => {
    expect(SOFT_TISSUE.ulcerWeeks).toBe(3);
    for (const k of ['ulcer', 'white']) {
      expect(refer([k]), k).toBe('review'); // no duration yet
      expect(refer([k], 2), k).toBe('review');
      expect(refer([k], 3), k).toBe('review'); // exactly 3 weeks
      expect(refer([k], 4), k).toBe('refer');
    }
    expect(proposeReferral({ found: ['ulcer'], weeks: 5 })?.reason.en).toContain('an ulcer for more than 3 weeks');
    expect(proposeReferral({ found: ['ulcer'], weeks: 5 })?.reason.ar).toContain('تقرح لأكثر من 3 أسابيع');
  });

  it('a pigmented patch alone: re-examine', () => {
    expect(refer(['pigment'])).toBe('review');
    expect(refer(['pigment'], 10)).toBe('review');
  });

  it('works through the schema: a suggestion is not stored, the dentist’s choice is', () => {
    const r = reading({ findings: ['red'], weeks: 2 }).fields.referral;
    expect(r.filled).toBe(false);
    expect(r.proposal?.suggested?.value).toBe('refer');
    expect(r.proposal?.suggested?.reason.en).toContain('a red patch');
    const chosen = reading({ findings: ['red'], referral: { value: 'review', decision: 'overridden', suggested: 'refer' } }).fields.referral;
    expect(chosen.display.en).toContain('Re-examine');
    expect(chosen.proposal?.differs).toBe(true);
    expect(reading({}).fields.referral.proposal?.suggested).toBeUndefined();
  });
});

describe('oral cancer screening: the record', () => {
  it('flags every abnormal finding, and “nothing abnormal found” is normal', () => {
    const f = (v: string[]) => reading({ findings: v }).fields.findings;
    expect(f(['none']).status).toBe('normal');
    for (const k of ['white', 'red', 'mixed', 'ulcer', 'lump', 'hard', 'pigment', 'node', 'numb']) expect(f([k]).status, k).toBe('flag');
    expect(f(['white', 'ulcer']).display.en).toBe('White patch that does not wipe off, Ulcer');
  });

  it('a lesion present for more than 3 weeks is flagged', () => {
    expect(reading({ weeks: 3 }).fields.weeks.status).toBe('none');
    expect(reading({ weeks: 4 }).fields.weeks.status).toBe('flag');
    expect(reading({ weeks: 4 }).fields.weeks.interpretation?.en).toContain('More than 3 weeks');
    expect(parseWidgetData(SOFT_TISSUE_SCHEMA, { weeks: 9999 })).toMatchObject({ _flagged: { weeks: 9999 } });
  });

  it('a quiet prompt lists the sites not ticked, in the form only', () => {
    const r = reading({ sites: ['lips', 'buccal', 'gingiva', 'tongueTop', 'tongueSides', 'floor', 'hardPalate', 'softPalate', 'retromolar'] });
    expect(r.notes.map((n) => n.text?.en)).toEqual(['Not ticked: Neck: lymph nodes felt']);
    expect(reading({}).notes).toEqual([]);
    expect(reading({ sites: ['lips', 'buccal', 'gingiva', 'tongueTop', 'tongueSides', 'floor', 'hardPalate', 'softPalate', 'retromolar', 'neck'] }).notes).toEqual([]);
    // never on a slide
    const table = toTable(SOFT_TISSUE_SCHEMA, { sites: ['lips'], findings: ['none'] }, 'en');
    expect(JSON.stringify(table.rows)).not.toContain('Not ticked');
  });

  it('the “refer now” answer gives a flagged key finding; nothing else gives a chip', () => {
    const chips = (d: Record<string, unknown>) => suggestions(SOFT_TISSUE_SCHEMA, d, 'general').map((s) => `${s.target}|${s.text}|${s.flag}`);
    expect(chips({ findings: ['red'], referral: { value: 'refer', decision: 'accepted', suggested: 'refer' } })).toEqual(['findings|Oral lesion referred for assessment|true']);
    expect(chips({ findings: ['red'] })).toEqual([]);
    expect(chips({ findings: ['none'], referral: { value: 'none', decision: 'accepted', suggested: 'none' } })).toEqual([]);
  });

  it('prints the stored referral, the sites and the habits in English and Arabic', () => {
    const d = { sites: ['lips', 'neck'], findings: ['ulcer'], where: 'Left lateral tongue, 8 mm', weeks: 5, habits: ['smoking', 'waterpipe'], referral: { value: 'refer', decision: 'accepted', suggested: 'refer' } };
    const en = toTable(SOFT_TISSUE_SCHEMA, d, 'en');
    const cells = en.rows.map((r) => r.map((c) => (typeof c === 'string' ? c : c.text)));
    expect(cells.find((r) => r[0] === 'Where (site and size)')![1]).toBe('Left lateral tongue, 8 mm');
    expect(cells.find((r) => r[0] === 'How long it has been there')![1]).toBe('5 weeks');
    expect(cells.find((r) => r[0] === 'Risk habits and history')![1]).toBe('Smoking, Shisha / waterpipe');
    expect(cells.find((r) => r[0].startsWith('Referral'))![1]).toContain('Refer now for assessment');
    const ar = toTable(SOFT_TISSUE_SCHEMA, d, 'ar');
    expect(JSON.stringify(ar.rows)).toContain('أحِل الآن للتقييم');
    expect(ar.head[0]).toBe('القياس');
  });
});
