import { beforeAll, describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { addStepPhoto, cycleMark, setStepTeeth } from '@/features/cases/journey';
import type { CaseRecord } from '@/domain/types';
import { loadWordingOf } from './build';
import { setToothOverride, parseToothPlan } from '@/features/specialties/widgets/teeth/planModel';
import { hashOfContent, pagePhotoIds, patientPageContent, previewLines, teethSummary, withPhotos, withoutTeeth, type ContentOptions } from './content';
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
      { key: 's:p:0|extractions', text: expect.stringMatching(/./), status: 'done' },
      { key: 's:p:1|space closure', text: expect.stringMatching(/./), status: 'next' },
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

  it('links each tooth step to the step of the page by its key, and leaves out a step the page does not show (a skipped one)', () => {
    const c = ortho();
    let j = setStepTeeth(undefined, 'p:0', 'Extractions', ['16', '26']);
    j = setStepTeeth(j, 'p:0', 'Bond upper', ['16']);
    j = setStepTeeth(j, 'p:1', 'Space closure', ['26']);
    // "Extractions" is done, then skipped
    c.journey = cycleMark(cycleMark(j, 'p:0', 'Extractions', 1), 'p:0', 'Extractions', 2);
    const content = make(c);
    const pageKeys = new Set(content.stages.flatMap((s) => s.steps.map((x) => x.key)));
    expect(pageKeys.has('s:p:0|extractions')).toBe(false);
    const toothSteps = content.teeth!.items.flatMap((t) => t.steps);
    expect(toothSteps.length).toBeGreaterThan(0);
    for (const st of toothSteps) {
      expect(pageKeys.has(st.key), st.key).toBe(true);
      const shown = content.stages.flatMap((s) => s.steps).find((x) => x.key === st.key)!;
      expect(st).toEqual({ key: st.key, text: shown.text, status: shown.status });
    }
    expect(toothSteps.map((s) => s.key)).not.toContain('s:p:0|extractions');
    expect(content.teeth!.items.map((t) => [t.fdi, t.steps.map((s) => s.key)])).toEqual([
      ['16', ['s:p:0|bond upper']],
      ['26', ['s:p:1|space closure']],
    ]);
    // the step itself carries no teeth: everything tooth-linked lives under content.teeth
    for (const s of content.stages.flatMap((x) => x.steps)) expect('teeth' in s).toBe(false);
  });

  it('keeps the step keys when photos are cut, and when the numbering system changes only the label changes', () => {
    const c = ortho();
    c.widgets = { teeth: findingsChart({}, 'Universal') };
    c.journey = setStepTeeth(undefined, 'p:0', 'Extractions', ['16']);
    const content = make(c);
    expect(withPhotos(content, new Set()).teeth!.items[0]!.steps).toEqual(content.teeth!.items[0]!.steps);
    expect(content.teeth!.items[0]!.label).toBe('3');
    expect(content.teeth!.items[0]!.steps[0]!.key).toBe('s:p:0|extractions');
    c.widgets = { teeth: findingsChart({}, 'FDI') };
    expect(make(c).teeth!.items[0]!.label).toBe('16');
    expect(make(c).teeth!.items[0]!.steps).toEqual(content.teeth!.items[0]!.steps);
  });

  it('withoutTeeth is exactly a page built with the teeth switched off, fingerprint included', () => {
    const c = ortho();
    c.widgets = { teethPlan: planChart({ '16': ['crown'] }) };
    c.journey = setStepTeeth(undefined, 'p:0', 'Extractions', ['16']);
    const on = make(c);
    expect(on.teeth).toBeDefined();
    const off = make(c, { teeth: false });
    expect(withoutTeeth(on)).toEqual(off);
    expect('teeth' in withoutTeeth(on)).toBe(false);
    expect(hashOfContent(withoutTeeth(on))).toBe(hashOfContent(off));
    // the page with its teeth reads differently, and the same build twice gives one fingerprint
    expect(hashOfContent(on)).not.toBe(hashOfContent(off));
    expect(hashOfContent(make(c))).toBe(hashOfContent(on));
    // a page with no teeth is returned as it is
    expect(withoutTeeth(off)).toEqual(off);
  });

  it('counts the teeth by state and the steps left, from the content (so the counts are not in the fingerprint)', () => {
    const c = ortho();
    c.widgets = { teethPlan: planChart({ '47': ['crown'] }) };
    // 16: its only step is done; 26: one step done, one to come (now); 47: planned only
    c.journey = setStepTeeth(setStepTeeth(setStepTeeth(cycleMark(undefined, 'p:0', 'Extractions', 1), 'p:0', 'Extractions', ['16', '26']), 'p:0', 'Bond upper', ['26']), 'p:1', 'Space closure', ['26']);
    const content = make(c);
    expect(content.teeth!.items.map((t) => [t.fdi, t.state])).toEqual([['16', 'done'], ['26', 'now'], ['47', 'planned']]);
    expect(teethSummary(content)).toEqual({ teeth: { done: 1, now: 1, planned: 1, total: 3 }, steps: { done: 1, left: 2, total: 3 } });
    expect(JSON.stringify(content)).not.toContain('"left"');
  });

  it('counts zero teeth for a page without the teeth section, and still counts the steps', () => {
    const content = make(ortho());
    expect(content.teeth).toBeUndefined();
    expect(teethSummary(content)).toEqual({ teeth: { done: 0, now: 0, planned: 0, total: 0 }, steps: { done: 0, left: 3, total: 3 } });
    expect(teethSummary(withoutTeeth(content))).toEqual(teethSummary(content));
  });
});

describe('a tooth the dentist corrected by hand', () => {
  const withState = (c: CaseRecord, fdi: string, value: 'done' | 'open') => {
    c.widgets = { ...c.widgets, teethPlan: setToothOverride(parseToothPlan(c.widgets.teethPlan), fdi, value) };
    return c;
  };
  const stateOf = (c: CaseRecord, fdi: string) => make(c).teeth!.items.find((x) => x.fdi === fdi)!.state;

  it('is done on the page when the dentist marked it finished, and the fingerprint changes', () => {
    const c = ortho();
    c.journey = setStepTeeth(cycleMark(undefined, 'p:0', 'Extractions', 1), 'p:1', 'Space closure', ['16']);
    c.widgets = { teethPlan: planChart({ '16': ['crown'] }) };
    expect(stateOf(c, '16')).toBe('planned');
    const before = hashOfContent(make(c));
    withState(c, '16', 'done');
    expect(stateOf(c, '16')).toBe('done');
    expect(hashOfContent(make(c))).not.toBe(before);
  });

  it('is not done on the page when the dentist reopened a tooth whose steps are all done, and the fingerprint changes', () => {
    const c = ortho();
    c.journey = setStepTeeth(cycleMark(undefined, 'p:0', 'Extractions', 1), 'p:0', 'Extractions', ['18']);
    expect(stateOf(c, '18')).toBe('done');
    const before = hashOfContent(make(c));
    withState(c, '18', 'open');
    expect(stateOf(c, '18')).toBe('now');
    expect(hashOfContent(make(c))).not.toBe(before);
  });

  it('a correction alone (no plan item, no step) lists no tooth and leaves the fingerprint as it was', () => {
    const c = ortho();
    const before = hashOfContent(make(c));
    withState(c, '36', 'done');
    expect(make(c).teeth).toBeUndefined();
    expect(hashOfContent(make(c))).toBe(before);
  });
});
