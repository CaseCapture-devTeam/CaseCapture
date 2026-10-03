import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { CLINICAL_NORMS } from './norms';
import { CEPH_SECTIONS } from './tools/ceph.tool';
import { ORTHO_SECTIONS, crossbiteReading } from './tools/orthoAnalysis.tool';
import { renderNormsMarkdown } from './normsDoc';
import { interpret, suggestions, type Field, type FieldStatus } from './schema';
import { CEPH_SCHEMA, ORTHO_SCHEMA } from './schemas';
import { placementOf } from './suggest';

const SCHEMAS = { ceph: CEPH_SCHEMA, orthoAnalysis: ORTHO_SCHEMA };
const read = (w: keyof typeof SCHEMAS, key: string, value: unknown) => interpret(SCHEMAS[w], { [key]: value }).fields[key];

/** [value, expected wording or undefined, expected status] — each threshold is tried on both sides. */
type Row = [number, string | undefined, FieldStatus];

function check(w: keyof typeof SCHEMAS, key: string, rows: Row[]) {
  for (const [v, label, status] of rows) {
    const r = read(w, key, v);
    expect(r.interpretation?.en, `${key} = ${v}`).toBe(label);
    expect(r.status, `${key} = ${v} status`).toBe(status);
  }
}

describe('cephalometric norms: each threshold, both sides', () => {
  it('SNA 82 ± 2 (Steiner)', () => {
    check('ceph', 'sna', [[79.9, 'Retrusive maxilla', 'low'], [80, undefined, 'normal'], [84, undefined, 'normal'], [84.1, 'Protrusive maxilla', 'high']]);
  });
  it('SNB 80 ± 2 (Steiner)', () => {
    check('ceph', 'snb', [[77.9, 'Retrusive mandible', 'low'], [78, undefined, 'normal'], [82, undefined, 'normal'], [82.1, 'Protrusive mandible', 'high']]);
  });
  it('ANB: above 4 is Class II, below 0 is Class III, 0 to 4 is Class I', () => {
    check('ceph', 'anb', [[-0.1, 'Skeletal Class III', 'low'], [0, 'Skeletal Class I', 'normal'], [2, 'Skeletal Class I', 'normal'], [4, 'Skeletal Class I', 'normal'], [4.1, 'Skeletal Class II', 'high']]);
  });
  it('Wits 0 ± 2 (Jacobson)', () => {
    check('ceph', 'wits', [[-2.1, 'Class III tendency (Wits)', 'low'], [-2, undefined, 'normal'], [2, undefined, 'normal'], [2.1, 'Class II tendency (Wits)', 'high']]);
  });
  it('FMA 25 ± 3 (Tweed)', () => {
    check('ceph', 'fma', [[21.9, 'Low angle / horizontal grower', 'low'], [22, undefined, 'normal'], [28, undefined, 'normal'], [28.1, 'High angle / vertical grower', 'high']]);
  });
  it('SN–MP 32 ± 5 (Steiner)', () => {
    check('ceph', 'snmp', [[26.9, 'Low angle / horizontal grower', 'low'], [27, undefined, 'normal'], [37, undefined, 'normal'], [37.1, 'High angle / vertical grower', 'high']]);
  });
  it('lower anterior face height 55 ± 2 %', () => {
    check('ceph', 'lafh', [[52.9, 'Decreased lower face height', 'low'], [53, undefined, 'normal'], [57, undefined, 'normal'], [57.1, 'Increased lower face height', 'high']]);
  });
  it('U1–SN 103 ± 6', () => {
    check('ceph', 'u1sn', [[96.9, 'Retroclined upper incisors', 'low'], [97, undefined, 'normal'], [109, undefined, 'normal'], [109.1, 'Proclined upper incisors', 'high']]);
  });
  it('IMPA 90 ± 5 (Tweed)', () => {
    check('ceph', 'impa', [[84.9, 'Retroclined lower incisors', 'low'], [85, undefined, 'normal'], [95, undefined, 'normal'], [95.1, 'Proclined lower incisors', 'high']]);
  });
  it('interincisal angle 131 ± 6', () => {
    check('ceph', 'interincisal', [[124.9, 'Acute: proclined incisors', 'low'], [125, undefined, 'normal'], [137, undefined, 'normal'], [137.1, 'Obtuse: upright incisors', 'high']]);
  });
  it('nasolabial angle 102 ± 8 (Legan & Burstone)', () => {
    check('ceph', 'nla', [[93.9, 'Acute nasolabial angle', 'low'], [94, undefined, 'normal'], [110, undefined, 'normal'], [110.1, 'Obtuse nasolabial angle', 'high']]);
  });
  it('E-line: upper lip −4 ± 2, lower lip −2 ± 2 (Ricketts)', () => {
    check('ceph', 'eUpper', [[-6.1, 'Retrusive upper lip', 'low'], [-6, undefined, 'normal'], [-2, undefined, 'normal'], [-1.9, 'Protrusive upper lip', 'high']]);
    check('ceph', 'eLower', [[-4.1, 'Retrusive lower lip', 'low'], [-4, undefined, 'normal'], [0, undefined, 'normal'], [0.1, 'Protrusive lower lip', 'high']]);
  });
  it('works ANB out from SNA and SNB when it is left empty', () => {
    const r = interpret(CEPH_SCHEMA, { sna: 86, snb: 80 });
    expect(r.fields.anb).toMatchObject({ value: 6, derived: true, status: 'high' });
    expect(r.headline?.en).toBe('Skeletal Class II');
    const both = interpret(CEPH_SCHEMA, { sna: 86, snb: 80, fma: 31, snmp: 40 });
    expect(both.headline?.en).toBe('Skeletal Class II · High angle / vertical grower');
  });
});

