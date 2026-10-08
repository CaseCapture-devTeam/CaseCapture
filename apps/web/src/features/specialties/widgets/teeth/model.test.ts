import { describe, expect, it } from 'vitest';
import { PRINT_PALETTE, SCREEN_PALETTE, TOOTH_H, TOOTH_W, primsToSvg, toothPrims } from './art';
import {
  TOOTH_STATUSES,
  TOOTH_STATUS_IDS,
  applyStatus,
  clearTooth,
  hasToothData,
  parseToothChart,
  setNote,
  storedSystem,
  summarize,
  summaryLine,
  teethText,
  type ToothChartData,
} from './model';
import { PERMANENT_FDI, PRIMARY_FDI } from './numbering';
import { toothChartSvg } from './printSvg';

const empty = (over: Partial<ToothChartData> = {}): ToothChartData => ({ formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: {}, ...over });

describe('tooth chart data', () => {
  it('has exactly the statuses the owner asked for, each with a name in both languages and its own colour or mark', () => {
    expect(TOOTH_STATUS_IDS).toEqual([
      'missing', 'caries', 'restoration', 'rct', 'crown', 'abutment', 'pontic', 'implant', 'impacted', 'extraction', 'mobile', 'fractured',
      'pulp', 'periodontal', 'recession', 'wear', 'discoloured', 'enamelDefect', 'malposition', 'developmental', 'trauma', 'appliance', 'sensitive', 'other',
    ]);
    for (const s of TOOTH_STATUSES) {
      expect(s.label.en && s.label.ar && s.short.en && s.short.ar).toBeTruthy();
      expect(s.print).toMatch(/^[0-9A-F]{6}$/);
    }
  });

  it('reads whatever is stored without throwing, always keyed by FDI', () => {
    expect(parseToothChart(undefined)).toEqual(empty());
    for (const junk of [null, 'x', 4, [], { teeth: 'x' }, { teeth: [] }, { teeth: { 16: 'caries' } }]) expect(() => parseToothChart(junk)).not.toThrow();
    const d = parseToothChart({
      system: 'Palmer', dentition: 'bogus', extra: { keep: true },
      teeth: { 16: { status: ['crown', 'caries', 'nonsense', 'caries', 'not an id!'] }, 99: { status: ['caries'] }, 26: { status: [] }, 36: { status: 'missing' }, 46: 5 },
    });
    expect(d.system).toBe('Palmer');
    expect(d.dentition).toBe('permanent');
    expect((d as unknown as Record<string, unknown>).extra).toEqual({ keep: true });
    // statuses in the tree order, de-duplicated; a well-formed id the tree does not know stays (after the known ones), garbage goes;
    // invalid teeth, empty and malformed entries dropped
    expect(d.teeth).toEqual({ '16': { status: ['caries', 'crown', 'nonsense'] }, '36': { status: ['missing'] } });
  });

  it('keeps a note only on an "other" tooth and cuts it short', () => {
    const d = parseToothChart({ teeth: { 16: { status: ['other'], note: ' ' + 'x'.repeat(100) }, 26: { status: ['caries'], note: 'ignored' } } });
    expect(d.teeth['16'].note).toHaveLength(60);
    expect(d.teeth['26'].note).toBeUndefined();
  });

  it('widens the dentition so a tooth with a finding is never hidden', () => {
    expect(parseToothChart({ dentition: 'permanent', teeth: { 55: { status: ['caries'] } } }).dentition).toBe('mixed');
    expect(parseToothChart({ dentition: 'primary', teeth: { 16: { status: ['caries'] } } }).dentition).toBe('mixed');
    expect(parseToothChart({ teeth: { 55: { status: ['caries'] } } }).dentition).toBe('primary');
    expect(parseToothChart({ dentition: 'mixed' }).dentition).toBe('mixed');
  });

  it('tells a new chart (no system yet) from one with a system', () => {
    expect(storedSystem(undefined)).toBeUndefined();
    expect(storedSystem({ system: 'Universal' })).toBe('Universal');
    expect(storedSystem({ system: 'x' })).toBeUndefined();
    expect(hasToothData({})).toBe(false);
    expect(hasToothData({ teeth: { 16: { status: ['caries'] } } })).toBe(true);
  });

  it('sets, clears and re-sets findings on several teeth at once without touching the input', () => {
    const a = empty();
    const b = applyStatus(a, ['16', '26', '99'], 'caries', true);
    expect(a.teeth).toEqual({});
    expect(Object.keys(b.teeth)).toEqual(['16', '26']);
    const c = applyStatus(b, ['16'], 'crown', true);
    expect(c.teeth['16'].status).toEqual(['caries', 'crown']);
    // adding a finding that is already there changes nothing
    expect(applyStatus(c, ['16'], 'caries', true).teeth).toEqual(c.teeth);
    const d = applyStatus(applyStatus(c, ['16'], 'caries', false), ['16'], 'crown', false);
    expect(d.teeth['16']).toBeUndefined();
    expect(clearTooth(c, '16').teeth['16']).toBeUndefined();
  });

  it('keeps a note on "other" and drops it when "other" is removed', () => {
    let d = applyStatus(empty(), ['16'], 'other', true);
    d = setNote(d, '16', 'cracked cusp');
    expect(d.teeth['16']).toEqual({ status: ['other'], note: 'cracked cusp' });
    expect(setNote(d, '26', 'x')).toBe(d); // no such tooth
    expect(applyStatus(d, ['16'], 'other', false).teeth['16']).toBeUndefined();
    d = applyStatus(d, ['16'], 'caries', true);
    expect(d.teeth['16'].note).toBe('cracked cusp');
  });

  it('summarises per status in the fixed order, numbered the way the chart shows them', () => {
    const d = empty({
      system: 'Universal',
      teeth: { '16': { status: ['caries'] }, '36': { status: ['caries'] }, '18': { status: ['missing'] }, '28': { status: ['missing'] }, '26': { status: ['other'], note: 'cusp' } },
    });
    expect(summarize(d).map((s) => [s.status, s.teeth])).toEqual([
      ['missing', ['18', '28']],
      ['caries', ['16', '36']],
      ['other', ['26']],
    ]);
    expect(summaryLine(d, 'en')).toBe('Missing: 1, 16 · Caries: 3, 19 · Other: 14 (cusp)');
    expect(summaryLine({ ...d, system: 'FDI' }, 'en')).toBe('Missing: 18, 28 · Caries: 16, 36 · Other: 26 (cusp)');
    expect(summaryLine({ ...d, system: 'Palmer' }, 'ar')).toBe('مفقود: UR8, UL8 · تسوس: UR6, LL6 · أخرى: UL6 (cusp)');
    expect(teethText(d, summarize(d)[0])).toBe('1, 16');
  });
});

