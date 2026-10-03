import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { placementOf } from '../suggest';
import { interpret, parseWidgetData, suggestions, type GroupReading } from '../schema';
import { implantPages } from '../repeatPages';
import { cariesReview, CARIES_RECORD_SCHEMA } from './cariesRecord.tool';

const lesion = (values: Record<string, unknown>): GroupReading => interpret(CARIES_RECORD_SCHEMA, { teeth: [{ id: 'a', tooth: ['36'], ...values }] }).groups.teeth[0];
const chips = (values: Record<string, unknown>) => suggestions(CARIES_RECORD_SCHEMA, { teeth: [{ id: 'a', tooth: ['36'], ...values }] }, 'resto').map((s) => `${s.target}|${s.hint.join('/')}|${s.text}`);

describe('caries record: ICDAS code with the merged stage beside it', () => {
  it('writes the merged ICCMS stage next to every code: sound, initial 1–2, moderate 3–4, extensive 5–6', () => {
    const labels = Object.fromEntries(['0', '1', '2', '3', '4', '5', '6'].map((c) => [c, lesion({ icdas: c }).fields.icdas.display.en]));
    expect(labels['0']).toBe('0: sound surface');
    expect(labels['1']).toMatch(/\(initial\)$/);
    expect(labels['2']).toMatch(/\(initial\)$/);
    expect(labels['3']).toMatch(/\(moderate\)$/);
    expect(labels['4']).toMatch(/\(moderate\)$/);
    expect(labels['5']).toMatch(/\(extensive\)$/);
    expect(labels['6']).toMatch(/\(extensive\)$/);
    expect(labels['5']).toContain('less than half');
    expect(labels['6']).toContain('at least half');
    expect(lesion({ icdas: '4' }).fields.icdas.display.ar).toContain('(متوسط)');
    expect(lesion({ icdas: '6' }).fields.icdas.display.ar).toContain('(واسع)');
    expect(lesion({ icdas: '1' }).fields.icdas.display.ar).toContain('(مبدئي)');
  });

  it('flags codes 3 to 6, active lesions and deeper radiolucencies; sound and arrested are normal', () => {
    for (const c of ['3', '4', '5', '6']) expect(lesion({ icdas: c }).fields.icdas.status, c).toBe('flag');
    for (const c of ['1', '2']) expect(lesion({ icdas: c }).fields.icdas.status, c).toBe('none');
    expect(lesion({ icdas: '0' }).fields.icdas.status).toBe('normal');
    expect(lesion({ activity: 'active' }).fields.activity.status).toBe('flag');
    expect(lesion({ activity: 'arrested' }).fields.activity.status).toBe('normal');
    expect(['E1', 'E2', 'D1'].map((d) => lesion({ depth: d }).fields.depth.status)).toEqual(['none', 'none', 'none']);
    expect(['D2', 'D3', 'pulp'].map((d) => lesion({ depth: d }).fields.depth.status)).toEqual(['flag', 'flag', 'flag']);
  });

  it('keeps every surface chosen, in the order of the form', () => {
    const r = lesion({ surfaces: ['D', 'O', 'M'] });
    expect(r.fields.surfaces.display.en).toBe('Distal (D), Occlusal / incisal (O, I), Mesial (M)');
    expect(parseWidgetData(CARIES_RECORD_SCHEMA, { teeth: [{ id: 'a', surfaces: ['M', 'X'] }] }).teeth).toEqual([{ id: 'a', surfaces: ['M'], _flagged: { surfaces: ['X'] } }]);
  });

  it('radiographic depth: E1, E2, D1, D2, D3 and into the pulp, with the ICCMS scores they map to', () => {
    expect(['E1', 'E2', 'D1', 'D2', 'D3', 'pulp'].map((d) => lesion({ depth: d }).fields.depth.display.en)).toEqual([
      'E1: outer half of the enamel',
      'E2: inner half of the enamel',
      'D1: outer third of the dentine',
      'D2: middle third of the dentine',
      'D3: inner third of the dentine',
      'Into the pulp',
    ]);
  });

  it('pulp status uses the AAE terms', () => {
    expect(['normal', 'reversible', 'sip', 'aip', 'necrosis'].map((p) => lesion({ pulp: p }).fields.pulp.display.en)).toEqual(['Normal pulp', 'Reversible pulpitis', 'Symptomatic irreversible pulpitis', 'Asymptomatic irreversible pulpitis', 'Pulp necrosis']);
  });
});