describe('orthodontic analysis: each threshold, both sides', () => {
  it('overjet: IOTN limits at 3.5, 6 and 9 mm; edge-to-edge and reverse below 1 and 0', () => {
    check('orthoAnalysis', 'overjet', [
      [-0.5, 'Reverse overjet (anterior crossbite)', 'flag'],
      [0, 'Edge-to-edge incisors', 'low'],
      [0.9, 'Edge-to-edge incisors', 'low'],
      [1, 'Normal overjet', 'normal'],
      [3.5, 'Normal overjet', 'normal'],
      [3.6, 'Increased overjet', 'high'],
      [6, 'Increased overjet', 'high'],
      [6.1, 'Markedly increased overjet (more than 6 mm)', 'flag'],
      [9, 'Markedly increased overjet (more than 6 mm)', 'flag'],
      [9.1, 'Severely increased overjet (more than 9 mm)', 'flag'],
    ]);
  });
  it('a flagged number still says which way it is off', () => {
    expect(read('orthoAnalysis', 'overjet', 7)).toMatchObject({ status: 'flag', direction: 'high', severity: 'marked' });
    expect(read('orthoAnalysis', 'overjet', -1)).toMatchObject({ status: 'flag', direction: 'low' });
    expect(read('orthoAnalysis', 'crowdingU', 9).direction).toBeUndefined(); // no norm: just a flag
    expect(read('orthoAnalysis', 'overjet', 2).direction).toBeUndefined();
  });
  it('overbite (mm): open below 0, reduced below 1, increased above 4, severe above 6', () => {
    check('orthoAnalysis', 'overbite', [
      [-0.5, 'Anterior open bite', 'flag'],
      [0, 'Reduced overbite / edge-to-edge', 'low'],
      [0.9, 'Reduced overbite / edge-to-edge', 'low'],
      [1, 'Normal overbite', 'normal'],
      [4, 'Normal overbite', 'normal'],
      [4.1, 'Increased overbite (deep bite)', 'high'],
      [6, 'Increased overbite (deep bite)', 'high'],
      [6.1, 'Severely increased overbite (more than 6 mm)', 'flag'],
    ]);
  });
  it('overbite (%): normal 20 % to 40 %', () => {
    check('orthoAnalysis', 'overbitePct', [[-5, 'Anterior open bite', 'flag'], [0, 'Reduced overbite', 'low'], [19, 'Reduced overbite', 'low'], [20, 'Normal overbite', 'normal'], [40, 'Normal overbite', 'normal'], [41, 'Increased overbite (deep bite)', 'high']]);
  });
  it('crowding and spacing per arch: 1, 4 and 8 mm, and the same below zero', () => {
    for (const key of ['crowdingU', 'crowdingL']) {
      check('orthoAnalysis', key, [
        [-5, 'Marked spacing', 'flag'],
        [-4, 'Marked spacing', 'flag'],
        [-3.9, 'Spacing', 'low'],
        [-1, 'Spacing', 'low'],
        [-0.9, 'Well aligned', 'normal'],
        [0, 'Well aligned', 'normal'],
        [0.9, 'Well aligned', 'normal'],
        [1, 'Mild crowding', 'high'],
        [3.9, 'Mild crowding', 'high'],
        [4, 'Moderate crowding', 'high'],
        [7.9, 'Moderate crowding', 'high'],
        [8, 'Severe crowding', 'flag'],
      ]);
    }
  });
  it('midlines: 2 mm is acceptable, more is a shift', () => {
    for (const key of ['midlineU', 'midlineL']) check('orthoAnalysis', key, [[0, 'Midline acceptable (2 mm or less)', 'normal'], [2, 'Midline acceptable (2 mm or less)', 'normal'], [2.1, 'Midline shift', 'high']]);
  });
  it('curve of Spee: up to 2 mm usual, above 2 deep, above 4 markedly deep', () => {
    check('orthoAnalysis', 'spee', [[0, 'Curve of Spee within the usual range', 'normal'], [2, 'Curve of Spee within the usual range', 'normal'], [2.1, 'Deep curve of Spee', 'high'], [4, 'Deep curve of Spee', 'high'], [4.1, 'Markedly deep curve of Spee', 'flag']]);
  });
  it('Bolton anterior 77.2 ± 1.65 and overall 91.3 ± 1.91', () => {
    check('orthoAnalysis', 'boltonAnterior', [[75.5, 'Upper tooth-size excess (anterior)', 'low'], [75.6, undefined, 'normal'], [78.8, undefined, 'normal'], [78.9, 'Lower tooth-size excess (anterior)', 'high']]);
    check('orthoAnalysis', 'boltonOverall', [[89.3, 'Upper tooth-size excess (overall)', 'low'], [89.4, undefined, 'normal'], [93.2, undefined, 'normal'], [93.3, 'Lower tooth-size excess (overall)', 'high']]);
    // beyond 2 SD is marked
    expect(read('orthoAnalysis', 'boltonAnterior', 80.5).severity).toBe('mild');
    expect(read('orthoAnalysis', 'boltonAnterior', 80.6).severity).toBe('marked');
  });
  it('molar and canine relationships: Class I is expected, everything else is flagged', () => {
    for (const key of ['molarR', 'molarL', 'canineR', 'canineL']) {
      expect(read('orthoAnalysis', key, 'I').status).toBe('normal');
      for (const v of ['II', 'II-half', 'III', 'III-half']) expect(read('orthoAnalysis', key, v).status, `${key} ${v}`).toBe('flag');
    }
    expect(read('orthoAnalysis', 'molarR', 'II-half').display.en).toBe('Class II, half unit');
  });
  it('open bite and habits are flagged', () => {
    expect(read('orthoAnalysis', 'openBite', 'none').status).toBe('normal');
    expect(read('orthoAnalysis', 'openBite', 'anterior').status).toBe('flag');
    expect(read('orthoAnalysis', 'habits', ['digit', 'tongue']).display.en).toBe('Digit sucking, Tongue thrust');
    expect(read('orthoAnalysis', 'habits', ['digit']).status).toBe('flag');
  });
});

