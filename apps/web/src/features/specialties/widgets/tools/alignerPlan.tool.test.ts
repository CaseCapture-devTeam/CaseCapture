import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import type { DeckContext } from '@/features/export/context';
import { WIDGET_DEFS } from '../defs';
import { interpret, parseWidgetData, toTable } from '../schema';
import { widgetPages } from '../slides';
import { ALIGNER_SCHEMA, alignerReview, areNeighbours, contactArch, contactIssue, contactReview, iprTotals, treatmentMonths } from './alignerPlan.tool';

const ctx = (data: Record<string, unknown>, lang: 'en' | 'ar' = 'en'): DeckContext =>
  ({ c: { patient: { name: '', cc: '', fileNo: '', dob: '', gender: '', age: '' }, widgets: { alignerPlan: data }, output: { lang } }, sp: getSpecialty('aligner') }) as unknown as DeckContext;

const contact = (teeth: string[], amount?: number, stage?: number, id = teeth.join('')) => ({ id, teeth, ...(amount !== undefined ? { amount } : {}), ...(stage !== undefined ? { stage } : {}) });

describe('IPR contacts', () => {
  it('two teeth are neighbours side by side in one quadrant, or the two central incisors across the midline', () => {
    for (const [a, b] of [['13', '12'], ['12', '11'], ['21', '22'], ['34', '35'], ['42', '43'], ['11', '21'], ['31', '41'], ['51', '61'], ['71', '81']]) expect(areNeighbours(a, b), `${a}-${b}`).toBe(true);
    for (const [a, b] of [['13', '11'], ['12', '22'], ['16', '26'], ['31', '42'], ['11', '31']]) expect(areNeighbours(a, b), `${a}-${b}`).toBe(false);
  });

  it('a contact is two neighbouring teeth of one arch', () => {
    expect(contactIssue(['13', '12'])).toBeUndefined();
    expect(contactIssue(['11', '21'])).toBeUndefined();
    expect(contactIssue(['13'])).toBe('count');
    expect(contactIssue(['11', '12', '13'])).toBe('count');
    expect(contactIssue([])).toBe('count');
    expect(contactIssue(['13', '12'].map((t) => t))).toBeUndefined();
    expect(contactIssue(['13', '43'])).toBe('arch');
    expect(contactIssue(['13', '11'])).toBe('neighbours');
    expect(contactArch(['13', '12'])).toBe('upper');
    expect(contactArch(['33', '34'])).toBe('lower');
    expect(contactArch(['13', '43'])).toBeUndefined();
    expect(contactArch(['13', '11'])).toBeUndefined();
  });

  it('the total of each arch is the sum of its valid contacts, in millimetres', () => {
    const t = iprTotals([contact(['13', '12'], 0.3), contact(['12', '11'], 0.25), contact(['11', '21'], 0.2), contact(['33', '32'], 0.4), contact(['32', '31'], 0.35), contact(['41', '31'], 0.1)]);
    expect(t).toEqual({ upper: 0.75, lower: 0.85, contacts: 6, unplaced: 0 });
  });

  it('rounds away float noise', () => {
    expect(iprTotals([contact(['13', '12'], 0.1), contact(['12', '11'], 0.2)]).upper).toBe(0.3);
    expect(iprTotals([0.1, 0.2, 0.3, 0.1].map((a, i) => contact(['33', '32'], a, undefined, `c${i}`))).lower).toBe(0.7);
  });

  it('an amount on teeth that are not a contact is not counted, and is told', () => {
    const t = iprTotals([contact(['13', '12'], 0.3), contact(['13', '43'], 0.5), contact(['16', '26'], 0.5), contact(['13'], 0.5)]);
    expect(t).toEqual({ upper: 0.3, lower: 0, contacts: 1, unplaced: 3 });
  });

  it('a contact without an amount, or an empty list, counts for nothing', () => {
    expect(iprTotals([contact(['13', '12'])])).toEqual({ upper: 0, lower: 0, contacts: 0, unplaced: 0 });
    expect(iprTotals([])).toEqual({ upper: 0, lower: 0, contacts: 0, unplaced: 0 });
  });

  it('reviews one contact: wrong teeth are flagged, a missing amount or one tooth is a quiet reminder', () => {
    const tones = (g: Record<string, unknown>) => contactReview(g).map((n) => `${n.key}:${n.tone}`);
    expect(tones({ teeth: ['13', '12'], amount: 0.3 })).toEqual([]);
    expect(tones({ teeth: ['13', '12'] })).toEqual(['amount:info']);
    expect(tones({ teeth: ['13'], amount: 0.3 })).toEqual(['count:info']);
    expect(tones({ teeth: ['13', '43'], amount: 0.3 })).toEqual(['arch:flag']);
    expect(tones({ teeth: ['13', '11'], amount: 0.3 })).toEqual(['neighbours:flag']);
    expect(tones({})).toEqual([]);
  });
});

