import { beforeAll, describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { addStepPhoto, cycleMark, setStepTeeth } from '@/features/cases/journey';
import type { CaseRecord } from '@/domain/types';
import { ARCH_ORDER, teethOf, type Dentition } from '@/features/specialties/widgets/teeth/numbering';
import { loadWordingOf } from './build';
import { NO_SAY, pagePhotoIds, patientPageContent, patientPageContents, previewLines, teethSummary, withPhotos, withoutOrphanToothSay, type ContentOptions, type PageContent, type PageSay } from './content';
import { hashOne } from './testKit';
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
const findingsChart = (teeth: Record<string, string[]>, dentition: Dentition = 'permanent') => ({ formatVersion: 1, system: 'FDI', dentition, teeth: Object.fromEntries(Object.entries(teeth).map(([f, s]) => [f, { status: s }])) });
/** The same option on all these teeth. */
const on = (teeth: readonly string[], ...ids: string[]): Record<string, string[]> => Object.fromEntries(teeth.map((f) => [f, ids]));

const UPPER = [...ARCH_ORDER.permanent.upper];
const LOWER = [...ARCH_ORDER.permanent.lower];
const ALL = teethOf('permanent');
const UR = ['11', '12', '13', '14', '15', '16', '17', '18'];

function ortho(): CaseRecord {
  const { c } = fixtureCase('ortho');
  c.problem = {};
  c.plan = [];
  c.steps = { '0': [{ text: 'Extractions', hl: false }, { text: 'Bond upper', hl: false }], '1': [{ text: 'Space closure', hl: false }], '2': [] };
  c.widgets = {};
  c.journey = undefined;
  return c;
}
const make = (c: CaseRecord, over: Partial<ContentOptions> = {}): PageContent => patientPageContent(c, getSpecialty('ortho'), wording, opts(over));

/** The page in both languages. */
const both = (c: CaseRecord, say: PageSay = NO_SAY) => {
  const { lang: _lang, say: _say, ...rest } = opts();
  void _lang;
  void _say;
  return patientPageContents(c, getSpecialty('ortho'), wording, { ...rest, say });
};

describe('a treatment on a group of teeth is one entry', () => {
  it('a treatment on the full mouth is ONE group, with no tooth listed', () => {
    const c = ortho();
    c.widgets = { teethPlan: planChart(on(ALL, 'whitening')) };
    const t = make(c).teeth!;
    expect(t.items).toEqual([]);
    expect(t.groups).toHaveLength(1);
    const g = t.groups![0]!;
    expect(g).toMatchObject({ id: 'whole', state: 'planned', steps: [], photos: [], found: [] });
    expect(g.name).toMatchObject({ key: 'group:whole', text: 'All your teeth', source: 'plain', auto: 'All your teeth' });
    expect(g.plan.map((l) => [l.key, l.text])).toEqual([['group:whole:p:whitening', 'Whitening']]);
  });

  it('an upper-arch night guard is "Your upper teeth", not sixteen teeth', () => {
    const c = ortho();
    c.widgets = { teethPlan: planChart(on(UPPER, 'splint')) };
    const t = make(c).teeth!;
    expect(t.items).toEqual([]);
    expect(t.groups!.map((g) => [g.id, g.name.text, g.plan.map((l) => l.text)])).toEqual([['upper', 'Your upper teeth', ['Splint']]]);
    expect(teethSummary(make(c))).toMatchObject({ teeth: { planned: 1, total: 1 } });
  });

  it('an arch with a crown on one of its teeth is the group AND that tooth, and the tooth says it is also in the group', () => {
    const c = ortho();
    c.widgets = { teethPlan: planChart({ ...on(UPPER, 'splint'), '16': ['splint', 'crown'] }) };
    const t = make(c).teeth!;
    expect(t.groups!.map((g) => g.id)).toEqual(['upper']);
    expect(t.items.map((x) => x.fdi)).toEqual(['16']);
    expect(t.items[0]!.plan.map((l) => l.key)).toEqual(['tooth:16:p:crown']);
    expect(t.items[0]!.groups).toEqual(['upper']);
    expect(t.groups![0]!.plan.map((l) => l.key)).toEqual(['group:upper:p:splint']);
    // the counts: one group and one tooth
    expect(teethSummary(make(c)).teeth).toEqual({ done: 0, now: 0, planned: 2, total: 2 });
  });

  it('a tooth outside the group that has its own treatment says nothing about the group', () => {
    const c = ortho();
    c.widgets = { teethPlan: planChart({ ...on(UPPER, 'splint'), '36': ['crown'] }) };
    const t = make(c).teeth!;
    expect(t.items.map((x) => [x.fdi, x.groups])).toEqual([['36', undefined]]);
    expect('groups' in t.items[0]!).toBe(false);
  });

  it('one quarter is a group too', () => {
    const c = ortho();
    c.widgets = { teethPlan: planChart(on(UR, 'crown')) };
    const t = make(c, { lang: 'ar' }).teeth!;
    expect(t.groups!.map((g) => [g.id, g.name.text])).toEqual([['UR', 'أسنانك العلوية اليمنى']]);
    expect(t.items).toEqual([]);
  });

  it('two groups with different treatments are two groups, the biggest first; the same group with two treatments is one', () => {
    const c = ortho();
    c.widgets = { teethPlan: planChart({ ...on(UPPER, 'splint'), ...on(LOWER, 'whitening') }) };
    expect(make(c).teeth!.groups!.map((g) => g.id)).toEqual(['upper', 'lower']);
    c.widgets = { teethPlan: planChart(on(UPPER, 'splint', 'whitening')) };
    const g = make(c).teeth!.groups!;
    expect(g).toHaveLength(1);
    expect(g[0]!.plan.map((l) => l.text).sort()).toEqual(['Splint', 'Whitening']);
  });

  it('a full-mouth treatment with a lower-arch treatment: the whole-mouth group and the lower arch group', () => {
    const c = ortho();
    c.widgets = { teethPlan: planChart({ ...on(ALL, 'whitening'), ...on(LOWER, 'whitening', 'splint') }) };
    expect(make(c).teeth!.groups!.map((g) => [g.id, g.plan.map((l) => l.key)])).toEqual([
      ['whole', ['group:whole:p:whitening']],
      ['lower', ['group:lower:p:splint']],
    ]);
  });

  it('a near miss (all but one tooth) is not a group: it stays tooth by tooth', () => {
    const c = ortho();
    c.widgets = { teethPlan: planChart(on(ALL.filter((f) => f !== '48'), 'whitening')) };
    const t = make(c).teeth!;
    expect(t.groups).toBeUndefined();
    expect(t.items).toHaveLength(31);
  });

  it('knows the primary and the mixed dentition', () => {
    const c = ortho();
    const primary = teethOf('primary');
    c.widgets = { teeth: findingsChart({}, 'primary'), teethPlan: planChart(on(primary, 'whitening')) };
    const p = make(c).teeth!;
    expect(p.dentition).toBe('primary');
    expect(p.groups!.map((g) => g.id)).toEqual(['whole']);
    const mixed = teethOf('mixed');
    c.widgets = { teeth: findingsChart({}, 'mixed'), teethPlan: planChart(on(mixed, 'whitening')) };
    const m = make(c).teeth!;
    expect(m.dentition).toBe('mixed');
    expect(m.groups!.map((g) => g.id)).toEqual(['whole']);
    expect(m.items).toEqual([]);
    // in a mixed chart the permanent teeth alone are not the whole mouth
    c.widgets = { teeth: findingsChart({}, 'mixed'), teethPlan: planChart({ ...on(ALL, 'whitening'), '55': ['crown'] }) };
    expect(make(c).teeth!.groups).toBeUndefined();
  });

  it('a finding on exactly the group is the group’s finding, and a finding alone lists nothing', () => {
    const c = ortho();
    c.widgets = { teeth: findingsChart(on(UPPER, 'caries')) };
    expect(make(c).teeth).toBeUndefined();
    c.widgets = { teeth: findingsChart(on(UPPER, 'caries')), teethPlan: planChart(on(UPPER, 'splint')) };
    const g = make(c).teeth!.groups![0]!;
    expect(g.found.map((l) => l.key)).toEqual(['group:upper:f:caries']);
    expect(make(c).teeth!.items).toEqual([]);
  });

  it('a finding on a tooth of the group that is not on the whole group stays that tooth’s, which is not listed by it', () => {
    const c = ortho();
    c.widgets = { teeth: findingsChart({ '16': ['caries'] }), teethPlan: planChart(on(UPPER, 'splint')) };
    const t = make(c).teeth!;
    expect(t.items).toEqual([]);
    expect(t.groups![0]!.found).toEqual([]);
  });
});

describe('a step on a group of teeth', () => {
  it('belongs to the group, is shown done when it is done, and is not under any tooth', () => {
    const c = ortho();
    c.widgets = { teethPlan: planChart(on(UPPER, 'splint')) };
    c.journey = cycleMark(setStepTeeth(undefined, 'p:0', 'Bond upper', UPPER), 'p:0', 'Bond upper', 1);
    const t = make(c).teeth!;
    expect(t.items).toEqual([]);
    expect(t.groups![0]).toMatchObject({ id: 'upper', state: 'done', steps: [{ key: 's:p:0|bond upper', status: 'done' }] });
  });

  it('the group’s state follows its own steps: one done, one to come is in progress', () => {
    const c = ortho();
    c.journey = cycleMark(setStepTeeth(setStepTeeth(undefined, 'p:0', 'Bond upper', UPPER), 'p:1', 'Space closure', UPPER), 'p:0', 'Bond upper', 1);
    const g = make(c).teeth!.groups![0]!;
    expect(g.state).toBe('now');
    expect(g.steps.map((s) => s.status)).toEqual(['done', 'next']);
  });

  it('a tooth’s own step and the group’s step do not mix: each state comes from its own things', () => {
    const c = ortho();
    // the upper-arch step is done; 16 has a step of its own that is not
    c.journey = cycleMark(setStepTeeth(setStepTeeth(undefined, 'p:0', 'Bond upper', UPPER), 'p:1', 'Space closure', ['16']), 'p:0', 'Bond upper', 1);
    const t = make(c).teeth!;
    expect(t.groups![0]!.state).toBe('done');
    expect(t.items.map((x) => [x.fdi, x.state, x.steps.map((s) => s.key), x.groups])).toEqual([['16', 'planned', ['s:p:1|space closure'], ['upper']]]);
  });

  it('does not change the numbers that count steps', () => {
    const c = ortho();
    c.journey = cycleMark(setStepTeeth(undefined, 'p:0', 'Bond upper', ALL), 'p:0', 'Bond upper', 1);
    const content = make(c);
    expect(content.progress).toEqual({ done: 1, total: 3, percent: 33 });
    expect(teethSummary(content)).toEqual({ teeth: { done: 1, now: 0, planned: 0, total: 1 }, steps: { done: 1, left: 2, total: 3 } });
  });

  it('carries the ticked photos of its steps, once, and the photo helpers see them', () => {
    const c = ortho();
    let j = setStepTeeth(undefined, 'p:0', 'Bond upper', UPPER);
    j = addStepPhoto(j, 'p:0', 'Bond upper', 'p1', 'before');
    j = addStepPhoto(j, 'p:0', 'Bond upper', 'p2', 'after');
    c.journey = j;
    const photos = ['p1', 'p2'].map((id, order) => ({ id, category: 'steps', order, cover: false }));
    const content = make(c, { photoIds: ['p1', 'p2'], photos });
    expect(content.teeth!.groups![0]!.photos).toEqual([{ id: 'p1', role: 'before' }, { id: 'p2', role: 'after' }]);
    expect(pagePhotoIds(content)).toEqual(['p1', 'p2']);
    expect(withPhotos(content, new Set(['p1'])).teeth!.groups![0]!.photos).toEqual([{ id: 'p1', role: 'before' }]);
  });
});

describe('the dentist’s words for a group', () => {
  const upper = (): CaseRecord => {
    const c = ortho();
    c.widgets = { teeth: findingsChart(on(UPPER, 'caries')), teethPlan: planChart(on(UPPER, 'splint')) };
    return c;
  };

  it('can reword the name, a finding and a treatment of a group, per language', () => {
    const say = { 'group:upper': 'Your top teeth', 'group:upper:p:splint': 'A night guard for the top teeth' };
    const g = make(upper(), { say }).teeth!.groups![0]!;
    expect(g.name).toMatchObject({ text: 'Your top teeth', source: 'edited', auto: 'Your upper teeth' });
    expect(g.plan[0]).toMatchObject({ text: 'A night guard for the top teeth', source: 'edited', auto: 'Splint' });
    expect(g.found[0]).toMatchObject({ key: 'group:upper:f:caries', source: 'plain' });
    const pair = both(upper(), { en: say, ar: {} });
    expect(pair.ar.teeth!.groups![0]!.name.text).toBe('أسنانك العلوية');
    expect(pair.en.teeth!.groups![0]!.name.text).toBe('Your top teeth');
  });

  it('lists the group lines first among the lines to reword', () => {
    const lines = previewLines(make(upper())).find((x) => x.id === 'teeth')!.lines;
    expect(lines.map((l) => l.key)).toEqual(['group:upper', 'group:upper:f:caries', 'group:upper:p:splint']);
  });

  it('drops the wording of teeth and groups the page no longer has, and nothing else', () => {
    const c = upper();
    const content = both(c);
    const say = {
      en: {
        'tooth:11:p:splint': 'old tooth words',
        'tooth:16:p:crown': 'old crown words',
        'group:upper': 'Top teeth',
        'group:lower': 'orphan group',
        'group:upper:p:splint': 'Night guard',
        's:p:0|bond upper': 'step words',
        'f:crowding': 'finding words',
      },
      ar: { 'tooth:11:p:splint': 'x', 'group:upper:p:splint': 'ليلي' },
    };
    expect(withoutOrphanToothSay(say, content)).toEqual({
      en: { 'group:upper': 'Top teeth', 'group:upper:p:splint': 'Night guard', 's:p:0|bond upper': 'step words', 'f:crowding': 'finding words' },
      ar: { 'group:upper:p:splint': 'ليلي' },
    });
  });
});

describe('the fingerprint', () => {
  it('is the same for a page without groups as it always was: no `groups` key at all', () => {
    const c = ortho();
    c.widgets = { teethPlan: planChart({ '16': ['crown'] }) };
    const t = make(c).teeth!;
    expect('groups' in t).toBe(false);
    expect('groups' in t.items[0]!).toBe(false);
  });

  it('is stable for a page with a group, and changes when the group changes state', () => {
    const c = ortho();
    c.widgets = { teethPlan: planChart(on(UPPER, 'splint')) };
    c.journey = setStepTeeth(undefined, 'p:0', 'Bond upper', UPPER);
    const a = hashOne(make(c));
    expect(hashOne(make(c))).toBe(a);
    c.journey = cycleMark(c.journey, 'p:0', 'Bond upper', 1);
    expect(hashOne(make(c))).not.toBe(a);
  });
});
