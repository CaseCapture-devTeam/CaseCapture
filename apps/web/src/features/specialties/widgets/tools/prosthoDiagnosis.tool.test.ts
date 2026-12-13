import { describe, expect, it } from 'vitest';
import type { DeckContext } from '@/features/export/context';
import { widgetPages, widgetTable } from '../slides';
import { readContextFor, toolOf } from '../registry';
import { interpret, parseWidgetData, toTable, type FieldResult } from '../schema';
import { ARCH_ORDER } from '../teeth/numbering';
import { PDI_BONE_HEIGHT, PDI_DISCLAIMER, PROSTHO_CONFIRM, PROSTHO_SCHEMA, kennedyOf, missingTeeth, pdiBoneClass, pdiWorst } from './prosthoDiagnosis.tool';
import { parseToothChart } from '../teeth/model';

const UPPER = ARCH_ORDER.permanent.upper;
const LOWER = ARCH_ORDER.permanent.lower;
const kennedy = (arch: readonly string[], missing: string[], counted: string[] = []) => {
  const r = kennedyOf(arch, new Set(missing), new Set(counted));
  return `${r.state === 'class' ? r.cls : r.state}${r.state === 'class' ? `/${r.modifications}` : ''}`;
};

describe('Kennedy class from the missing teeth (Applegate rules)', () => {
  it('Class I: free ends on both sides, and its modifications', () => {
    expect(kennedy(LOWER, ['36', '37', '46', '47'])).toBe('I/0');
    expect(kennedy(LOWER, ['36', '37', '46', '47', '41'])).toBe('I/1');
    expect(kennedy(UPPER, ['16', '17', '26', '27', '14', '23'])).toBe('I/2');
  });

  it('Class II: a free end on one side, and its modifications', () => {
    expect(kennedy(LOWER, ['36', '37'])).toBe('II/0');
    expect(kennedy(LOWER, ['36', '37', '45'])).toBe('II/1');
    expect(kennedy(LOWER, ['46', '47', '35', '33'])).toBe('II/2');
  });

  it('Class III: an area with teeth on both sides, and its modifications', () => {
    expect(kennedy(LOWER, ['46'])).toBe('III/0');
    expect(kennedy(LOWER, ['46', '35'])).toBe('III/1');
    expect(kennedy(UPPER, ['14', '15', '24'])).toBe('III/1');
  });

  it('Class IV: one area across the midline and nothing else (no modification)', () => {
    expect(kennedy(UPPER, ['11', '21'])).toBe('IV/0');
    expect(kennedy(UPPER, ['12', '11', '21', '22'])).toBe('IV/0');
    // an area on one side of the midline only is Class III, not IV
    expect(kennedy(UPPER, ['11', '12'])).toBe('III/0');
    // another area behind it decides the class: the front area is then a modification
    expect(kennedy(UPPER, ['11', '21', '16'])).toBe('III/1');
  });

  it('third molars are ignored unless the dentist counts them', () => {
    expect(kennedy(UPPER, ['18'])).toBe('dentate'); // missing and not to be replaced: not considered
    expect(kennedy(UPPER, ['18'], ['18'])).toBe('II/0'); // to be replaced: a free end
    expect(kennedy(UPPER, ['17'])).toBe('II/0'); // 17 missing, 18 present but not used: 17 is a free end
    expect(kennedy(UPPER, ['17'], ['18'])).toBe('III/0'); // 18 used as an abutment: 17 is bounded
    expect(kennedy(LOWER, ['38', '48'])).toBe('dentate');
    expect(kennedy(LOWER, ['37', '47'], [])).toBe('I/0');
  });

  it('a full set and an empty arch have no class', () => {
    expect(kennedy(UPPER, [])).toBe('dentate');
    expect(kennedy(LOWER, LOWER.filter((t) => !t.endsWith('8')))).toBe('edentulous');
  });

  it('reports the edentulous areas in arch order', () => {
    const r = kennedyOf(LOWER, new Set(['47', '46', '35']), new Set());
    expect(r.areas).toEqual([['47', '46'], ['35']]);
    expect(r.freeEnds).toBe(1);
  });

  it('which teeth count as missing: marked missing and planned extractions (Applegate rule 1), unless the dentist says present; replaced teeth never', () => {
    const chart = parseToothChart({ teeth: { '16': { status: ['missing'] }, '26': { status: ['implant'] }, '36': { status: ['missing', 'pontic'] }, '46': { status: ['extraction'] }, '11': { status: ['caries'] } } });
    expect([...missingTeeth(chart, undefined)].sort()).toEqual(['16', '46']); // planned extractions count as missing by default
    expect([...missingTeeth(chart, 'present')]).toEqual(['16']);
    expect([...missingTeeth(chart, 'missing')].sort()).toEqual(['16', '46']);
  });
});

