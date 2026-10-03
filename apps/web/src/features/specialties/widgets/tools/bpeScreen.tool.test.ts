import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { placementOf } from '../suggest';
import { interpret, parseWidgetData, suggestions, toTable } from '../schema';
import { BPE_CODES, BPE_SCHEMA, SEXTANTS, bpeReview } from './bpeScreen.tool';

const highest = (d: Record<string, unknown>) => interpret(BPE_SCHEMA, d).fields.highest;

describe('periodontal screening (BPE, BSP 2019)', () => {
  it('has the six sextants of the BSP and the codes 0 to 4', () => {
    expect(SEXTANTS.map((s) => s.label.en)).toEqual(['Upper right (17–14)', 'Upper front (13–23)', 'Upper left (24–27)', 'Lower right (47–44)', 'Lower front (43–33)', 'Lower left (34–37)']);
    expect(BPE_CODES.map((c) => c.code)).toEqual([0, 1, 2, 3, 4]);
    const opts = BPE_SCHEMA.sections[0].fields.map((f) => (f.kind === 'select' ? f.options.map((o) => o.value) : []));
    for (const o of opts) expect(o).toEqual(['0', '1', '2', '3', '4']);
  });

  it('the highest code of the six sextants, none until one is recorded', () => {
    expect(highest({}).filled).toBe(false);
    expect(highest({ ur: '2' }).value).toBe(2);
    expect(highest({ ur: '2', ua: '1', ul: '3', lr: '0', la: '4', ll: '2' }).value).toBe(4);
    expect(highest({ ur: '0', ua: '0' }).value).toBe(0);
    expect(highest({ ur: '3', ll: '3' }).value).toBe(3);
  });

  it('says the next step of the BSP guidance for each highest code, with a tone', () => {
    const step = (code: number) => highest({ ur: String(code) });
    expect(step(0).interpretation?.en).toBe('No periodontal treatment needed. Record the BPE at every routine examination.');
    expect(step(0).status).toBe('normal');
    expect(step(1).interpretation?.en).toBe('Oral hygiene instruction. Record the BPE at every routine examination.');
    expect(step(1).status).toBe('high');
    expect(step(2).interpretation?.en).toContain('removal of everything that holds plaque');
    expect(step(3).interpretation?.en).toContain('6-point pocket chart of that sextant');
    expect(step(3).status).toBe('flag');
    expect(step(4).interpretation?.en).toContain('6-point pocket chart of the whole mouth');
    expect(step(4).interpretation?.en).toContain('referral to a specialist');
    expect(step(4).status).toBe('flag');
    expect(step(4).interpretation?.ar).toContain('إحالة إلى أخصائي');
  });

  it('describes each code in its own words, in both languages, and flags 3 and 4', () => {
    const f = (code: number) => interpret(BPE_SCHEMA, { ur: String(code) }).fields.ur;
    expect(f(0).display.en).toBe('0: healthy; pockets under 3.5 mm, no bleeding, no calculus or overhang');
    expect(f(3).display.en).toContain('3.5 to 5.5 mm');
    expect(f(4).display.en).toContain('deeper than 5.5 mm');
    expect(f(0).status).toBe('normal');
    expect(f(1).status).toBe('none');
    expect(f(2).status).toBe('none');
    expect(f(3).status).toBe('flag');
    expect(f(4).display.ar).toContain('5.5');
  });

  it('furcation (*) is flagged for the sextants chosen', () => {
    const r = interpret(BPE_SCHEMA, { ur: '3', furcation: ['ur', 'll'] }).fields.furcation;
    expect(r.status).toBe('flag');
    expect(r.display.en).toBe('Upper right (17–14), Lower left (34–37)');
    expect(parseWidgetData(BPE_SCHEMA, { furcation: ['ur', 'xx'] })).toMatchObject({ furcation: ['ur'], _flagged: { furcation: ['xx'] } });
  });

  it('a code that does not exist is kept aside, never lost', () => {
    expect(parseWidgetData(BPE_SCHEMA, { ur: '7', ua: '2' })).toMatchObject({ ua: '2', _flagged: { ur: '7' } });
  });

  it('chips: code 1 gingivitis, code 2 calculus, codes 3 and 4 the plan “Periodontal disease”; none for code 0; each has a place in the general specialty', () => {
    const chips = (d: Record<string, unknown>) => suggestions(BPE_SCHEMA, d, 'general').map((s) => `${s.target}|${s.hint.join('/')}|${s.text}`);
    expect(chips({ ur: '0' })).toEqual([]);
    expect(chips({ ur: '1', ua: '0' })).toEqual(['problem|Findings|Gingivitis']);
    expect(chips({ ur: '2' })).toEqual(['problem|Findings|Calculus']);
    expect(chips({ ur: '3' })).toEqual(['plan|Diagnosis|Periodontal disease']);
    expect(chips({ ur: '4', ll: '1' })).toEqual(['plan|Diagnosis|Periodontal disease']);
    const general = getSpecialty('general');
    const c = blankCase(general);
    for (const code of ['1', '2', '3']) for (const s of suggestions(BPE_SCHEMA, { ur: code }, 'general')) expect(placementOf(c, general, s), s.text).not.toBeNull();
  });

  it('the slide table shows each sextant and the highest code, in Arabic too', () => {
    const d = { ur: '2', ua: '3', furcation: ['ua'] };
    const en = toTable(BPE_SCHEMA, d, 'en');
    expect(en.rows.map((r) => (typeof r[0] === 'string' ? r[0] : r[0].text))).toEqual(['Upper right (17–14)', 'Upper front (13–23)', 'Sextants with a furcation involvement (*)', 'Highest code and the suggested next step']);
    const ar = toTable(BPE_SCHEMA, d, 'ar');
    expect(ar.head[0]).toBe('القياس');
    expect(JSON.stringify(ar.rows)).toContain('العلوي الأمامي');
  });
});

