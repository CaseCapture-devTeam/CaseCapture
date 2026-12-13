import { describe, expect, it } from 'vitest';
import { stripClinicalDocs } from './vite.stripClinicalDocs';

/** The function works on JavaScript (the build runs it after its own TypeScript step). */
describe('the build leaves the owner’s review text out of the tool files', () => {
  it('removes the norms block, docRules and a field’s source, and keeps everything the app uses', () => {
    const code = `
const FIELD = {
  kind: 'number',
  key: 'sna',
  label: { en: 'SNA', ar: 'SNA' },
  unit: '°',
  source: 'Steiner 1953',
  docRules: ['A rule written for the owner'],
  norm: { mean: 82, sd: 2 },
};
export const SCHEMA = { id: 'ceph', standard: { en: 'Steiner', ar: 'ستاينر' }, sections: [{ id: 's', title: 'x', fields: [FIELD] }] };
export const tool = schemaTool({
  schema: SCHEMA,
  norms: { title: 'Ceph', rows: describeSections('ceph', SCHEMA.sections), confirm: [{ item: 'a', question: 'b' }], notes: { sna: 'note' } },
});`;
    const out = stripClinicalDocs(code);
    expect(out).not.toContain('Steiner 1953');
    expect(out).not.toContain('A rule written for the owner');
    expect(out).not.toContain('describeSections');
    expect(out).not.toContain('confirm');
    // what the form and the readings use is untouched
    expect(out).toContain("unit: '°'");
    expect(out).toContain('norm: { mean: 82, sd: 2 }');
    expect(out).toContain("standard: { en: 'Steiner'");
    expect(out).toContain('schema: SCHEMA');
    // and it is still a program
    expect(() => new Function(out.replace(/export /g, '').replace('schemaTool', '(x) => x'))).not.toThrow();
  });

  it('removes a source that sits last without a comma, in an option, a set and a section', () => {
    const code = `export const S = { id: 'a', title: 't', source: 'x', fields: [{ key: 'k', kind: 'select', options: [{ value: 'v', label: 'l', source: 'o' }], sets: [{ id: 's', fields: [], source: 'y' }] }] };`;
    const out = stripClinicalDocs(code);
    expect(out).not.toMatch(/source/);
    expect(() => new Function(out.replace('export ', ''))).not.toThrow();
  });

  it('leaves a source that belongs to something else, and a file with nothing to remove, as it is', () => {
    const other = `export const x = { source: 'wallet', amount: 5 };`;
    expect(stripClinicalDocs(other)).toBe(other);
    const plain = `export const y = { a: 1 };`;
    expect(stripClinicalDocs(plain)).toBe(plain);
  });

  it('a nested cut goes with its parent (a norms block holding rows with a source)', () => {
    const code = `export const t = { id: 'x', norms: { rows: [{ key: 'k', source: 's', notes: [] }], docRules: [] }, keep: 1 };`;
    const out = stripClinicalDocs(code);
    expect(out).toContain('keep: 1');
    expect(out).not.toMatch(/norms|rows|docRules/);
    expect(() => new Function(out.replace('export ', ''))).not.toThrow();
  });
});