const chartOf = (teeth: Record<string, string[]>, dentition?: string) => ({ ...(dentition ? { dentition } : {}), teeth: Object.fromEntries(Object.entries(teeth).map(([k, v]) => [k, { status: v }])) });
const read = (data: unknown, teeth?: Record<string, string[]>, dentition?: string) => {
  const widgets: Record<string, unknown> = { prosthoDiagnosis: data, ...(teeth ? { teeth: chartOf(teeth, dentition) } : {}) };
  return interpret(PROSTHO_SCHEMA, data, readContextFor({ patient: {}, widgets } as never));
};
const proposed = (r: FieldResult) => r.proposal?.suggested?.value;

describe('Kennedy proposals from the tooth chart', () => {
  const chart = { '36': ['missing'], '37': ['missing'], '46': ['missing'], '47': ['missing'], '14': ['missing'], '11': ['caries'] };

  it('proposes the class and the modification count per arch, with a reason', () => {
    const r = read({}, chart);
    expect(proposed(r.fields.kennedyLower)).toBe('I');
    expect(proposed(r.fields.modsLower)).toBe('0');
    expect(proposed(r.fields.kennedyUpper)).toBe('III');
    expect(proposed(r.fields.modsUpper)).toBe('0');
    expect(r.fields.kennedyLower.proposal?.suggested?.reason.en).toBe('lower arch: missing 47, 46, 36, 37; 2 edentulous areas, free ends on both sides');
    expect(r.fields.kennedyLower.proposal?.suggested?.reason.ar).toContain('الفك السفلي');
    expect(r.fields.modsLower.proposal?.suggested?.reason.en).toBe('2 edentulous areas in total; 0 besides the ones that decide the class');
  });

  it('shows the dentate and the edentulous arch as such', () => {
    const r = read({}, { '16': ['caries'] });
    expect(proposed(r.fields.kennedyUpper)).toBe('dentate');
    expect(proposed(r.fields.modsUpper)).toBe('0');
    const all = Object.fromEntries(UPPER.filter((t) => !t.endsWith('8')).map((t) => [t, ['missing']]));
    expect(proposed(read({}, all).fields.kennedyUpper)).toBe('edentulous');
  });

  it('counts a third molar only when ticked, and planned extractions by default (the dentist can choose present)', () => {
    const t = { '47': ['missing'], '48': ['missing'] };
    expect(proposed(read({}, t).fields.kennedyLower)).toBe('II');
    expect(proposed(read({ thirdMolarsUsed: ['48'] }, t).fields.kennedyLower)).toBe('II');
    expect(proposed(read({}, { '37': ['missing'], '38': ['missing'] }).fields.kennedyLower)).toBe('II');
    expect(proposed(read({}, { '38': ['missing'] }).fields.kennedyLower)).toBe('dentate');
    expect(proposed(read({ thirdMolarsUsed: ['38'] }, { '38': ['missing'] }).fields.kennedyLower)).toBe('II');
    expect(proposed(read({}, { '36': ['extraction'] }).fields.kennedyLower)).toBe('III'); // classified after the planned extraction
    expect(proposed(read({ extractionsAs: 'present' }, { '36': ['extraction'] }).fields.kennedyLower)).toBe('dentate');
    expect(proposed(read({ extractionsAs: 'missing' }, { '36': ['extraction'] }).fields.kennedyLower)).toBe('III');
  });

  it('Applegate rule 4: a missing second molar that will not be replaced is not considered; a present one always counts', () => {
    const t = { '47': ['missing'], '46': ['caries'] };
    expect(proposed(read({}, t).fields.kennedyLower)).toBe('II'); // 47 is a free end
    expect(proposed(read({ secondMolarsNotReplaced: ['47'] }, t).fields.kennedyLower)).toBe('dentate'); // not considered
    // 37 is present, so ticking it changes nothing: it is still a tooth and the missing 36 is a bounded area
    const mid = { '36': ['missing'] };
    expect(proposed(read({ secondMolarsNotReplaced: ['37'] }, mid).fields.kennedyLower)).toBe('III');
    expect(proposed(read({ secondMolarsNotReplaced: ['37'] }, { '36': ['missing'], '35': ['missing'] }).fields.kennedyLower)).toBe('III');
    // each side separately: 47 is ignored, the missing 37 (not ticked) still counts
    expect(proposed(read({ secondMolarsNotReplaced: ['47'] }, { '47': ['missing'], '37': ['missing'] }).fields.kennedyLower)).toBe('II');
    // the reason does not list the ignored tooth
    expect(read({ secondMolarsNotReplaced: ['47'] }, { '47': ['missing'], '37': ['missing'] }).fields.kennedyLower.proposal?.suggested?.reason.en).not.toContain('47');
    // unit level
    const arch = ['48', '47', '46', '45', '44', '43', '42', '41', '31', '32', '33', '34', '35', '36', '37', '38'];
    expect(kennedyOf(arch, new Set(['47']), new Set(), new Set(['47'])).state).toBe('dentate');
    expect(kennedyOf(arch, new Set(['47']), new Set(), new Set(['37'])).cls).toBe('II');
    expect(kennedyOf(arch, new Set(['47', '37']), new Set(), new Set(['47', '37'])).state).toBe('dentate');
  });

  it('the muscle type B names the lower front region and the abutment classes follow the per-class pages of the ACP document', () => {
    const fields = PROSTHO_SCHEMA.sections.flatMap((sec) => sec.fields) as { key: string; options?: { value: string; label: { en: string } }[] }[];
    const optionText = (key: string, value: string) => fields.find((f) => f.key === key)!.options!.find((o) => o.value === value)!.label.en;
    expect(optionText('pdiMuscle', 'B')).toContain('lower front region (canine to canine)');
    expect(optionText('pdiMuscle', 'B')).not.toContain('premolar');
    expect(optionText('pdiAbutments', 'III')).toContain('three sextants');
    expect(optionText('pdiAbutments', 'III')).toContain('fair outlook');
    expect(optionText('pdiAbutments', 'IV')).toContain('four or more sextants');
    expect(optionText('pdiAbutments', 'IV')).toContain('guarded outlook');
  });

  it('the sign-off rows name the new defaults and the ACP inconsistency', () => {
    const items = PROSTHO_CONFIRM.map((c) => c.item);
    expect(items).toContain('Kennedy: second molars not replaced');
    expect(items).toContain('PDI: abutment classes (the ACP document disagrees with itself)');
  });

  it('names the tooth chart when it is missing, and makes no proposal for a primary dentition', () => {
    const none = read({});
    expect(none.fields.kennedyUpper.proposal?.suggested).toBeUndefined();
    expect(none.fields.kennedyUpper.missing?.map((m) => m.en)).toEqual(['Tooth chart']);
    expect(none.fields.kennedyUpper.missing?.map((m) => m.ar)).toEqual(['مخطط الأسنان']);
    const primary = read({}, { '55': ['missing'] }, 'primary');
    expect(primary.fields.kennedyUpper.proposal?.suggested).toBeUndefined();
  });

  it('keeps the dentist’s choice and how it came about; only that is printed', () => {
    const data = { kennedyLower: { value: 'II', decision: 'overridden', suggested: 'I' }, modsLower: { value: '1', decision: 'accepted', suggested: '1' } };
    const r = read(data, chart);
    expect(r.fields.kennedyLower).toMatchObject({ filled: true, value: 'II', proposal: { decision: 'overridden', differs: true } });
    const table = toTable(PROSTHO_SCHEMA, data, 'en', readContextFor({ patient: {}, widgets: { teeth: chartOf(chart) } } as never));
    expect(table.rows.find((x) => x[0] === 'Kennedy class, lower arch')![1]).toEqual({ text: 'Class II: a free-end area on one side', flag: false });
    expect(JSON.stringify(table)).not.toContain('free ends on both sides');
    // nothing is stored by reading
    expect(parseWidgetData(PROSTHO_SCHEMA, {}).kennedyLower).toBeUndefined();
  });

  it('depends on the tooth chart of the registry (typed toothChart input)', () => {
    expect(toolOf('prosthoDiagnosis')).toBeTruthy();
  });
});

