import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { interpret, parseWidgetData, toTable, type FieldStatus } from '../schema';
import { chipProblems, chipTexts, expectBothLanguages, readField } from './chipsKit.testkit';
import { SLEEP_SCHEMA, ahiReduction, sleepReview, tool } from './sleepScreen.tool';

const read = (key: string, value: unknown) => readField(SLEEP_SCHEMA, { [key]: value }, key);
const pagesOf = (data: unknown, lang: 'en' | 'ar' = 'en') => {
  const c = blankCase(getSpecialty('sleep'));
  c.output = { ...c.output, lang };
  return tool.def.pages!(data, { c });
};

describe('oral appliance: advancement and AHI change are worked out, never typed', () => {
  it('advancement now, as a percent of the protrusive range', () => {
    const pct = (advancement: number, protrusiveRange: number) => interpret(SLEEP_SCHEMA, { advancement, protrusiveRange }).fields.advancementPct;
    expect(pct(5, 10)).toMatchObject({ value: 50, filled: true });
    expect(pct(6.5, 10)).toMatchObject({ value: 65 });
    expect(pct(3, 8)).toMatchObject({ value: 38 }); // 37.5 rounded to a whole percent
    expect(pct(0, 10)).toMatchObject({ value: 0 });
    expect(interpret(SLEEP_SCHEMA, { advancement: 5 }).fields.advancementPct.filled).toBe(false);
    expect(interpret(SLEEP_SCHEMA, { protrusiveRange: 10 }).fields.advancementPct.filled).toBe(false);
    expect('advancementPct' in parseWidgetData(SLEEP_SCHEMA, { advancementPct: 40, advancement: 4, protrusiveRange: 10 })).toBe(false);
  });

  it('the AHI change is (before − with) ÷ before × 100; more than 50% lower is the target, 50% exactly is not', () => {
    expect(ahiReduction(20, 5)).toBe(75);
    expect(ahiReduction(20, 10)).toBe(50);
    expect(ahiReduction(20, 20)).toBe(0);
    expect(ahiReduction(20, 30)).toBe(-50);
    expect(ahiReduction(0, 5)).toBeUndefined();
    expect(ahiReduction(undefined, 5)).toBeUndefined();
    expect(ahiReduction(20, undefined)).toBeUndefined();
    const change = (ahi: number, ahiAppliance: number) => interpret(SLEEP_SCHEMA, { ahi, ahiAppliance }).fields.ahiChange;
    expect(change(20, 5)).toMatchObject({ value: 75, status: 'normal', interpretation: { en: 'More than 50% lower than before the appliance' } });
    expect(change(20, 10)).toMatchObject({ value: 50, status: 'high', interpretation: { en: 'Lower by 50% or less' } });
    expect(change(20, 9.9)).toMatchObject({ value: 50.5, status: 'normal' });
    expect(change(20, 20)).toMatchObject({ value: 0, status: 'high' });
    expect(change(20, 21)).toMatchObject({ value: -5, status: 'flag', interpretation: { en: 'Higher than before the appliance' } });
    expect(interpret(SLEEP_SCHEMA, { ahiAppliance: 5 }).fields.ahiChange.filled).toBe(false);
    expect(interpret(SLEEP_SCHEMA, { ahi: 0, ahiAppliance: 5 }).fields.ahiChange.filled).toBe(false);
  });

  it('AHI with the appliance: under 5, 5 to under 10, 10 or more — each edge on both sides', () => {
    const rows: [number, string, FieldStatus][] = [
      [4.9, 'Under 5 with the appliance', 'normal'],
      [5, '5 to under 10 with the appliance', 'high'],
      [9.9, '5 to under 10 with the appliance', 'high'],
      [10, '10 or more with the appliance', 'high'],
    ];
    for (const [v, label, status] of rows) expect([read('ahiAppliance', v).interpretation?.en, read('ahiAppliance', v).status], `${v}`).toEqual([label, status]);
    expect(parseWidgetData(SLEEP_SCHEMA, { ahiAppliance: 151 }).ahiAppliance).toBeUndefined();
  });

  it('the appliance result names which of the three guideline targets are met, and prints on the slide', () => {
    const note = (d: Record<string, unknown>) => sleepReview(d).find((n) => n.key === 'applianceResult');
    expect(note({ ahi: 20 })).toBeUndefined();
    const good = note({ ahi: 20, ahiAppliance: 4 })!;
    expect(good.tone).toBe('info');
    expect(good.label?.en).toBe('Appliance result');
    expect(good.text?.en).toContain('AHI under 5 met; AHI under 10 met; more than 50% lower met');
    const partial = note({ ahi: 40, ahiAppliance: 8 })!;
    expect(partial.text?.en).toContain('AHI under 5 not met; AHI under 10 met; more than 50% lower met');
    const half = note({ ahi: 20, ahiAppliance: 10 })!;
    expect(half.tone).toBe('flag'); // 10 is not under 10 and 50% is not more than 50%
    expect(half.text?.en).toContain('AHI under 5 not met; AHI under 10 not met; more than 50% lower not met');
    expect(good.text?.ar).toMatch(/[؀-ۿ]/);
    const rows = toTable(SLEEP_SCHEMA, { ahi: 40, ahiAppliance: 8 }, 'en').rows;
    expect(rows.at(-1)![0]).toBe('Appliance result');
    // it suggests the follow-up sleep study row of the sleep plan
    expect(chipTexts(SLEEP_SCHEMA, { ahi: 40, ahiAppliance: 8 }, 'sleep')).toContain('plan: Follow-up sleep study');
  });

  it('quiet prompts: an advancement beyond the range, and an AHI with the appliance without a baseline', () => {
    expect(sleepReview({ advancement: 12, protrusiveRange: 10 }).map((n) => n.key)).toEqual(['advancement']);
    expect(sleepReview({ advancement: 10, protrusiveRange: 10 })).toEqual([]);
    expect(sleepReview({ ahiAppliance: 6 }).map((n) => n.key)).toEqual(['noBaseline']);
    expect(JSON.stringify(toTable(SLEEP_SCHEMA, { ahiAppliance: 6 }, 'en').rows)).not.toContain('cannot be worked out'); // quiet: never on the slide
  });
});

