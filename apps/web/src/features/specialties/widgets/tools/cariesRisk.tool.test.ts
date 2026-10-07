import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { placementOf } from '../suggest';
import { interpret, suggestions, toTable } from '../schema';
import { readContextFor } from '../registry';
import { parseToothChart } from '../teeth/model';
import { cariesReview, CARIES_RISK_SCHEMA, dmftOf, proposeBand } from './cariesRisk.tool';

const chartWith = (teeth: Record<string, string[]>) => ({ formatVersion: 1, system: 'FDI', dentition: 'mixed', teeth: Object.fromEntries(Object.entries(teeth).map(([k, status]) => [k, { status }])) });
const ctxOf = (teeth?: Record<string, string[]>) => readContextFor({ patient: { name: '', age: '40', dob: '', gender: 'male', cc: '', fileNo: '' } as never, widgets: teeth ? { teeth: chartWith(teeth) } : {} });
const on = (...keys: string[]) => Object.fromEntries(keys.map((k) => [k, true]));

describe('adult caries risk: the suggested band (CAMBRA / ADA / ICCMS structure, own rules)', () => {
  const band = (ind: number | undefined, risk: number | undefined, prot: number | undefined) => proposeBand({ ind, risk, prot })?.value;

  it('nothing entered → no suggestion', () => {
    expect(band(undefined, undefined, undefined)).toBeUndefined();
  });

  it('any sign of active decay → high (CAMBRA), whatever the protective factors', () => {
    expect(band(1, undefined, undefined)).toBe('high');
    expect(band(2, 0, 6)).toBe('high');
    expect(proposeBand({ ind: 1 })?.reason.en).toBe('a sign of active decay is present');
  });

  it('a factor that always means high risk (radiotherapy, dry mouth, dental sepsis; ICCMS) → high, even with 6 protective factors', () => {
    expect(band(undefined, 10, 6)).toBe('high');
    expect(band(0, 20, undefined)).toBe('high');
    expect(band(undefined, 11, undefined)).toBe('high');
  });

  it('3 or more ordinary risk factors with fewer protective factors → high; as many protective → moderate; fewer than 3 → moderate; none → low', () => {
    expect(band(undefined, 3, 2)).toBe('high');
    expect(band(undefined, 3, undefined)).toBe('high');
    expect(band(undefined, 3, 3)).toBe('moderate');
    expect(band(undefined, 4, 3)).toBe('high');
    expect(band(undefined, 2, 0)).toBe('moderate');
    expect(band(undefined, 1, 0)).toBe('moderate');
    expect(band(undefined, undefined, 3)).toBe('low');
    expect(band(0, 0, 0)).toBe('low');
    expect(proposeBand({ risk: 3, prot: 1 })?.reason.en).toBe('3 risk factors and only 1 protective factor');
    expect(proposeBand({ risk: 2 })?.reason.ar).toContain('2');
  });

  it('works through the schema: totals of the three lists, weights of 10 for the always-high factors', () => {
    const read = (d: Record<string, unknown>) => interpret(CARIES_RISK_SCHEMA, d, ctxOf()).fields.riskBand;
    expect(read({}).proposal?.suggested).toBeUndefined();
    expect(read({ indicators: on('whiteSpots') }).proposal?.suggested?.value).toBe('high');
    expect(read({ riskFactors: on('dryMouth') }).proposal?.suggested?.value).toBe('high');
    expect(read({ riskFactors: on('sugar', 'plaque') }).proposal?.suggested?.value).toBe('moderate');
    expect(read({ riskFactors: on('sugar', 'plaque', 'exposedRoots'), protective: on('toothpaste') }).proposal?.suggested?.value).toBe('high');
    expect(read({ riskFactors: on('sugar', 'plaque', 'exposedRoots'), protective: on('toothpaste', 'rinse', 'water') }).proposal?.suggested?.value).toBe('moderate');
    expect(read({ protective: on('toothpaste') }).proposal?.suggested?.value).toBe('low');
    // a suggestion is not a stored value
    expect(read({ indicators: on('cavities') }).filled).toBe(false);
    expect(read({ indicators: on('cavities'), riskBand: { value: 'moderate', decision: 'overridden', suggested: 'high' } }).display.en).toBe('Moderate caries risk');
  });

  it('flags the signs and the always-high factors in the lists, in English and Arabic', () => {
    const r = interpret(CARIES_RISK_SCHEMA, { indicators: on('cavities'), riskFactors: on('radiation', 'sugar'), protective: on('toothpaste') }, ctxOf());
    expect(r.fields.indicators.status).toBe('flag');
    expect(r.fields.riskFactors.status).toBe('flag');
    expect(r.fields.riskFactors.interpretation?.en).toBe('A factor that always means high risk is present');
    expect(interpret(CARIES_RISK_SCHEMA, { riskFactors: on('sugar') }, ctxOf()).fields.riskFactors.status).toBe('high');
    expect(r.fields.protective.interpretation?.en).toBe('Some protective factors present');
    const ar = toTable(CARIES_RISK_SCHEMA, { indicators: on('cavities') }, 'ar', ctxOf());
    expect(JSON.stringify(ar.rows)).toContain('علامة واحدة على الأقل');
  });
});