describe('the drawing of a tooth', () => {
  it('draws every status with its own mark, and a plain tooth with none', () => {
    const plain = toothPrims('16', [], PRINT_PALETTE);
    expect(plain.length).toBe(3); // two roots + crown
    const marks = new Map<string, string>();
    for (const s of TOOTH_STATUS_IDS) {
      const svg = primsToSvg(toothPrims('16', [s], PRINT_PALETTE));
      expect(svg, s).not.toMatch(/NaN|undefined/);
      marks.set(s, svg);
    }
    // all the pictures are different from each other and from the plain tooth
    expect(new Set([...marks.values(), primsToSvg(plain)]).size).toBe(TOOTH_STATUS_IDS.length + 1);
  });

  it('uses theme tokens on screen and fixed hex colours in print', () => {
    expect(primsToSvg(toothPrims('11', ['caries'], SCREEN_PALETTE))).toContain('var(--danger)');
    const print = primsToSvg(toothPrims('11', ['caries', 'crown', 'rct'], PRINT_PALETTE));
    expect(print).not.toContain('var(');
    expect(print).toContain('#B91C1C');
  });

  it('draws within the 40 × 64 box for every tooth type', () => {
    for (const fdi of ['11', '13', '14', '16', '54']) {
      for (const p of toothPrims(fdi, ['caries', 'restoration', 'rct'], PRINT_PALETTE)) {
        if (p.t === 'rect') expect(p.x + p.w).toBeLessThanOrEqual(TOOTH_W);
        if (p.t === 'circle') expect(p.cy + p.r).toBeLessThanOrEqual(TOOTH_H);
      }
    }
  });

  it('gives an implant a screw instead of a root, and a pontic no root', () => {
    expect(toothPrims('16', ['implant'], PRINT_PALETTE).filter((p) => p.t === 'path' && p.fill === PRINT_PALETTE.root)).toHaveLength(0);
    expect(toothPrims('16', ['pontic'], PRINT_PALETTE).filter((p) => p.t === 'path' && p.fill === PRINT_PALETTE.root)).toHaveLength(0);
    expect(toothPrims('16', [], PRINT_PALETTE).filter((p) => p.t === 'path' && p.fill === PRINT_PALETTE.root)).toHaveLength(2);
  });
});