describe('titration log', () => {
  const log = [
    { id: 'v1', date: '2026-03-01', advance: 2, symptoms: ['snoring', 'sleepiness'], sideEffects: ['toothSoreness'] },
    { id: 'v2', date: '2026-03-15', advance: 4.5, symptoms: ['snoring'], sideEffects: ['jawPain', 'salivation'] },
    { id: 'v3', date: '2026-04-05', advance: 6, symptoms: [], sideEffects: [] },
  ];

  it('keeps every visit with its multi-choices, in order, and the old titration note beside it', () => {
    const parsed = parseWidgetData(SLEEP_SCHEMA, { titration: 'start low', titrationLog: log });
    expect(parsed.titration).toBe('start low');
    const kept = parsed.titrationLog as typeof log;
    expect(kept.map((v) => v.id)).toEqual(['v1', 'v2', 'v3']);
    expect(kept[0]).toMatchObject({ date: '2026-03-01', advance: 2, symptoms: ['snoring', 'sleepiness'], sideEffects: ['toothSoreness'] });
    expect(kept[1].sideEffects).toEqual(['jawPain', 'salivation']);
  });

  it('shows a block per visit on the slide, in English and Arabic', () => {
    const rows = toTable(SLEEP_SCHEMA, { titrationLog: log }, 'en').rows;
    const heads = rows.filter((r) => typeof r[0] === 'object' && (r[0] as { head?: boolean }).head).map((r) => (r[0] as { text: string }).text);
    expect(heads).toEqual(['Visit 1: 2026-03-01 · 2 mm', 'Visit 2: 2026-03-15 · 4.5 mm', 'Visit 3: 2026-04-05 · 6 mm']);
    expect(JSON.stringify(rows)).toContain('Jaw or joint pain, More saliva');
    const ar = JSON.stringify(toTable(SLEEP_SCHEMA, { titrationLog: log }, 'ar').rows);
    expect(ar).toContain('الزيارة 2: 2026-03-15 · 4.5 mm');
    expect(ar).toContain('ألم في الفك أو المفصل، زيادة اللعاب');
  });

  it('at most twelve visits are kept; the others are set aside, not lost', () => {
    const many = Array.from({ length: 14 }, (_, i) => ({ id: `x${i}`, advance: i }));
    const parsed = parseWidgetData(SLEEP_SCHEMA, { titrationLog: many });
    expect((parsed.titrationLog as unknown[]).length).toBe(12);
    expect((parsed._flagged?.titrationLog as unknown[]).length).toBe(2);
  });
});