describe('crossbite reading', () => {
  it('tells anterior from posterior and one side from both', () => {
    expect(crossbiteReading([])).toBeUndefined();
    expect(crossbiteReading(['11', '21'])?.label?.en).toBe('Anterior crossbite');
    expect(crossbiteReading(['13'])?.label?.en).toBe('Anterior crossbite');
    expect(crossbiteReading(['16'])?.label?.en).toBe('Unilateral posterior crossbite');
    expect(crossbiteReading(['16', '46'])?.label?.en).toBe('Unilateral posterior crossbite'); // both right side
    expect(crossbiteReading(['26', '36'])?.label?.en).toBe('Unilateral posterior crossbite'); // both left side
    expect(crossbiteReading(['16', '26'])?.label?.en).toBe('Bilateral posterior crossbite');
    expect(crossbiteReading(['14', '24'])?.label?.en).toBe('Bilateral posterior crossbite'); // premolars count as posterior
    expect(crossbiteReading(['11', '16'])?.label?.en).toBe('Anterior crossbite + Unilateral posterior crossbite');
    expect(crossbiteReading(['55', '65'])?.label?.en).toBe('Bilateral posterior crossbite');
    expect(crossbiteReading(['16'])?.tone).toBe('flag');
  });
  it('is read through the widget: a tooth list gives a flagged row and chips', () => {
    const r = interpret(ORTHO_SCHEMA, { crossbite: ['16', '26'] });
    expect(r.fields.crossbite).toMatchObject({ status: 'flag', display: { en: '16, 26' } });
    expect(suggestions(ORTHO_SCHEMA, { crossbite: ['16', '26'] }).map((s) => s.text)).toEqual(['Crossbite', 'Posterior crossbite']);
  });
});

