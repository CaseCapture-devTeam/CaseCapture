import { describe, expect, it } from 'vitest';
import { interpret, parseWidgetData, suggestions, toTable } from '../schema';
import { schemaShape } from '../schemaKeys';
import { canalPages } from '../repeatPages';
import { describeSections } from '../normsKit';
import { readContextFor } from '../registry';
import { CANALS_SCHEMA, TOOTH_FIELDS } from './canals.tool';

describe('endo: one diagnosis control; the first version’s keys are hidden but kept', () => {
  const old = { teeth: [{ id: 'a', tooth: ['16'], pulpal: 'necrosis', periapical: 'sap', canals: [{ id: 'c', name: 'MB1', wl: 20 }] }] };

  it('the old keys stay in the schema (as hidden selects) and in storage, nothing is rewritten', () => {
    const shape = schemaShape(CANALS_SCHEMA).fields.teeth.children!;
    expect(shape.pulpal.kind).toBe('select');
    expect(shape.periapical.kind).toBe('select');
    const g = interpret(CANALS_SCHEMA, old).groups.teeth[0];
    expect(g.fields.pulpal.hidden).toBe(true);
    expect(g.fields.periapical.hidden).toBe(true);
    expect(g.fields.pulpalDx.hidden).toBeUndefined();
    expect((parseWidgetData(CANALS_SCHEMA, old).teeth as Record<string, unknown>[])[0]).toMatchObject({ pulpal: 'necrosis', periapical: 'sap' });
  });

  it('an old case shows its diagnosis in the new control as the dentist’s own choice, with the same chips and the same slide', () => {
    const g = interpret(CANALS_SCHEMA, old).groups.teeth[0];
    expect(g.fields.pulpalDx.display.en).toBe('Pulp necrosis');
    expect(g.fields.pulpalDx.proposal?.decision).toBe('chosen');
    expect(g.fields.periapicalDx.display.en).toBe('Symptomatic apical periodontitis');
    expect(suggestions(CANALS_SCHEMA, old, 'endo').map((x) => x.text)).toEqual(expect.arrayContaining(['Pulp necrosis', 'Symptomatic apical periodontitis']));
    const pages = canalPages(CANALS_SCHEMA, old, 'en');
    expect(pages.map((p) => p.suffix)).toEqual(['Tooth 16']);
    expect(pages[0].note).toBe('Pulpal diagnosis: Pulp necrosis  ·  Periapical diagnosis: Symptomatic apical periodontitis');
    // the whole-widget table prints each diagnosis once
    const rows = toTable(CANALS_SCHEMA, old, 'en').rows.map((r) => r.map((c) => (typeof c === 'string' ? c : c.text)));
    expect(rows.filter((r) => r[0] === 'Pulpal diagnosis').map((r) => r[1])).toEqual(['Pulp necrosis']);
    expect(rows.filter((r) => r[0] === 'Periapical diagnosis')).toHaveLength(1);
  });

  it('a diagnosis the dentist sets in the new control wins; the old value is kept, and no “entered twice” prompt appears', () => {
    const mixed = { teeth: [{ id: 'a', tooth: ['16'], pulpal: 'sip', pulpalDx: { value: 'necrosis', decision: 'chosen' } }] };
    const g = interpret(CANALS_SCHEMA, mixed).groups.teeth[0];
    expect(g.fields.pulpalDx.display.en).toBe('Pulp necrosis');
    expect(g.notes.map((n) => n.key)).not.toContain('dxTwice');
    expect((parseWidgetData(CANALS_SCHEMA, mixed).teeth as Record<string, unknown>[])[0].pulpal).toBe('sip');
  });

  it('the review document lists each diagnosis once', () => {
    const labels = describeSections('canals', [{ fields: TOOTH_FIELDS }]).map((r) => r.measure);
    expect(labels.filter((m) => m === 'Pulpal diagnosis')).toHaveLength(1);
    expect(labels.filter((m) => m === 'Periapical diagnosis')).toHaveLength(1);
  });
});

describe('endo: a tooth the tooth chart marks as root canal treated is not proposed as necrotic', () => {
  const group = { id: 'a', tooth: ['36'], coldTest: 'none', eptTest: 'none', controlResponse: 'normal', softTissue: 'swelling', percussion: 'normal', paiPre: '4' };
  const withChart = (status: string[]) => readContextFor({ patient: {}, widgets: { teeth: { teeth: { '36': { status } } } } } as never);

  it('through the real schema and the case’s tooth chart: previously treated, and no “asymptomatic” beside a swelling', () => {
    const treated = interpret(CANALS_SCHEMA, { teeth: [group] }, withChart(['rct'])).groups.teeth[0].fields;
    expect(treated.pulpalDx.proposal?.suggested?.value).toBe('treated');
    expect(treated.pulpalDx.proposal?.suggested?.reason.en).toContain('root canal treated');
    expect(treated.periapicalDx.proposal?.suggested).toBeUndefined();
    const untreated = interpret(CANALS_SCHEMA, { teeth: [group] }, withChart(['caries'])).groups.teeth[0].fields;
    expect(untreated.pulpalDx.proposal?.suggested?.value).toBe('necrosis');
    const noChart = interpret(CANALS_SCHEMA, { teeth: [group] }).groups.teeth[0].fields;
    expect(noChart.pulpalDx.proposal?.suggested?.value).toBe('necrosis');
  });
});