describe('complexity class, based on the ACP PDI (own wording)', () => {
  const r = (data: Record<string, unknown>) => read(data);

  it('mandibular bone height: 21 or more I, 16 to 20 II, 11 to 15 III, 10 or less IV', () => {
    for (const [mm, cls, status] of [[22, 'I', 'normal'], [21, 'I', 'normal'], [20, 'II', 'normal'], [16, 'II', 'normal'], [15, 'III', 'low'], [11, 'III', 'low'], [10, 'IV', 'flag'], [5, 'IV', 'flag']] as const) {
      const f = r({ pdiBoneHeight: mm }).fields.pdiBoneHeight;
      expect(f.interpretation?.en, `${mm} mm`).toContain(`Class ${cls}:`);
      expect(f.status, `${mm} mm`).toBe(status);
      expect(`${pdiBoneClass(mm)}`, `${mm} mm`).toBe(String(['I', 'II', 'III', 'IV'].indexOf(cls) + 1));
    }
    expect(PDI_BONE_HEIGHT).toEqual({ classI: 21, classII: 16, classIII: 11 });
  });

  it('proposes the most complex class of the criteria that are filled in, and says what decided', () => {
    const p = (d: Record<string, unknown>) => r(d).fields.pdiClass.proposal?.suggested;
    expect(p({})).toBeUndefined();
    expect(p({ pdiBoneHeight: 24 })).toMatchObject({ value: 'I', reason: { en: 'decided by mandibular bone height 24 mm' } });
    expect(p({ pdiBoneHeight: 24, pdiMaxRidge: 'B' })).toMatchObject({ value: 'II', reason: { en: 'decided by maxillary ridge' } });
    expect(p({ pdiBoneHeight: 12, pdiMaxRidge: 'B', pdiOcclusion: 'II' })).toMatchObject({ value: 'III', reason: { en: 'decided by mandibular bone height 12 mm' } });
    expect(p({ pdiBoneHeight: 12, pdiExtent: 'III' })?.reason.en).toBe('decided by mandibular bone height 12 mm, extent of the missing area');
    expect(p({ pdiAbutments: 'IV', pdiExtent: 'I' })).toMatchObject({ value: 'IV' });
    expect(p({ pdiAbutments: 'IV' })?.reason.ar).toContain('حالة الأسنان الداعمة');
  });

  it('every choice counts as the class the ACP checklist gives it', () => {
    const cls = (key: string, value: string) => pdiWorst({ [key]: value })?.cls;
    expect(['A', 'B', 'C', 'D'].map((v) => cls('pdiMaxRidge', v))).toEqual([1, 2, 3, 4]);
    expect(['A', 'B', 'C', 'D', 'E'].map((v) => cls('pdiMuscle', v))).toEqual([1, 2, 3, 4, 4]);
    expect(['I', 'II', 'III'].map((v) => cls('pdiJaw', v))).toEqual([1, 3, 3]);
    for (const k of ['pdiExtent', 'pdiAbutments', 'pdiOcclusion']) expect(['I', 'II', 'III', 'IV'].map((v) => cls(k, v))).toEqual([1, 2, 3, 4]);
    expect(pdiWorst({ pdiMaxRidge: 'Z', pdiBoneHeight: 'x' })).toBeUndefined();
  });

  it('prints the dentist’s class, labelled as not an official ACP form', () => {
    expect(PDI_DISCLAIMER).toBe('Based on the ACP Prosthodontic Diagnostic Index (not an official ACP form)');
    expect(r({}).fields.pdiClass.label.en).toContain('not an official ACP form');
    expect(r({}).fields.pdiClass.label.ar).toContain('ACP');
    const data = { pdiBoneHeight: 12, pdiClass: { value: 'IV', decision: 'overridden', suggested: 'III' } };
    const row = toTable(PROSTHO_SCHEMA, data, 'en').rows.find((x) => String(x[0]).startsWith('Complexity class'))!;
    expect(row[1]).toMatchObject({ text: 'Class IV: severely compromised', flag: true });
  });
});

