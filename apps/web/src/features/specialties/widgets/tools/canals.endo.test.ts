import { describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { blankCase } from '@/features/cases/repo';
import { placementOf } from '../suggest';
import { interpret, parseWidgetData, suggestions, toTable, type GroupReading } from '../schema';
import { schemaShape } from '../schemaKeys';
import { canalPages } from '../repeatPages';
import { canalReview, CANALS_SCHEMA, TOOTH_FIELDS } from './canals.tool';

const tooth = (values: Record<string, unknown>): GroupReading => interpret(CANALS_SCHEMA, { teeth: [{ id: 't', tooth: ['36'], ...values }] }).groups.teeth[0];
const dx = (r: GroupReading, key: 'pulpalDx' | 'periapicalDx' | 'outcome') => r.fields[key].proposal?.suggested?.value;
const keys = (g: Record<string, unknown>) => canalReview(g).map((n) => n.key);

describe('endo: tests with a control tooth, and the suggested diagnoses', () => {
  it('adds the new fields without moving an old one', () => {
    const shape = schemaShape(CANALS_SCHEMA).fields.teeth.children!;
    for (const k of ['tooth', 'pulpal', 'periapical', 'rubberDam', 'visits', 'restoration', 'recall', 'canals']) expect(shape[k], k).toBeTruthy();
    for (const k of ['controlTooth', 'controlResponse', 'spontaneous', 'coldTest', 'heatTest', 'eptTest', 'percussion', 'palpation', 'biteTest', 'softTissue', 'probing', 'mobility', 'paiPre', 'pulpalDx', 'periapicalDx', 'paiRecall', 'recallMonths', 'recallSymptoms', 'outcome']) {
      expect(shape[k], k).toBeTruthy();
    }
    expect(shape.pulpal.kind).toBe('select'); // the old diagnosis keys stay selects
    expect(shape.pulpalDx).toEqual({ kind: 'proposal', options: ['aip', 'initiated', 'necrosis', 'normal', 'reversible', 'sip', 'treated'] });
    expect(TOOTH_FIELDS.map((f) => f.key)).toContain('controlTooth');
  });

  it('proposes the pulpal diagnosis from the tests and the control tooth, and stores only what the dentist chooses', () => {
    const r = tooth({ coldTest: 'none', eptTest: 'none', controlTooth: ['46'], controlResponse: 'normal' });
    expect(dx(r, 'pulpalDx')).toBe('necrosis');
    expect(r.fields.pulpalDx.filled).toBe(false); // a suggestion is not a value
    expect(r.fields.pulpalDx.proposal?.suggested?.reason.en).toContain('control tooth responded normally');
    // the dentist accepts it
    const accepted = tooth({ coldTest: 'none', controlResponse: 'normal', pulpalDx: { value: 'necrosis', decision: 'accepted', suggested: 'necrosis' } });
    expect(accepted.fields.pulpalDx.filled).toBe(true);
    expect(accepted.fields.pulpalDx.display.en).toBe('Pulp necrosis');
    // or chooses another
    const over = tooth({ coldTest: 'none', controlResponse: 'normal', pulpalDx: { value: 'sip', decision: 'overridden', suggested: 'necrosis' } });
    expect(over.fields.pulpalDx.display.en).toBe('Symptomatic irreversible pulpitis');
    expect(over.fields.pulpalDx.proposal?.differs).toBe(true);
  });

  it('the control tooth that did not respond silences the suggestion and is flagged', () => {
    const r = tooth({ coldTest: 'none', controlResponse: 'none' });
    expect(dx(r, 'pulpalDx')).toBeUndefined();
    expect(r.fields.controlResponse.status).toBe('flag');
    expect(r.notes.map((n) => n.key)).toContain('controlNone');
  });

  it('proposes the periapical diagnosis and the outcome', () => {
    expect(dx(tooth({ percussion: 'tender' }), 'periapicalDx')).toBe('sap');
    expect(dx(tooth({ softTissue: 'sinus' }), 'periapicalDx')).toBe('caa');
    expect(dx(tooth({ percussion: 'normal', paiPre: '4' }), 'periapicalDx')).toBe('aap');
    expect(dx(tooth({ paiPre: '4', paiRecall: '1' }), 'outcome')).toBe('healed');
    expect(dx(tooth({ paiPre: '5', paiRecall: '3' }), 'outcome')).toBe('healing');
    expect(dx(tooth({ paiPre: '3', paiRecall: '4' }), 'outcome')).toBe('notHealed');
    expect(dx(tooth({ paiPre: '4', paiRecall: '2', recallSymptoms: 'present' }), 'outcome')).toBeUndefined();
  });

  it('old data still reads: the direct diagnosis keys are untouched and a plain string is a valid proposal value', () => {
    const old = { teeth: [{ id: 'a', tooth: ['16'], pulpal: 'necrosis', periapical: 'sap', visits: 2, canals: [{ id: 'c', name: 'MB1', wl: 20 }] }] };
    const parsed = parseWidgetData(CANALS_SCHEMA, old);
    expect((parsed.teeth as Record<string, unknown>[])[0]).toMatchObject({ pulpal: 'necrosis', periapical: 'sap', visits: 2 });
    expect(interpret(CANALS_SCHEMA, old).groups.teeth[0].fields.pulpal.display.en).toBe('Pulp necrosis');
    // a value written by a newer shape (a plain string in a proposal field) is read as the dentist's choice
    expect(interpret(CANALS_SCHEMA, { teeth: [{ id: 'a', pulpalDx: 'sip' }] }).groups.teeth[0].fields.pulpalDx.display.en).toBe('Symptomatic irreversible pulpitis');
    // a value that is not an option is kept aside, never lost
    expect(parseWidgetData(CANALS_SCHEMA, { teeth: [{ id: 'a', pulpalDx: { value: 'nonsense' }, coldTest: 'maybe' }] }).teeth).toEqual([{ id: 'a', _flagged: { pulpalDx: { value: 'nonsense' }, coldTest: 'maybe' } }]);
  });

  it('flags abnormal responses, reads probing against 3 mm and PAI at the review', () => {
    const r = tooth({ coldTest: 'lingering', eptTest: 'normal', percussion: 'tender', probing: 7, mobility: '2', paiRecall: '4', paiPre: '4' });
    expect(r.fields.coldTest.status).toBe('flag');
    expect(r.fields.eptTest.status).toBe('normal');
    expect(r.fields.percussion.status).toBe('flag');
    expect(r.fields.probing.status).toBe('flag');
    expect(r.fields.probing.direction).toBe('high');
    expect(r.fields.probing.interpretation?.en).toContain('Deeper than 3 mm');
    expect(tooth({ probing: 3 }).fields.probing.status).toBe('normal');
    expect(r.fields.mobility.status).toBe('flag');
    expect(r.fields.paiRecall.status).toBe('flag'); // disease at a review
    expect(r.fields.paiPre.status).toBe('none'); // disease before treatment is the reason for it
    expect(tooth({ paiRecall: '2' }).fields.paiRecall.status).toBe('normal');
  });

  it('quiet prompts: no control, tests that disagree, the diagnosis entered twice, symptoms at a review', () => {
    expect(keys({ tooth: ['36'], coldTest: 'normal' })).toContain('noControl');
    expect(keys({ tooth: ['36'], coldTest: 'normal', controlResponse: 'normal' })).not.toContain('noControl');
    expect(keys({ tooth: ['36'], coldTest: 'unreliable' })).not.toContain('noControl');
    expect(keys({ tooth: ['36'], coldTest: 'none', eptTest: 'normal', controlResponse: 'normal' })).toContain('testsDisagree');
    expect(keys({ tooth: ['36'], pulpal: 'sip', pulpalDx: { value: 'necrosis', decision: 'chosen' } })).toContain('dxTwice');
    expect(keys({ tooth: ['36'], pulpal: 'sip', pulpalDx: { value: 'sip', decision: 'chosen' } })).not.toContain('dxTwice');
    expect(keys({ tooth: ['36'], paiRecall: '1', recallSymptoms: 'present' })).toContain('symptoms');
    expect(canalReview({ tooth: ['36'], coldTest: 'normal' }).every((n) => n.tone === 'info')).toBe(true);
  });

  it('the confirmed diagnosis gives the endo specialty its chips', () => {
    const data = { teeth: [{ id: 't', tooth: ['36'], percussion: 'tender', softTissue: 'swelling', pulpalDx: { value: 'necrosis', decision: 'accepted', suggested: 'necrosis' }, periapicalDx: { value: 'sap', decision: 'chosen' } }] };
    const s = suggestions(CANALS_SCHEMA, data, 'endo');
    const text = s.map((x) => `${x.target}|${x.hint.join('/')}|${x.text}`);
    expect(text).toEqual(expect.arrayContaining(['problem|Pulpal diagnosis|Pulp necrosis', 'problem|Periapical diagnosis|Symptomatic apical periodontitis', 'problem|Clinical / Radiographic|Tender to percussion', 'problem|Clinical / Radiographic|Swelling']));
    // a suggestion that was not confirmed gives no chip
    expect(suggestions(CANALS_SCHEMA, { teeth: [{ id: 't', coldTest: 'none', controlResponse: 'normal' }] }, 'endo').map((x) => x.text)).not.toContain('Pulp necrosis');
    // and each chip lands in a real column of the endo specialty
    const endo = getSpecialty('endo');
    const c = blankCase(endo);
    for (const chip of s) expect(placementOf(c, endo, chip), chip.text).not.toBeNull();
  });
});

describe('endo: the slides', () => {
  const data = {
    teeth: [
      {
        id: 't',
        tooth: ['36'],
        pulpal: 'necrosis',
        controlTooth: ['46'],
        controlResponse: 'normal',
        coldTest: 'none',
        eptTest: 'none',
        percussion: 'tender',
        probing: 4,
        paiPre: '4',
        pulpalDx: { value: 'necrosis', decision: 'accepted', suggested: 'necrosis' },
        periapicalDx: { value: 'sap', decision: 'chosen' },
        paiRecall: '2',
        recallMonths: 12,
        outcome: { value: 'healed', decision: 'accepted', suggested: 'healed' },
        canals: [{ id: 'c1', name: 'MB', wl: 20 }],
      },
    ],
  };

  it('a tooth gets its canal slide, a tests-and-diagnosis slide and a follow-up slide, in both languages', () => {
    const pages = canalPages(CANALS_SCHEMA, data, 'en');
    expect(pages.map((p) => p.suffix)).toEqual(['Tooth 36', 'Tooth 36: tests and diagnosis', 'Tooth 36: radiographic follow-up']);
    const tests = pages[1].table.rows.map((r) => r.map((c) => (typeof c === 'string' ? c : c.text)));
    const find = (label: string) => tests.find((r) => r[0] === label)!;
    expect(find('Control tooth (a healthy tooth of the same type)')[1]).toBe('46');
    expect(find('Cold test')[1]).toBe('No response');
    expect(find('Percussion')[1]).toBe('Tender');
    expect(find('Deepest probing depth around the tooth')[1]).toBe('4 mm');
    expect(find('Pulpal diagnosis (suggested from the tests)')[1]).toBe('Pulp necrosis');
    expect(find('Periapical diagnosis (suggested from the findings)')[1]).toBe('Symptomatic apical periodontitis');
    expect(JSON.stringify(pages[1].table.rows)).toContain('"flag":true');
    const follow = pages[2].table.rows.map((r) => r.map((c) => (typeof c === 'string' ? c : c.text)));
    expect(follow.find((r) => r[0] === 'Outcome at the review')![1]).toBe('Healed');
    expect(follow.find((r) => r[0] === 'Months since treatment at this review')![1]).toBe('12 months');
    // the tooth line prints the confirmed diagnosis under the old names, once
    expect(pages[0].note).toBe('Pulpal diagnosis: Pulp necrosis  ·  Periapical diagnosis: Symptomatic apical periodontitis');
    const ar = canalPages(CANALS_SCHEMA, data, 'ar');
    expect(ar[1].suffix).toContain('الاختبارات والتشخيص');
    expect(ar[1].table.head[0]).toBe('القياس');
    expect(JSON.stringify(ar[1].table.rows)).toContain('لا استجابة');
  });

  it('only the tests that were filled appear; a tooth with tests but no canal still gets its slides; suggestions are never printed', () => {
    const only = { teeth: [{ id: 't', tooth: ['16'], percussion: 'normal' }] };
    const pages = canalPages(CANALS_SCHEMA, only, 'en');
    expect(pages.map((p) => p.suffix)).toEqual(['Tooth 16: tests and diagnosis']);
    expect(pages[0].table.rows).toHaveLength(1);
    // a suggestion alone (nothing confirmed) is not printed
    const sug = canalPages(CANALS_SCHEMA, { teeth: [{ id: 't', tooth: ['16'], coldTest: 'none', controlResponse: 'normal' }] }, 'en');
    expect(JSON.stringify(sug)).not.toContain('necrosis');
    // the whole-widget table (used when a slide has no pages) still reads
    expect(toTable(CANALS_SCHEMA, data, 'en').rows.length).toBeGreaterThan(10);
  });
});