describe('the printed chart', () => {
  const data = empty({ teeth: { '16': { status: ['caries', 'crown'] }, '18': { status: ['missing'] }, '55': { status: ['caries'] } } });

  it('is one self-contained SVG with a white page and no theme tokens', () => {
    const { svg, w, h } = toothChartSvg(parseToothChart(data), 'en');
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg).toContain(`viewBox="0 0 ${w} ${h}"`);
    expect(svg).toContain('fill="#FFFFFF"');
    expect(svg).not.toMatch(/var\(|NaN|undefined|http:\/\/(?!www\.w3\.org)/);
    expect(w).toBeGreaterThan(h);
    expect(svg).toContain('>R</text>');
    expect(svg).toContain('>L</text>');
  });

  it('shows only the legend entries the chart uses, in the page language', () => {
    const parsed = parseToothChart(data);
    expect(toothChartSvg(parsed, 'en').svg).toContain('>Caries</text>');
    expect(toothChartSvg(parsed, 'en').svg).toContain('>Crown</text>');
    expect(toothChartSvg(parsed, 'en').svg).not.toContain('>Implant</text>');
    expect(toothChartSvg(parsed, 'ar').svg).toContain('>تسوس</text>');
  });

  it('numbers teeth in the chosen system and draws the Palmer bracket', () => {
    const fdi = toothChartSvg(parseToothChart(data), 'en').svg;
    expect(fdi).toContain('>16</text>');
    const uni = toothChartSvg(parseToothChart({ ...data, system: 'Universal' }), 'en').svg;
    expect(uni).toContain('>3</text>');
    expect(uni).not.toContain('>48</text>'); // no Universal tooth is called 48
    const pal = toothChartSvg(parseToothChart({ ...data, system: 'Palmer' }), 'en').svg;
    expect(pal.match(/stroke="#5C6879" stroke-width="1.4"/g)).toHaveLength(52); // one bracket per tooth (this chart is mixed: it has a primary tooth)
    expect(fdi).not.toMatch(/stroke="#5C6879" stroke-width="1.4"/);
  });

  it('is taller for a mixed dentition than for a permanent one, and escapes nothing it should not draw', () => {
    const perm = toothChartSvg(parseToothChart({ teeth: { '16': { status: ['caries'] } } }), 'en');
    const mixed = toothChartSvg(parseToothChart({ dentition: 'mixed', teeth: { '16': { status: ['caries'] } } }), 'en');
    expect(mixed.h).toBeGreaterThan(perm.h);
    expect(mixed.svg.match(/<text /g)!.length).toBeGreaterThan(perm.svg.match(/<text /g)!.length + 15);
    // every permanent and primary tooth number is on a mixed chart
    for (const f of [...PERMANENT_FDI, ...PRIMARY_FDI]) expect(mixed.svg).toContain(`>${f}</text>`);
  });

  it('draws an empty chart without a legend', () => {
    const { svg } = toothChartSvg(parseToothChart(undefined), 'en');
    expect(svg).not.toContain('Caries');
  });
});