describe('residual ridge classes', () => {
  it('Cawood & Howell I to VI and Seibert none, I to III are recorded and printed in both languages', () => {
    const data = { ridgeUpper: 'IV', ridgeLower: 'V', seibertUpper: 'III', seibertLower: 'none' };
    const en = toTable(PROSTHO_SCHEMA, data, 'en');
    const ar = toTable(PROSTHO_SCHEMA, data, 'ar');
    expect(en.rows.map((x) => (typeof x[1] === 'string' ? x[1] : x[1].text))).toEqual(['IV: knife-edge ridge: enough height, not enough width', 'V: flat ridge: low height and width', 'Class III: loss of both width and height', 'No ridge defect']);
    expect(ar.rows[0][1]).toMatchObject({ text: expect.stringContaining('IV') });
    expect(ar.rows).toHaveLength(4);
    const opts = (k: string) => PROSTHO_SCHEMA.sections.flatMap((s) => [...s.fields]).find((f) => f.key === k);
    expect(opts('ridgeUpper')).toMatchObject({ kind: 'select' });
    expect((opts('ridgeUpper') as unknown as { options: unknown[] }).options).toHaveLength(6);
    expect((opts('seibertUpper') as unknown as { options: unknown[] }).options).toHaveLength(4);
  });
});