describe('length of the series', () => {
  it('is the larger number of aligners × days each ÷ 30.4375', () => {
    expect(treatmentMonths(24, 20, 14)).toBeCloseTo(11.0390, 3);
    expect(treatmentMonths(undefined, 20, 7)).toBeCloseTo(4.5996, 3);
    expect(treatmentMonths(10, 10, 10)).toBeCloseTo(3.285, 3);
    expect(treatmentMonths(undefined, undefined, 14)).toBeUndefined();
    expect(treatmentMonths(20, 20, undefined)).toBeUndefined();
    expect(treatmentMonths(0, 0, 14)).toBeUndefined();
  });

  it('is worked out in the record, never typed, and printed with its unit', () => {
    const r = interpret(ALIGNER_SCHEMA, { upperAligners: 30, lowerAligners: 24, daysPerAligner: 7 }).fields.durationMonths;
    expect(r.value).toBe(6.9);
    expect(r.filled).toBe(true);
    expect(r.display.en).toBe('6.9 months');
    // a typed value is neither stored nor used
    expect(parseWidgetData(ALIGNER_SCHEMA, { durationMonths: 3 }).durationMonths).toBeUndefined();
    expect(interpret(ALIGNER_SCHEMA, { durationMonths: 3, upperAligners: 30, daysPerAligner: 7 }).fields.durationMonths.value).toBe(6.9);
    expect(interpret(ALIGNER_SCHEMA, { upperAligners: 30 }).fields.durationMonths.filled).toBe(false);
  });
});

describe('the form data', () => {
  const plan = {
    formatVersion: 1,
    arches: 'both',
    upperAligners: 24,
    lowerAligners: 20,
    daysPerAligner: 14,
    hoursPerDay: 22,
    attachments: ['14', '13', '23', '24', '34'],
    auxiliaries: ['elasticII', 'buttons'],
    auxNote: 'Class II elastics from aligner 6',
    ipr: [contact(['13', '12'], 0.3, 4, 'a1'), contact(['12', '11'], 0.25, 4, 'a2'), contact(['33', '32'], 0.4, 6, 'a3'), contact(['32', '31'], 0.35, 6, 'a4')],
    refinements: [{ id: 'r1', reason: ['tracking', 'bite'], aligners: 8, note: 'after aligner 24' }],
  };

  it('keeps everything it was given (teeth, choices, groups with their ids)', () => {
    const data = parseWidgetData(ALIGNER_SCHEMA, plan);
    expect(data).toMatchObject({ arches: 'both', upperAligners: 24, attachments: ['14', '13', '23', '24', '34'], auxiliaries: ['elasticII', 'buttons'] });
    expect((data.ipr as { id: string }[]).map((g) => g.id)).toEqual(['a1', 'a2', 'a3', 'a4']);
    expect(data._flagged).toBeUndefined();
  });

  it('an IPR amount outside 0.05 to 2 mm is kept but not used', () => {
    const data = parseWidgetData(ALIGNER_SCHEMA, { ipr: [{ id: 'x', teeth: ['13', '12'], amount: 5 }] });
    const g = (data.ipr as Record<string, unknown>[])[0];
    expect(g.amount).toBeUndefined();
    expect((g._flagged as Record<string, unknown>).amount).toBe(5);
  });

  it('puts the IPR total of each arch in the record as a labelled line, so it is printed too', () => {
    const notes = alignerReview(plan);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ key: 'iprTotal', label: { en: 'IPR total', ar: 'مجموع IPR' } });
    expect(notes[0].text?.en).toBe('Upper 0.55 mm · Lower 0.75 mm · 4 contacts');
    expect(notes[0].text?.ar).toBe('العلوي 0.55 مم · السفلي 0.75 مم · 4 نقاط تماس');
    expect(alignerReview({})).toEqual([]);
    expect(alignerReview({ ipr: [contact(['13', '43'], 0.3)] })[0].text?.en).toContain('1 not counted');
    const t = toTable(ALIGNER_SCHEMA, plan, 'en');
    const row = t.rows.find((r) => r[0] === 'IPR total')!;
    expect(row[2]).toMatchObject({ text: 'Upper 0.55 mm · Lower 0.75 mm · 4 contacts' });
  });
});