describe('the general OSA risk-factor count and the saved cases of before', () => {
  it('an old case saved with the previous wording reads exactly as before', () => {
    const old = { formatVersion: 1, stopbang: { snoring: true, tired: true, observed: true, pressure: true, male: true }, ess: 14, mallampati: 'III', height: 175, weight: 112, neck: 43, ahi: 22, advancement: 6, titration: 'week 2' };
    const parsed = parseWidgetData(SLEEP_SCHEMA, old);
    for (const [k, v] of Object.entries(old)) expect(parsed[k], k).toEqual(v);
    expect(parsed._flagged).toBeUndefined();
    const r = interpret(SLEEP_SCHEMA, old);
    expect(r.fields.stopbang).toMatchObject({ value: 5, status: 'flag' });
    expect(r.fields.ahi).toMatchObject({ value: 22, status: 'high' });
    expect(r.fields.advancement.value).toBe(6);
    expect(r.fields.ahiChange.filled).toBe(false);
  });

  it('is described as a general risk-factor count, not a validated questionnaire, in both languages', () => {
    const field = SLEEP_SCHEMA.sections.flatMap((s) => s.fields).find((f) => f.key === 'stopbang')!;
    expect(field.label).toEqual({ en: 'General OSA risk-factor count', ar: expect.stringMatching(/[؀-ۿ]/) });
    expect(field.help?.en).toMatch(/not a validated questionnaire score/);
  });
});

describe('the sleep slides and chips', () => {
  const full = {
    stopbang: { snoring: true, tired: true, observed: true, pressure: true, male: true }, ess: 14, mallampati: 'III', height: 175, weight: 112, neck: 43, ahi: 22,
    protrusiveRange: 9, startPct: 50, advancement: 6, ahiAppliance: 4,
    titrationLog: [{ id: 'a', date: '2026-03-01', advance: 4.5, symptoms: ['snoring'], sideEffects: ['toothSoreness'] }, { id: 'b', date: '2026-03-20', advance: 6, symptoms: [], sideEffects: [] }],
  };

  it('a short record stays on one page, a full one is split into pages that each read well', () => {
    expect(pagesOf({ ess: 14, ahi: 22 })).toHaveLength(1);
    const pages = pagesOf(full);
    expect(pages.length).toBeGreaterThan(1);
    for (const p of pages) expect(p.table.rows.length).toBeLessThanOrEqual(16);
    const text = JSON.stringify(pages.map((p) => p.table.rows));
    for (const needle of ['General OSA risk-factor count', 'Advancement now (% of the protrusive range)', 'AHI lower than before the appliance', 'Appliance result']) expect(text, needle).toContain(needle);
    expect(text).toContain('67%'); // 6 / 9
    expect(text).toContain('81.8%'); // (22 − 4) / 22
    expectBothLanguages(SLEEP_SCHEMA, full);
  });

  it('every chip has a place in the sleep specialty and is one of its presets', () => {
    expect(chipProblems(SLEEP_SCHEMA, full, 'sleep')).toEqual([]);
    expect(chipTexts(SLEEP_SCHEMA, { stopbang: { snoring: true, tired: true, observed: true } }, 'sleep')).toEqual(['problem: OSA risk factors ≥ 3']);
  });
});