describe('the slide and the web card', () => {
  const ctx = (widgets: Record<string, unknown>, lang: 'en' | 'ar' = 'en') => ({ c: { patient: {}, widgets: { teeth: chartOf({ '46': ['missing'], '47': ['missing'], '36': ['missing'], '37': ['missing'] }), ...widgets }, output: { lang } } }) as unknown as DeckContext;

  it('one slide with the dentist’s choices, in English and Arabic, never the suggestion', () => {
    const w = { prosthoDiagnosis: { kennedyLower: { value: 'I', decision: 'accepted', suggested: 'I' }, modsLower: { value: '0', decision: 'accepted', suggested: '0' }, pdiBoneHeight: 14, ridgeLower: 'V' } };
    const en = widgetTable(ctx(w), 'prosthoDiagnosis')!;
    expect(en.rows.map((x) => (typeof x[0] === 'string' ? x[0] : x[0].text))).toEqual(['Kennedy class, lower arch', 'Modification areas, lower arch', 'Mandibular bone height (edentulous mandible, on the radiograph)', 'Residual ridge class, lower (Cawood & Howell)']);
    expect(JSON.stringify(en)).not.toContain('free ends on both sides');
    const ar = widgetTable(ctx(w, 'ar'), 'prosthoDiagnosis')!;
    expect(ar.rows[0][0]).toBe('Kennedy class، الفك السفلي');
    expect(widgetPages(ctx(w), 'prosthoDiagnosis')).toHaveLength(1);
    expect(widgetTable(ctx({}), 'prosthoDiagnosis')).toBeNull(); // nothing chosen: no slide
  });
});