describe('slides', () => {
  const plan = {
    arches: 'upper',
    upperAligners: 24,
    daysPerAligner: 14,
    attachments: ['13', '23'],
    auxiliaries: ['elasticII'],
    ipr: [contact(['13', '12'], 0.3, 4, 'a1'), contact(['12', '11'], 0.25, 4, 'a2'), contact(['11', '21'], 0.2, 5, 'a3')],
    refinements: [{ id: 'r1', reason: ['tracking', 'bite'], aligners: 8, note: 'after aligner 24' }, { id: 'r2', aligners: 4 }],
  };

  it('has the plan, then the IPR contacts as a short table, then the refinements', () => {
    const pages = widgetPages(ctx(plan), 'alignerPlan');
    expect(pages.map((p) => p.suffix)).toEqual([undefined, 'IPR', 'Refinements']);
    const summary = pages[0].table.rows.map((r) => r[0] as string);
    expect(summary).toEqual(expect.arrayContaining(['Arches treated', 'Number of aligners, upper', 'Days each aligner is worn', 'Length of this series of aligners', 'Teeth with attachments', 'Elastics and auxiliaries', 'IPR total']));
    expect(summary.join('|')).not.toContain('Contact'); // the contacts are on their own slide
    expect(pages[1].table.head).toEqual(['Contact', 'Arch', 'IPR (mm)', 'At aligner']);
    expect(pages[1].table.rows).toEqual([
      [{ text: '13–12', flag: false }, 'Upper', '0.3 mm', '4'],
      [{ text: '12–11', flag: false }, 'Upper', '0.25 mm', '4'],
      [{ text: '11–21', flag: false }, 'Upper', '0.2 mm', '5'],
    ]);
    expect(pages[1].note).toBe('IPR total — upper 0.75 mm · lower 0 mm');
    expect(pages[2].table.head).toEqual(['Refinement', 'Reason', 'Extra aligners', 'Note']);
    expect(pages[2].table.rows).toEqual([['Refinement 1', 'Aligner not tracking, Bite (overbite or overjet)', '8', 'after aligner 24'], ['Refinement 2', '', '4', '']]);
  });

  it('a contact that is not two neighbouring teeth is drawn in red and not counted in the total', () => {
    const pages = widgetPages(ctx({ ipr: [contact(['13', '12'], 0.3), contact(['13', '43'], 0.5)] }), 'alignerPlan');
    const ipr = pages.find((p) => p.suffix === 'IPR')!;
    expect(ipr.table.rows[1][0]).toEqual({ text: '13–43', flag: true });
    expect(ipr.table.rows[1][1]).toBe('');
    expect(ipr.note).toBe('IPR total — upper 0.3 mm · lower 0 mm');
  });

  it('a long list is split over several slides, 12 contacts each, and only the last carries the total', () => {
    const list = Array.from({ length: 26 }, (_, i) => contact(['33', '32'], 0.1, undefined, `l${i}`));
    const pages = widgetPages(ctx({ ipr: list }), 'alignerPlan').filter((p) => p.suffix?.startsWith('IPR'));
    expect(pages.map((p) => p.suffix)).toEqual(['IPR 1/3', 'IPR 2/3', 'IPR 3/3']);
    expect(pages.map((p) => p.table.rows.length)).toEqual([12, 12, 2]);
    expect(pages.map((p) => p.note)).toEqual([undefined, undefined, 'IPR total — upper 0 mm · lower 2.6 mm']);
  });

  it('Arabic: titles, headings and the total', () => {
    const pages = widgetPages(ctx(plan, 'ar'), 'alignerPlan');
    expect(pages.map((p) => p.suffix)).toEqual([undefined, 'التفريز بين السنّي', 'جولات التحسين']);
    expect(pages[1].table.head).toEqual(['نقطة التماس', 'القوس', 'IPR (مم)', 'عند المصفف']);
    expect(pages[1].table.rows[0][1]).toBe('علوي');
    expect(pages[1].note).toBe('مجموع IPR — العلوي 0.75 مم · السفلي 0 مم');
    expect(pages[0].table.rows.map((r) => r[0])).toContain('القوسان المعالجان');
  });

  it('nothing entered: no slide', () => {
    expect(widgetPages(ctx({}), 'alignerPlan')).toEqual([]);
    expect(WIDGET_DEFS.alignerPlan.isFilled({})).toBe(false);
    expect(WIDGET_DEFS.alignerPlan.isFilled({ upperAligners: 20 })).toBe(true);
    expect(WIDGET_DEFS.alignerPlan.isFilled({ ipr: [{ id: 'a' }] })).toBe(false);
  });

  it('is neutral: no maker’s name in any wording', () => {
    const words = JSON.stringify(ALIGNER_SCHEMA, (_k, v) => (typeof v === 'function' ? undefined : v)).toLowerCase();
    for (const brand of ['invisalign', 'clincheck', 'spark', 'clearcorrect', 'angel', 'smartee', 'candid', 'byte', 'align technology', 'ormco']) expect(words, brand).not.toContain(brand);
  });
});