describe('suggestions land in the ortho problem list, plan and findings', () => {
  const ortho = getSpecialty('ortho');
  const aligner = getSpecialty('aligner');

  it('maps a ceph reading to the Skeletal column and the Class II finding', () => {
    const c = blankCase(ortho);
    const s = suggestions(CEPH_SCHEMA, { sna: 86, snb: 79, fma: 31, nla: 90 }, 'ortho');
    const placed = s.map((x) => [x.text, placementOf(c, ortho, x)?.where || (x.target === 'findings' ? 'findings' : null)]);
    expect(placed).toEqual(expect.arrayContaining([
      ['Maxillary prognathism', 'Skeletal'],
      ['Class II skeletal', 'Skeletal'],
      ['Class II', 'findings'],
      ['Increased FMA', 'Skeletal'],
      ['Acute nasolabial angle', 'Soft tissue'],
    ]));
    expect(placementOf(c, ortho, s.find((x) => x.text === 'Class II skeletal')!)).toMatchObject({ kind: 'problem', field: 'ortho|problem.1', present: false });
  });

  it('puts severe crowding into the Extractions plan row, and every dental chip into the Dental column', () => {
    const c = blankCase(ortho);
    const s = suggestions(ORTHO_SCHEMA, { crowdingU: 9, overjet: 7, crossbite: ['16'], habits: ['digit', 'tongue', 'mouth', 'bruxism'], midlineU: 3 }, 'ortho');
    const plan = s.find((x) => x.target === 'plan')!;
    expect(plan.text).toBe('Therapeutic extraction');
    expect(placementOf(c, ortho, plan)).toMatchObject({ kind: 'plan', where: 'Extractions', present: false });
    expect(s.find((x) => x.text === 'Digit-sucking habit')).toBeTruthy();
    expect(placementOf(c, ortho, s.find((x) => x.text === 'Digit-sucking habit')!)?.where).toBe('Pathology');
    expect(placementOf(c, ortho, s.find((x) => x.text === 'Upper crowding')!)?.where).toBe('Dental');
    expect(s.find((x) => x.text === 'Increased OJ')).toMatchObject({ target: 'findings', flag: true });
  });

  it('every chip any reading can suggest has a place in the ortho specialty (or is findings)', () => {
    const c = blankCase(ortho);
    const lost: string[] = [];
    const sweep = (w: keyof typeof SCHEMAS, sections: readonly { fields: readonly Field[] }[]) => {
      for (const f of sections.flatMap((s) => s.fields)) {
        const values: unknown[] =
          f.kind === 'number' || f.kind === 'computed' ? [f.min, f.max, (f.min + f.max) / 2, ...Array.from({ length: 60 }, (_, i) => f.min + ((f.max - f.min) * i) / 59)] : f.kind === 'select' ? f.options.map((o) => (f.multi ? [o.value] : o.value)) : [];
        for (const v of values) {
          for (const s of suggestions(SCHEMAS[w], { [f.key]: v }, 'ortho')) {
            if (s.target !== 'findings' && !placementOf(c, ortho, s)) lost.push(`${w}.${f.key}: ${s.id}`);
          }
        }
      }
    };
    sweep('ceph', CEPH_SECTIONS);
    sweep('orthoAnalysis', ORTHO_SECTIONS);
    expect([...new Set(lost)]).toEqual([]);
  });

  it('the aligner specialty (bite analysis only) gets its Dental and Skeletal chips; soft-tissue chips find “Esthetic”', () => {
    const c = blankCase(aligner);
    const s = suggestions(ORTHO_SCHEMA, { crowdingU: 5, molarR: 'II' }, 'aligner');
    expect(s.map((x) => placementOf(c, aligner, x)?.where).filter(Boolean)).toEqual(['Dental', 'Dental']);
    const nla = suggestions(CEPH_SCHEMA, { nla: 80 }, 'aligner');
    expect(placementOf(c, aligner, nla[0])?.where).toBe('Esthetic');
  });

  it('a chip is not offered where the specialty has no such column', () => {
    const c = blankCase(getSpecialty('endo'));
    const s = suggestions(CEPH_SCHEMA, { sna: 86, snb: 79 }, 'endo');
    expect(placementOf(c, getSpecialty('endo'), s.find((x) => x.text === 'Class II skeletal')!)).toBeNull();
  });

  it('knows a chip is already in the case', () => {
    const c = blankCase(ortho);
    c.problem['1'] = [{ text: 'class ii skeletal', hl: false }];
    c.findings = [{ text: 'Class II', flag: false }];
    const s = suggestions(CEPH_SCHEMA, { sna: 86, snb: 79 }, 'ortho');
    expect(placementOf(c, ortho, s.find((x) => x.text === 'Class II skeletal')!)?.present).toBe(true);
    expect(placementOf(c, ortho, s.find((x) => x.text === 'Class II')!)?.present).toBe(true);
    expect(placementOf(c, ortho, s.find((x) => x.text === 'Maxillary prognathism')!)?.present).toBe(false);
  });
});