describe('DMFT counted from the tooth chart (typed toothChart input)', () => {
  const chart = {
    '16': ['caries'],
    '21': ['caries', 'restoration'], // filled with decay: counts once, as decayed
    '18': ['caries'], // third molar: not counted
    '55': ['caries'], // primary tooth: not counted
    '36': ['missing'],
    '26': ['restoration'],
    '46': ['rct'],
    '11': ['crown'],
    '12': ['implant'],
    '13': ['pontic'],
    '14': ['extraction'],
    '15': ['impacted'],
  };
  const reading = (teeth?: Record<string, string[]>) => interpret(CARIES_RISK_SCHEMA, {}, ctxOf(teeth)).fields;

  it('D, M, F and DMFT for the 28 permanent teeth', () => {
    expect(dmftOf(parseToothChart(chartWith(chart)))).toEqual({ d: 2, m: 1, f: 3, recorded: 10 });
    const f = reading(chart);
    expect([f.dCount.value, f.mCount.value, f.fCount.value, f.dmftCount.value]).toEqual([2, 1, 3, 6]);
    expect(f.dmftCount.derived).toBeUndefined(); // read-only readings are not marked "calculated"
    expect(f.dmftCount.status).toBe('none'); // a count, no band
  });

  it('M is a tooth lost to decay: congenitally missing and not-yet-erupted teeth are not counted at all, plain missing and extracted are', () => {
    const count = (teeth: Record<string, string[]>) => dmftOf(parseToothChart(chartWith(teeth)));
    expect(count({ '16': ['missing'] })).toMatchObject({ d: 0, m: 1, f: 0 });
    expect(count({ '16': ['missing.extracted'] })).toMatchObject({ m: 1 });
    expect(count({ '16': ['missing.congenital'] })).toEqual({ d: 0, m: 0, f: 0, recorded: 1 });
    expect(count({ '16': ['missing.unerupted'] })).toEqual({ d: 0, m: 0, f: 0, recorded: 1 });
    expect(count({ '16': ['missing.congenital', 'crown'] })).toMatchObject({ m: 0, f: 0 }); // a tooth that was never there is nothing
    expect(count({ '16': ['missing.congenital'], '26': ['missing.extracted'], '36': ['missing'] })).toMatchObject({ m: 2 });
  });

  it('a tooth that holds two kinds of one finding counts once', () => {
    expect(dmftOf(parseToothChart(chartWith({ '16': ['caries.surface.mesial', 'caries.surface.distal'], '26': ['restoration.amalgam', 'crown.zirconia'], '36': ['missing.extracted', 'missing'] })))).toEqual({ d: 1, m: 1, f: 1, recorded: 3 });
  });

  it('a tooth marked both missing and caries counts as missing only; a chart with no teeth of its own gives nothing', () => {
    expect(dmftOf(parseToothChart(chartWith({ '16': ['missing', 'caries'] })))).toMatchObject({ d: 0, m: 1 });
    const primaryOnly = reading({ '55': ['caries'], '64': ['restoration'] });
    expect(primaryOnly.dmftCount.filled).toBe(false);
  });

  it('names the tooth chart when it is missing, and never guesses', () => {
    const f = reading(undefined);
    expect(f.dmftCount.filled).toBe(false);
    expect(f.dmftCount.missing?.map((m) => m.en)).toEqual(['Tooth chart']);
    expect(f.dCount.missing?.[0].ar).toBe('مخطط الأسنان');
  });

  it('is part of the slide table only when the chart exists', () => {
    const withChart = toTable(CARIES_RISK_SCHEMA, { riskFactors: on('sugar') }, 'en', ctxOf(chart));
    expect(withChart.rows.map((r) => r[0])).toEqual(expect.arrayContaining(['Decayed teeth (D)', 'DMFT (permanent teeth)']));
    expect(toTable(CARIES_RISK_SCHEMA, { riskFactors: on('sugar') }, 'en', ctxOf()).rows.map((r) => r[0])).not.toContain('DMFT (permanent teeth)');
  });
});

describe('caries risk chips land in the restorative and general specialties', () => {
  it('a confirmed band, and the habits behind it, give chips that have a place', () => {
    const data = { riskFactors: on('dryMouth', 'sugar', 'plaque'), riskBand: { value: 'high', decision: 'accepted', suggested: 'high' } };
    const resto = suggestions(CARIES_RISK_SCHEMA, data, 'resto', ctxOf());
    const text = resto.map((s) => s.text);
    expect(text).toEqual(expect.arrayContaining(['High risk', 'Xerostomia', 'Frequent snacking', 'Poor hygiene']));
    expect(text).not.toContain('High caries risk'); // that one is for the general specialty
    const c = blankCase(getSpecialty('resto'));
    for (const s of resto) expect(placementOf(c, getSpecialty('resto'), s), s.text).not.toBeNull();
    const general = suggestions(CARIES_RISK_SCHEMA, data, 'general', ctxOf());
    expect(general.map((s) => s.text)).toContain('High caries risk');
    expect(placementOf(blankCase(getSpecialty('general')), getSpecialty('general'), general.find((s) => s.text === 'High caries risk')!)?.where).toBe('Notes');
    // before the dentist confirms, only the habit chips are offered
    expect(suggestions(CARIES_RISK_SCHEMA, { riskFactors: on('sugar') }, 'resto', ctxOf()).map((s) => s.text)).toEqual(['Frequent snacking']);
    expect(cariesReview({})).toEqual([]);
  });
});

describe('the always-high factors: the text and the code agree (three, as ICCMS names them)', () => {
  it('exactly three risk items carry the always-high weight, and the doc text says three', () => {
    const risk = (CARIES_RISK_SCHEMA.sections.flatMap((s) => s.fields).find((f) => f.key === 'riskFactors') ?? {}) as { items?: { key: string; weight?: number }[]; docRules?: string[] };
    const heavy = (risk.items ?? []).filter((i) => (i.weight ?? 1) > 1).map((i) => i.key);
    expect(heavy).toEqual(['radiation', 'dryMouth', 'pufa']);
    expect(risk.docRules!.join(' ')).toContain('The three factors marked');
    expect(risk.docRules!.join(' ')).not.toContain('four');
  });
});