describe('BPE caveats from the BSP 2019 text: under 18 and implants (quiet prompts)', () => {
  const ctxWith = (ageYears?: number, chart?: unknown) => ({ patient: { ageYears }, external: (tool: string, key: string) => (tool === 'teeth' && key === 'chart' ? chart : undefined) }) as never;

  it('a patient under 18 gets the simplified-BPE note; an adult or an unknown age does not', () => {
    expect(bpeReview({}, ctxWith(12)).map((n) => n.key)).toEqual(['under18']);
    expect(bpeReview({}, ctxWith(17.9)).map((n) => n.key)).toEqual(['under18']);
    expect(bpeReview({}, ctxWith(18))).toEqual([]);
    expect(bpeReview({}, ctxWith(undefined))).toEqual([]);
    expect(bpeReview({}, undefined)).toEqual([]);
    const n = bpeReview({}, ctxWith(10))[0]!;
    expect(n.tone).toBe('info');
    expect(n.text!.en).toContain('simplified BPE');
    expect(n.text!.ar).toMatch(/[؀-ۿ]/);
  });

  it('an implant on the tooth chart gets the “not used around implants” note', () => {
    const chart = { teeth: { '46': { status: ['implant'] }, '16': { status: ['caries'] } } };
    expect(bpeReview({}, ctxWith(40, chart)).map((n) => n.key)).toEqual(['implants']);
    expect(bpeReview({}, ctxWith(40, { teeth: { '16': { status: ['caries'] } } }))).toEqual([]);
    expect(bpeReview({}, ctxWith(15, chart)).map((n) => n.key)).toEqual(['under18', 'implants']);
    expect(bpeReview({}, ctxWith(40, chart))[0]!.text!.en).toContain('not used around implants');
  });

  it('is wired into the schema and never reaches the slide', () => {
    expect(BPE_SCHEMA.review).toBe(bpeReview);
    expect(JSON.stringify(toTable(BPE_SCHEMA, { ur: '2' }, 'en').rows)).not.toContain('around implants');
  });
});
