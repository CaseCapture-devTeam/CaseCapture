import { beforeAll, describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { addStepPhoto, cycleMark, setStepTeeth } from '@/features/cases/journey';
import type { CaseRecord } from '@/domain/types';
import { loadWordingOf } from './build';
import { hashOfContent, pagePhotoIds, patientPageContent, previewLines, withPhotos, type ContentOptions } from './content';
import type { PageWording } from './wording';

let wording: PageWording | null = null;
beforeAll(async () => {
  wording = await loadWordingOf('ortho', ['ortho']);
});

const opts = (over: Partial<ContentOptions> = {}): ContentOptions => ({
  lang: 'en',
  photoIds: [],
  showName: false,
  say: {},
  photos: [],
  clinic: 'Smile Clinic',
  doctor: '',
  logo: null,
  whatsapp: null,
  madeWith: true,
  today: '2026-10-06',
  ...over,
});
const planChart = (teeth: Record<string, string[]>) => ({ formatVersion: 1, teeth: Object.fromEntries(Object.entries(teeth).map(([f, p]) => [f, { plan: p }])) });
const findingsChart = (teeth: Record<string, string[]>, system = 'FDI') => ({ formatVersion: 1, system, dentition: 'permanent', teeth: Object.fromEntries(Object.entries(teeth).map(([f, s]) => [f, { status: s }])) });

function ortho(): CaseRecord {
  const { c } = fixtureCase('ortho');
  c.problem = {};
  c.plan = [];
  c.steps = { '0': [{ text: 'Extractions', hl: false }, { text: 'Bond upper', hl: false }], '1': [{ text: 'Space closure', hl: false }], '2': [] };
  c.widgets = {};
  c.journey = undefined;
  return c;
}
const make = (c: CaseRecord, over: Partial<ContentOptions> = {}) => patientPageContent(c, getSpecialty('ortho'), wording, opts(over));

describe('"Your teeth" content', () => {
  it('is absent when no step and no plan item is about a tooth, and then the fingerprint is the one a page without teeth always had', () => {
    const c = ortho();
    c.widgets = { teeth: findingsChart({ '36': ['caries'] }) };
    const content = make(c);
    expect(content.teeth).toBeUndefined();
    expect('teeth' in content).toBe(false);
    expect(hashOfContent(content)).toBe(hashOfContent(make({ ...ortho(), widgets: {} })));
  });

  it('lists a tooth a step names, with the steps about it in journey order and where each stands', () => {
    const c = ortho();
    c.journey = setStepTeeth(setStepTeeth(cycleMark(undefined, 'p:0', 'Extractions', 1), 'p:0', 'Extractions', ['18', '28']), 'p:1', 'Space closure', ['28']);
    const t = make(c).teeth!;
    expect(t).toMatchObject({ system: 'FDI', dentition: 'permanent' });
    expect(t.items.map((x) => [x.fdi, x.label, x.name, x.state])).toEqual([
      ['18', '18', 'Upper right third molar', 'done'],
      ['28', '28', 'Upper left third molar', 'now'],
    ]);
    expect(t.items[1]!.steps).toEqual([
      { text: expect.stringMatching(/./), status: 'done' },
      { text: expect.stringMatching(/./), status: 'next' },
    ]);
  });

  it('lists a tooth the plan chart plans something for (planned), and a listed tooth shows its findings; findings alone list nothing', () => {
    const c = ortho();
    c.widgets = { teeth: findingsChart({ '16': ['caries.deep'], '36': ['caries'] }), teethPlan: planChart({ '16': ['rct'], '47': ['extraction.surgical.cyst'] }) };
    const t = make(c).teeth!;
    expect(t.items.map((x) => [x.fdi, x.state])).toEqual([['16', 'planned'], ['47', 'planned']]);
    expect(t.items[0]!.found.map((l) => l.key)).toEqual(['tooth:16:f:caries.deep']);
    expect(t.items[0]!.plan.map((l) => l.key)).toEqual(['tooth:16:p:rct']);
  });

  it('writes plain words: the root’s friendly line, then the branch’s own words; an option with no twin shows its path', () => {
    const c = ortho();
    c.widgets = {
      teeth: findingsChart({ '16': ['caries.deep'] }),
      teethPlan: { ...planChart({ '16': ['rct'], '47': ['extraction.surgical.cyst'], '26': ['mine.sub'] }), labels: { mine: { en: 'My thing', ar: 'شيئي' }, 'mine.sub': { en: 'sub option', ar: 'خيار' } } },
    };
    const items = make(c).teeth!.items;
    const line = (fdi: string, side: 'f' | 'p') => (items.find((x) => x.fdi === fdi)![side === 'f' ? 'found' : 'plan'] as { text: string; source: string; auto: string }[])[0]!;
    expect(line('16', 'f')).toMatchObject({ text: 'A cavity in the tooth · deep', source: 'plain' });
    expect(line('16', 'p')).toMatchObject({ text: 'Root canal treatment to save the tooth', source: 'plain' });
    expect(line('47', 'p').text).toBe('Removing the tooth · surgical · with cyst removal');
    expect(line('26', 'p')).toMatchObject({ text: 'My thing · sub option', source: 'typed' });
    const ar = make(c, { lang: 'ar' }).teeth!.items;
    expect(ar.find((x) => x.fdi === '16')!.plan[0]!.text).toBe('علاج العصب للحفاظ على السن');
    expect(ar.find((x) => x.fdi === '16')!.name).toMatch(/الرحى الأولى/);
  });

  it('keeps every line short', () => {
    const c = ortho();
    c.widgets = { teethPlan: planChart({ '16': ['rct'], '17': ['implant.sinusLift.lateral'], '18': ['bridgePontic.conventional'] }) };
    for (const t of make(c).teeth!.items) for (const l of t.plan) expect(l.text.length).toBeLessThanOrEqual(90);
  });

  it('lets the dentist reword any tooth line with the usual say override, and Reset shows the automatic words', () => {
    const c = ortho();
    c.widgets = { teethPlan: planChart({ '16': ['rct'] }) };
    const line = make(c, { say: { 'tooth:16:p:rct': 'We will save this tooth' } }).teeth!.items[0]!.plan[0]!;
    expect(line).toMatchObject({ text: 'We will save this tooth', source: 'edited', auto: 'Root canal treatment to save the tooth' });
  });

  it('writes the tooth number in the dentist’s numbering system', () => {
    const c = ortho();
    c.widgets = { teeth: findingsChart({}, 'Palmer'), teethPlan: planChart({ '16': ['crown'] }) };
    const t = make(c).teeth!;
    expect(t.system).toBe('Palmer');
    expect(t.items[0]!.label).toBe('UR6');
    c.widgets = { teeth: findingsChart({}, 'Universal'), teethPlan: planChart({ '16': ['crown'] }) };
    expect(make(c).teeth!.items[0]!.label).toBe('3');
  });

  it('is left out when the dentist switched it off', () => {
    const c = ortho();
    c.widgets = { teethPlan: planChart({ '16': ['crown'] }) };
    expect(make(c).teeth).toBeDefined();
    expect(make(c, { teeth: false }).teeth).toBeUndefined();
  });

  it('a note on an "Other" option is the words of the line', () => {
    const c = ortho();
    c.widgets = { teethPlan: { formatVersion: 1, teeth: { '16': { plan: ['other'], note: 'Night guard' } } } };
    expect(make(c).teeth!.items[0]!.plan[0]!.text).toBe('Another treatment we noted for this tooth: Night guard');
  });

  it('carries the ticked photos of the steps about the tooth once each, "during" ones as other, and the photo helpers see them', () => {
    const c = ortho();
    let j = setStepTeeth(undefined, 'p:0', 'Extractions', ['16']);
    j = setStepTeeth(j, 'p:0', 'Bond upper', ['16']);
    j = addStepPhoto(j, 'p:0', 'Extractions', 'p1', 'before');
    j = addStepPhoto(j, 'p:0', 'Extractions', 'p2', 'during');
    j = addStepPhoto(j, 'p:0', 'Bond upper', 'p3', 'after');
    c.journey = j;
    const photos = ['p1', 'p2', 'p3'].map((id, order) => ({ id, category: 'steps', order, cover: false }));
    const content = make(c, { photoIds: ['p1', 'p2'], photos });
    expect(content.teeth!.items[0]!.photos).toEqual([{ id: 'p1', role: 'before' }, { id: 'p2', role: 'other' }]);
    expect(pagePhotoIds(content)).toEqual(['p1', 'p2']);
    expect(withPhotos(content, new Set(['p1'])).teeth!.items[0]!.photos).toEqual([{ id: 'p1', role: 'before' }]);
  });

  it('adds a "teeth" group to the lines the dentist can reword', () => {
    const c = ortho();
    c.widgets = { teeth: findingsChart({ '16': ['caries'] }), teethPlan: planChart({ '16': ['rct'] }) };
    const group = previewLines(make(c)).find((g) => g.id === 'teeth')!;
    expect(group.lines.map((l) => l.key)).toEqual(['tooth:16:f:caries', 'tooth:16:p:rct']);
  });

  it('changes the fingerprint when a tooth, its state or a word changes', () => {
    const c = ortho();
    c.widgets = { teethPlan: planChart({ '16': ['crown'] }) };
    const a = hashOfContent(make(c));
    expect(hashOfContent(make(c))).toBe(a);
    c.journey = cycleMark(setStepTeeth(undefined, 'p:0', 'Extractions', ['16']), 'p:0', 'Extractions', 1);
    expect(hashOfContent(make(c))).not.toBe(a);
  });
});
