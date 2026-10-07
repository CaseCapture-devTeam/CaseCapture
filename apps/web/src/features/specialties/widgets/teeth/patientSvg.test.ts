import { describe, expect, it } from 'vitest';
import { PATIENT_CHART_CSS, patientTeethSvg, type PatientChartTooth } from './patientSvg';
import { PERMANENT_FDI, PRIMARY_FDI, type Dentition, type NumberingSystem } from './numbering';

const listed = (items: Record<string, PatientChartTooth['state']>) => new Map(Object.entries(items).map(([f, state]) => [f, { state, aria: `Tooth ${f}: ${state}` }] as const));
const chart = (dentition: Dentition, items: Record<string, PatientChartTooth['state']>, system: NumberingSystem = 'FDI') => patientTeethSvg({ system, dentition, listed: listed(items), chartLabel: 'Your teeth', r: 'R', l: 'L' });
const links = (svg: string) => [...svg.matchAll(/<a href="#t(\d\d)" aria-label="([^"]*)">/g)].map((m) => [m[1]!, m[2]!]);
const linkOf = (svg: string, fdi: string) => svg.slice(svg.indexOf(`href="#t${fdi}"`), svg.indexOf('</a>', svg.indexOf(`href="#t${fdi}"`)));

describe('patientTeethSvg', () => {
  it('makes every listed tooth a link to its panel with its own accessible name, and nothing else a link', () => {
    const { svg } = chart('permanent', { '16': 'done', '26': 'now', '36': 'planned' });
    expect(links(svg)).toEqual([['16', 'Tooth 16: done'], ['26', 'Tooth 26: now'], ['36', 'Tooth 36: planned']]);
    expect((svg.match(/<a /g) ?? []).length).toBe(3);
  });

  it('says the state without colour: a tick for done, a dot for now, a dashed outline for planned', () => {
    const { svg } = chart('permanent', { '16': 'done', '26': 'now', '36': 'planned' });
    expect(linkOf(svg, '16')).toContain('s-done');
    expect(linkOf(svg, '16')).toContain('cue-done');
    expect(linkOf(svg, '26')).toContain('s-now');
    expect(linkOf(svg, '26')).toContain('cue-now');
    expect(linkOf(svg, '36')).toContain('s-plan');
    expect(linkOf(svg, '36')).not.toMatch(/cue-/);
    expect(PATIENT_CHART_CSS).toMatch(/\.s-plan \.cr\{[^}]*stroke-dasharray/);
  });

  it('leaves untouched teeth plain and hidden from screen readers', () => {
    const { svg } = chart('permanent', { '16': 'done' });
    expect((svg.match(/<g aria-hidden="true"><g class="th s-none">/g) ?? []).length).toBe(31);
  });

  it.each([
    ['permanent', PERMANENT_FDI, 32],
    ['primary', PRIMARY_FDI, 20],
    ['mixed', [...PERMANENT_FDI, ...PRIMARY_FDI], 52],
  ] as const)('draws the %s dentition (%s teeth)', (dentition, fdis, n) => {
    const all = Object.fromEntries(fdis.map((f) => [f, 'planned' as const]));
    const { svg } = chart(dentition, all);
    expect(links(svg).map(([f]) => f).sort()).toEqual([...fdis].sort());
    expect(links(svg)).toHaveLength(n);
  });

  it('is always left to right: R on the left, L on the right, a mid line, upper right molar first', () => {
    const { svg, w } = chart('permanent', {});
    const r = /<text class="rl" aria-hidden="true" x="([\d.]+)"[^>]*>R<\/text>/.exec(svg);
    const l = /<text class="rl" aria-hidden="true" x="([\d.]+)"[^>]*>L<\/text>/.exec(svg);
    expect(Number(r![1])).toBeLessThan(w / 2);
    expect(Number(l![1])).toBeGreaterThan(w / 2);
    expect(svg).toContain('class="mid"');
    const at = (n: string) => svg.indexOf(`>${n}</text>`);
    expect(at('18')).toBeLessThan(at('11'));
    expect(at('11')).toBeLessThan(at('21'));
    expect(at('21')).toBeLessThan(at('28'));
  });

  it('writes the numbers in the dentist’s numbering system, with Palmer brackets', () => {
    expect(chart('permanent', { '16': 'done' }, 'Universal').svg).toContain('>3</text>');
    const palmer = chart('permanent', { '16': 'done' }, 'Palmer').svg;
    expect(palmer).toContain('class="br"');
    expect(palmer).toContain('>6</text>');
    expect(chart('primary', {}, 'Universal').svg).toContain('>A</text>');
  });

  it('is a script-free fragment that only uses the page variables', () => {
    const { svg } = chart('mixed', { '16': 'done', '55': 'now' });
    expect(svg).not.toMatch(/<script|\son\w+=|javascript:/i);
    expect(svg).not.toMatch(/#[0-9a-f]{6}\b/i);
    expect(svg).not.toMatch(/href="(?!#t)/);
    for (const v of PATIENT_CHART_CSS.match(/var\(--[a-z0-9-]+\)/g) ?? []) expect(v).toMatch(/--(card|ink|ink2|line|track|accent|accent-fill|ok|now-soft)\)/);
  });

  it('escapes the words it is given', () => {
    const { svg } = patientTeethSvg({ system: 'FDI', dentition: 'permanent', listed: new Map([['16', { state: 'done', aria: 'a "quoted" <b>' }]]), chartLabel: '<x>', r: 'R', l: 'L' });
    expect(svg).not.toContain('<b>');
    expect(svg).not.toContain('<x>');
    expect(svg).toContain('&lt;b&gt;');
  });

  it('keeps each tooth’s hit area at least 44 units wide', () => {
    const { svg } = chart('permanent', { '16': 'done' });
    expect(Number(/class="hit" rx="8" x="[\d.]+" y="[\d.]+" width="(\d+)"/.exec(svg)![1])).toBeGreaterThanOrEqual(44);
  });
});