describe('wording is complete', () => {
  it('every field, band and option has English and Arabic text', () => {
    for (const f of ([...CEPH_SECTIONS, ...ORTHO_SECTIONS] as readonly { fields: readonly Field[] }[]).flatMap((s) => s.fields)) {
      expect(f.label.en && f.label.ar, f.key).toBeTruthy();
      if ('bands' in f) for (const b of f.bands ?? []) expect(b.label.en && b.label.ar, `${f.key}: ${b.label.en}`).toBeTruthy();
      if (f.kind === 'select') for (const o of f.options) expect(o.label.en && o.label.ar, `${f.key}: ${o.value}`).toBeTruthy();
    }
  });

  it('every measure has a named source and appears in the review list', () => {
    expect(CLINICAL_NORMS.length).toBeGreaterThanOrEqual(26);
    for (const r of CLINICAL_NORMS) expect(r.source, r.key).toBeTruthy();
    expect(new Set(CLINICAL_NORMS.map((r) => `${r.widget}.${r.key}`)).size).toBe(CLINICAL_NORMS.length);
  });
});

describe('docs/clinical-norms.md', () => {
  const file = join(__dirname, '../../../../../../docs/clinical-norms.md');

  it('is exactly what the tool files say (run with UPDATE_NORMS_DOC=1 to rewrite it after changing a norm)', () => {
    const expected = renderNormsMarkdown();
    if (process.env.UPDATE_NORMS_DOC === '1') writeFileSync(file, expected, 'utf8');
    expect(existsSync(file), 'docs/clinical-norms.md is missing: run the tests with UPDATE_NORMS_DOC=1').toBe(true);
    expect(readFileSync(file, 'utf8').replace(/\r\n/g, '\n')).toBe(expected);
  });

  it('asks for sign-off and lists every measure', () => {
    const doc = renderNormsMarkdown();
    expect(doc).toContain('NOT YET SIGNED OFF');
    for (const r of CLINICAL_NORMS) expect(doc, r.key).toContain(r.measure);
  });
});