describe('caries record: chips and prompts', () => {
  it('a lesion that needs more than watching (ICDAS 3 or more, or dentine on the radiograph) gives the caries chips of its surfaces', () => {
    expect(chips({ icdas: '3', surfaces: ['O'] })).toEqual(['problem|Caries / defects|Occlusal caries', 'findings||Occlusal caries']);
    expect(chips({ icdas: '5', surfaces: ['M', 'D'] })).toEqual(['problem|Caries / defects|Proximal caries', 'findings||Proximal caries']);
    // a buccal or lingual surface is not necessarily cervical: no “Cervical caries” chip is guessed, a quiet prompt says so
    expect(chips({ icdas: '4', surfaces: ['B'] })).toEqual([]);
    expect(chips({ icdas: '4', surfaces: ['L'] })).toEqual([]);
    expect(chips({ icdas: '4', surfaces: ['B', 'O'] })).toEqual(['problem|Caries / defects|Occlusal caries', 'findings||Occlusal caries']);
    expect(cariesReview({ tooth: ['16'], icdas: '4', activity: 'active', surfaces: ['B'] }).map((n) => n.key)).toEqual(['cervical']);
    expect(cariesReview({ tooth: ['16'], icdas: '2', activity: 'active', surfaces: ['B'] }).map((n) => n.key)).toEqual([]);
    expect(chips({ icdas: '6', surfaces: ['root'] })).toContain('problem|Caries / defects|Root caries');
    expect(chips({ depth: 'D2', surfaces: ['M'] })).toContain('problem|Caries / defects|Proximal caries');
    // D1 (outer third of the dentine) is RA3, the ICCMS INITIAL stage: no operative-care chip
    expect(chips({ depth: 'D1', surfaces: ['M'] })).toEqual([]);
    expect(chips({ depth: 'pulp', surfaces: ['O'] })).toEqual(expect.arrayContaining(['problem|Caries / defects|Occlusal caries', 'problem|Clinical findings|Deep lesion near pulp']));
    expect(chips({ depth: 'D3', surfaces: ['M'] })).toContain('problem|Clinical findings|Deep lesion near pulp');
    // initial lesions and enamel-only radiolucencies are managed without drilling: no chip
    expect(chips({ icdas: '2', surfaces: ['O'] })).toEqual([]);
    expect(chips({ icdas: '1', depth: 'E2', surfaces: ['M'] })).toEqual([]);
    expect(chips({ icdas: '3' })).toEqual([]); // no surface: nothing to say
  });

  it('planned material gives the restoration chips the specialty uses', () => {
    expect(chips({ material: 'composite' })).toEqual(['plan|Restoration type|Direct composite']);
    expect(chips({ material: 'rmgic' })).toEqual(['plan|Material|RMGIC']);
    expect(chips({ material: 'inlay' })).toEqual(['plan|Restoration type|Inlay']);
    expect(chips({ pulp: 'reversible' })).toEqual(['problem|Clinical findings|Sensitivity to cold']);
  });

  it('every chip lands in the restorative specialty', () => {
    const resto = getSpecialty('resto');
    const c = blankCase(resto);
    const all = suggestions(
      CARIES_RECORD_SCHEMA,
      { teeth: [{ id: 'a', tooth: ['36'], icdas: '5', surfaces: ['O', 'M', 'B', 'root'], depth: 'D3', pulp: 'reversible', material: 'composite' }, { id: 'b', tooth: ['16'], material: 'rmgic' }, { id: 'c', tooth: ['26'], material: 'inlay' }, { id: 'd', tooth: ['27'], material: 'amalgam' }, { id: 'e', tooth: ['28'], material: 'bulkFill' }, { id: 'f', tooth: ['38'], material: 'gic' }, { id: 'g', tooth: ['37'], material: 'onlay' }] },
      'resto',
    );
    expect(all.length).toBeGreaterThan(8);
    for (const s of all) if (s.target !== 'findings') expect(placementOf(c, resto, s), s.text).not.toBeNull();
  });

  it('quiet prompts: no surface, no activity; they are never written on a slide', () => {
    expect(cariesReview({ tooth: ['36'] }).map((n) => n.key)).toEqual(['surfaces']);
    expect(cariesReview({ tooth: ['36'], surfaces: ['O'], icdas: '3' }).map((n) => n.key)).toEqual(['activity', 'chips']);
    expect(cariesReview({ tooth: ['36'], surfaces: ['O'], icdas: '3', activity: 'active' }).map((n) => n.key)).toEqual(['chips']);
    expect(cariesReview({ tooth: ['36'], surfaces: ['O'], icdas: '0' })).toEqual([]);
    expect(cariesReview({}).length).toBe(0);
    const pages = implantPages(CARIES_RECORD_SCHEMA, { teeth: [{ id: 'a', tooth: ['36'], icdas: '3' }] }, 'en');
    expect(JSON.stringify(pages)).not.toContain('No surface chosen');
  });
});

describe('caries record: one slide per tooth', () => {
  const data = { teeth: [{ id: 'a', tooth: ['36'], surfaces: ['O', 'D'], icdas: '4', activity: 'active', depth: 'D2', pulp: 'normal', management: 'restore', material: 'composite' }, { id: 'b', tooth: ['16'], surfaces: ['M'], icdas: '2' }] };

  it('makes a slide for each tooth with its own table, in English and Arabic', () => {
    const en = implantPages(CARIES_RECORD_SCHEMA, data, 'en');
    expect(en.map((p) => p.suffix)).toEqual(['Tooth 36', 'Tooth 16']);
    const rows = en[0].table.rows.map((r) => r.map((c) => (typeof c === 'string' ? c : c.text)));
    expect(rows.map((r) => r[0])).toEqual(['Surfaces', 'ICDAS code and stage', 'Lesion activity', 'Radiographic depth', 'Pulp status', 'Planned management', 'Material']);
    expect(rows[1][1]).toContain('(moderate)');
    expect(JSON.stringify(en[0].table.rows)).toContain('"flag":true');
    const ar = implantPages(CARIES_RECORD_SCHEMA, data, 'ar');
    expect(ar[0].suffix).toBe('السن 36');
    expect(ar[0].table.head[0]).toBe('القياس');
    expect(JSON.stringify(ar[0].table.rows)).toContain('(متوسط)');
  });

  it('an empty list gives no slide, junk gives no error', () => {
    expect(implantPages(CARIES_RECORD_SCHEMA, undefined, 'en')).toEqual([]);
    expect(implantPages(CARIES_RECORD_SCHEMA, { teeth: [{ id: 'a' }] }, 'en')).toEqual([]);
    expect(() => interpret(CARIES_RECORD_SCHEMA, { teeth: 'x' })).not.toThrow();
  });
});
