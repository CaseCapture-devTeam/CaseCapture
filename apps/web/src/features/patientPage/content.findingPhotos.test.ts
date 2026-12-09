import { beforeAll, describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { addStepPhoto, setStepTeeth } from '@/features/cases/journey';
import { pointKeyOfChip } from '@/features/cases/pointPhotos';
import type { CaseRecord, PointPhotos } from '@/domain/types';
import { ARCH_ORDER, teethOf } from '@/features/specialties/widgets/teeth/numbering';
import { loadWordingOf } from './build';
import { findingPhotoIds, pagePhotoIds, patientPageContent, previewLines, withPhotos, type ContentOptions, type PageContent } from './content';
import { hashOne } from './testKit';
import type { PageWording } from './wording';

let wording: PageWording | null = null;
beforeAll(async () => {
  wording = await loadWordingOf('ortho', ['ortho']);
});

const meta = (id: string, order: number, category = 'diagnosis') => ({ id, category, order, cover: false });
const PHOTOS = ['p1', 'p2', 'p3', 'p4', 'p5'].map((id, i) => meta(id, i));

const opts = (over: Partial<ContentOptions> = {}): ContentOptions => ({
  lang: 'en',
  photoIds: [],
  showName: false,
  say: {},
  photos: PHOTOS,
  clinic: 'Smile Clinic',
  doctor: '',
  logo: null,
  whatsapp: null,
  madeWith: true,
  today: '2026-10-06',
  ...over,
});
const planChart = (teeth: Record<string, string[]>) => ({ formatVersion: 1, teeth: Object.fromEntries(Object.entries(teeth).map(([f, p]) => [f, { plan: p }])) });
/** A findings chart as the pop-up writes it: the teeth that hold the same option were chosen together (one row of the diagnosis for each option). */
const findingsChart = (teeth: Record<string, string[]>) => {
  const by: Record<string, string[]> = {};
  for (const [f, s] of Object.entries(teeth)) for (const o of s) (by[o] ??= []).push(f);
  const groups = Object.fromEntries(Object.entries(by).filter(([, l]) => l.length > 1).map(([o, l]) => [o, [l]]));
  return { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: Object.fromEntries(Object.entries(teeth).map(([f, s]) => [f, { status: s }])), ...(Object.keys(groups).length ? { _groups: groups } : {}) };
};
const on = (teeth: readonly string[], ...ids: string[]): Record<string, string[]> => Object.fromEntries(teeth.map((f) => [f, ids]));
const UPPER = [...ARCH_ORDER.permanent.upper];
const ALL = teethOf('permanent');
const links = (points: Record<string, Array<{ id: string; t?: string }>>): PointPhotos => ({ v: 1, points });

function ortho(): CaseRecord {
  const { c } = fixtureCase('ortho');
  c.problem = {};
  c.findings = [];
  c.plan = [];
  c.steps = { '0': [{ text: 'Extractions', hl: false }, { text: 'Bond upper', hl: false }], '1': [{ text: 'Space closure', hl: false }], '2': [] };
  c.widgets = {};
  c.journey = undefined;
  c.pointPhotos = undefined;
  return c;
}
const make = (c: CaseRecord, over: Partial<ContentOptions> = {}): PageContent => patientPageContent(c, getSpecialty('ortho'), wording, opts(over));
const ids = (list: ReadonlyArray<{ id: string }> | undefined) => (list ?? []).map((x) => x.id);
/** The photos under each line of "What we found", as `text -> ids`. */
const underLines = (content: PageContent) => content.found.filter((l) => l.photos).map((l) => [l.text, ids(l.photos)] as const);

/** Tooth 47 has a deep cavity and a planned root canal (so it has a sheet); its cavity is the point `i:teeth|caries.deep`. */
function tooth47(): CaseRecord {
  const c = ortho();
  c.widgets = { teeth: findingsChart({ '47': ['caries.deep'] }), teethPlan: planChart({ '47': ['rct'] }) };
  return c;
}

describe('a photo of a tooth-chart finding sits under its line', () => {
  it('a ticked photo of a point about exactly one tooth is under that finding\'s line, opens that tooth\'s sheet, is also in the sheet, and is not in the top group', () => {
    const c = tooth47();
    c.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'p1' }, { id: 'p2' }] });
    const content = make(c, { photoIds: ['p1'] });
    expect(content.teeth!.items.map((t) => t.fdi)).toEqual(['47']);
    expect(content.found).toHaveLength(1);
    expect(content.found[0]!.photos).toEqual([{ id: 'p1', role: 'other', sheet: 't47' }]);
    expect(content.teeth!.items[0]!.foundPhotos).toEqual([{ id: 'p1', role: 'other' }]);
    // a photo that is shown with its problem is not repeated in the top group
    expect(content.photos).toEqual([]);
    expect(pagePhotoIds(content)).toEqual(['p1']);
    expect(findingPhotoIds(content)).toEqual(['p1']);
  });

  it('the line is made when the problem list does not print the finding, worded like any chip, and is listed in "what the patient will read"', () => {
    const c = tooth47();
    c.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'p1' }] });
    const content = make(c, { photoIds: ['p1'] });
    const line = content.found[0]!;
    expect(line.key).toMatch(/^f:/);
    expect(line.text.length).toBeGreaterThan(3);
    expect(previewLines(content).find((g) => g.id === 'found')!.lines.map((l) => l.key)).toEqual([line.key]);
    // the dentist's own wording for that line keeps working
    const own = make(c, { photoIds: ['p1'], say: { [line.key]: 'A cavity next to the nerve' } });
    expect(own.found[0]).toMatchObject({ key: line.key, text: 'A cavity next to the nerve', source: 'edited' });
    expect(own.found[0]!.photos).toHaveLength(1);
  });

  it('a photo that is not ticked is absent everywhere, and the page is exactly the page without any link', () => {
    const c = tooth47();
    const bare = make(c, { photoIds: [] });
    c.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'p1' }, { id: 'p2' }] });
    const content = make(c, { photoIds: [] });
    expect(JSON.stringify(content)).not.toContain('foundPhotos');
    expect(content.found).toEqual([]);
    expect(hashOne(content)).toBe(hashOne(bare));
  });

  it('a photo is under its line in the order the photos were linked, not the order they were ticked', () => {
    const c = tooth47();
    c.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'p2' }, { id: 'p1' }] });
    expect(underLines(make(c, { photoIds: ['p1', 'p2'] })).map(([, list]) => list)).toEqual([['p2', 'p1']]);
  });

  it('the link\'s own tooth wins in the sheets: a photo taken for 47 on a point of several teeth is in 47\'s sheet, and both are under the line; the tooth\'s name is the caption', () => {
    const c = ortho();
    c.widgets = { teeth: findingsChart({ '46': ['caries.deep'], '47': ['caries.deep'] }), teethPlan: planChart({ '47': ['rct'] }) };
    c.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'p1', t: '47' }, { id: 'p2' }] });
    const content = make(c, { photoIds: ['p1', 'p2'] });
    expect(ids(content.teeth!.items.find((t) => t.fdi === '47')!.foundPhotos)).toEqual(['p1']);
    expect(content.found).toHaveLength(1);
    expect(content.found[0]!.photos).toEqual([
      { id: 'p1', role: 'other', caption: 'Lower right second molar', sheet: 't47' },
      { id: 'p2', role: 'other' },
    ]);
    expect(content.photos).toEqual([]);
  });

  it('a photo of a point about one tooth needs no caption: the line says the tooth', () => {
    const c = tooth47();
    c.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'p1', t: '47' }] });
    expect(make(c, { photoIds: ['p1'] }).found[0]!.photos).toEqual([{ id: 'p1', role: 'other', sheet: 't47' }]);
  });

  it('a photo is placed in the tooth\'s sheet once, however many points it is on, and is under both lines', () => {
    const c = tooth47();
    c.findings = [{ text: 'Deep cavity', flag: true }];
    c.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'p1' }], [pointKeyOfChip('Deep cavity')]: [{ id: 'p1', t: '47' }] });
    const content = make(c, { photoIds: ['p1'] });
    expect(ids(content.teeth!.items[0]!.foundPhotos)).toEqual(['p1']);
    expect(underLines(content).map(([, list]) => list)).toEqual([['p1'], ['p1']]);
    expect(content.found).toHaveLength(2);
    expect(pagePhotoIds(content)).toEqual(['p1']);
  });

  it('a photo that is also a step photo of that tooth is not repeated in the sheet\'s "What we found", but is under its line, and is not in the top group (it is under its step)', () => {
    const c = tooth47();
    let j = setStepTeeth(undefined, 'p:0', 'Extractions', ['47']);
    j = addStepPhoto(j, 'p:0', 'Extractions', 'p1', 'before');
    c.journey = j;
    c.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'p1' }, { id: 'p2' }] });
    const content = make(c, { photoIds: ['p1', 'p2'] });
    const t = content.teeth!.items[0]!;
    expect(ids(t.photos)).toEqual(['p1']);
    expect(ids(t.foundPhotos)).toEqual(['p2']);
    expect(ids(content.found[0]!.photos)).toEqual(['p1', 'p2']);
    expect(content.found[0]!.photos![0]!.sheet).toBe('t47');
    expect(content.photos).toEqual([]);
    expect(pagePhotoIds(content).sort()).toEqual(['p1', 'p2']);
  });

  it('a cover photo linked to a finding is under its line, with the cover\'s role', () => {
    const c = tooth47();
    c.heroId = 'p1';
    c.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'p1' }] });
    const content = make(c, { photoIds: ['p1'], photos: [{ ...meta('p1', 0), cover: true }, ...PHOTOS.slice(1)] });
    expect(ids(content.found[0]!.photos)).toEqual(['p1']);
    expect(content.teeth!.items[0]!.foundPhotos).toEqual([{ id: 'p1', role: 'other' }]);
    expect(content.photos).toEqual([]);
    expect(pagePhotoIds(content)).toEqual(['p1']);
  });

  it('with two findings on the tooth each photo is under its own line; the sheet captions them with their line\'s words, with one finding it says nothing', () => {
    const c = ortho();
    c.widgets = { teeth: findingsChart({ '47': ['caries.deep', 'missing'] }), teethPlan: planChart({ '47': ['rct'] }) };
    c.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'p1' }], 'i:teeth|missing': [{ id: 'p2' }] });
    const content = make(c, { photoIds: ['p1', 'p2'] });
    expect(content.found).toHaveLength(2);
    expect(content.found.map((l) => ids(l.photos)).sort()).toEqual([['p1'], ['p2']]);
    const t = content.teeth!.items[0]!;
    expect(t.found).toHaveLength(2);
    const line = (end: string) => t.found.find((l) => l.key.endsWith(end))!;
    expect(t.foundPhotos).toEqual(t.found.map((l) => ({ id: l === line('caries.deep') ? 'p1' : 'p2', role: 'other', caption: l.text })));
    const single = tooth47();
    single.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'p1' }] });
    expect(make(single, { photoIds: ['p1'] }).teeth!.items[0]!.foundPhotos).toEqual([{ id: 'p1', role: 'other' }]);
  });

  it('a tooth that has no sheet (only a finding, no plan, no step) still has its photo under the line, with no link', () => {
    const c = ortho();
    c.widgets = { teeth: findingsChart({ '36': ['caries.deep'] }) };
    c.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'p1' }] });
    const content = make(c, { photoIds: ['p1'] });
    expect(content.teeth).toBeUndefined();
    expect(content.found).toHaveLength(1);
    expect(content.found[0]!.photos).toEqual([{ id: 'p1', role: 'other' }]);
    expect(content.photos).toEqual([]);
  });

  it('with the mouth map switched off every diagnosis photo is still under its line', () => {
    const c = tooth47();
    c.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'p1' }] });
    const content = make(c, { photoIds: ['p1'], teeth: false });
    expect(content.teeth).toBeUndefined();
    expect(ids(content.found[0]!.photos)).toEqual(['p1']);
    expect(content.found[0]!.photos![0]!.sheet).toBeUndefined();
    expect(content.photos).toEqual([]);
  });

  it('says its words in Arabic too: the caption and the line', () => {
    const c = ortho();
    c.widgets = { teeth: findingsChart({ '36': ['caries.deep'], '37': ['caries.deep'] }) };
    c.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'p1', t: '36' }] });
    const ar = make(c, { photoIds: ['p1'], lang: 'ar' });
    expect(ar.found[0]!.photos![0]!.caption).toMatch(/\p{Script=Arabic}/u);
    expect(ar.found[0]!.text).toMatch(/\p{Script=Arabic}/u);
  });
});

describe('a photo of a group of teeth', () => {
  it('a photo with no tooth of a point about exactly an arch is under its line and opens that group\'s sheet', () => {
    const c = ortho();
    c.widgets = { teeth: findingsChart(on(UPPER, 'caries')), teethPlan: planChart(on(UPPER, 'splint')) };
    c.pointPhotos = links({ 'i:teeth|caries': [{ id: 'p1' }] });
    const content = make(c, { photoIds: ['p1'] });
    expect(content.teeth!.groups!.map((g) => g.id)).toEqual(['upper']);
    expect(ids(content.teeth!.groups![0]!.foundPhotos)).toEqual(['p1']);
    expect(content.found[0]!.photos).toEqual([{ id: 'p1', role: 'other', sheet: 'g-upper' }]);
    expect(content.photos).toEqual([]);
  });

  it('a full-mouth point without a sheet for its group has its photo under the line with no link', () => {
    const c = ortho();
    c.widgets = { teeth: findingsChart(on(ALL, 'caries')) };
    c.pointPhotos = links({ 'i:teeth|caries': [{ id: 'p1' }] });
    const content = make(c, { photoIds: ['p1'] });
    expect(content.teeth).toBeUndefined();
    expect(content.found[0]!.photos).toEqual([{ id: 'p1', role: 'other' }]);
  });

  it('a photo taken for one tooth of a group point opens that tooth\'s sheet when it has one, the other opens the group\'s; the tooth\'s name is the caption', () => {
    const c = ortho();
    c.widgets = { teeth: findingsChart(on(UPPER, 'caries')), teethPlan: planChart({ ...on(UPPER, 'splint'), '16': ['splint', 'crown'] }) };
    c.pointPhotos = links({ 'i:teeth|caries': [{ id: 'p1', t: '16' }, { id: 'p2' }] });
    const content = make(c, { photoIds: ['p1', 'p2'] });
    expect(ids(content.teeth!.items.find((t) => t.fdi === '16')!.foundPhotos)).toEqual(['p1']);
    expect(ids(content.teeth!.groups![0]!.foundPhotos)).toEqual(['p2']);
    expect(content.found[0]!.photos).toEqual([
      { id: 'p1', role: 'other', caption: 'Upper right first molar', sheet: 't16' },
      { id: 'p2', role: 'other', sheet: 'g-upper' },
    ]);
  });
});

describe('a photo of a typed problem, a typed key finding and scattered teeth', () => {
  it('photos of a point with several scattered teeth and no tooth of their own are under its line, in no sheet', () => {
    const c = ortho();
    c.widgets = { teeth: findingsChart({ '46': ['caries.deep'], '47': ['caries.deep'] }), teethPlan: planChart({ '47': ['rct'] }) };
    c.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'p1' }] });
    const content = make(c, { photoIds: ['p1'] });
    expect(content.found[0]!.photos).toEqual([{ id: 'p1', role: 'other' }]);
    expect(content.teeth!.items[0]!.foundPhotos).toBeUndefined();
  });

  it('a typed problem\'s photo is under its own line, whichever place the line has in the list, and the other lines have none', () => {
    const c = ortho();
    c.problem = { '0': [{ text: 'Mouth breather', hl: false }, { text: 'Gum recession', hl: false }, { text: 'Crowding', hl: false }] };
    c.pointPhotos = links({ [pointKeyOfChip('Gum recession')]: [{ id: 'p1' }], [pointKeyOfChip('Mouth breather')]: [{ id: 'p2' }] });
    const content = make(c, { photoIds: ['p1', 'p2'] });
    expect(content.found).toHaveLength(3);
    // the dentist's order of the list is kept
    expect(content.found.map((l) => ids(l.photos))).toEqual([['p2'], ['p1'], []]);
    expect(content.found[2]!.photos).toBeUndefined();
    expect(content.photos).toEqual([]);
  });

  it('a typed problem with no tooth has no caption and no link', () => {
    const c = ortho();
    c.problem = { '0': [{ text: 'Gum recession', hl: false }] };
    c.pointPhotos = links({ [pointKeyOfChip('Gum recession')]: [{ id: 'p1' }] });
    expect(make(c, { photoIds: ['p1'] }).found[0]!.photos).toEqual([{ id: 'p1', role: 'other' }]);
  });

  it('a typed KEY finding with no problem chip gets a line of its own with its photos, worded as typed, and the dentist\'s own wording works on it', () => {
    const c = ortho();
    c.findings = [{ text: 'Suspected fracture', flag: true }];
    c.pointPhotos = links({ [pointKeyOfChip('Suspected fracture')]: [{ id: 'p1' }] });
    const content = make(c, { photoIds: ['p1'] });
    expect(content.found).toHaveLength(1);
    expect(content.found[0]!.text).toBe('Suspected fracture');
    expect(content.found[0]!.photos).toEqual([{ id: 'p1', role: 'other' }]);
    expect(content.photos).toEqual([]);
    expect(previewLines(content)[0]!.lines.map((l) => l.text)).toEqual(['Suspected fracture']);
    const own = make(c, { photoIds: ['p1'], say: { [content.found[0]!.key]: 'A crack we are watching' } });
    expect(own.found[0]).toMatchObject({ text: 'A crack we are watching', source: 'edited' });
  });

  it('a finding without a ticked photo gets no extra line', () => {
    const c = ortho();
    c.findings = [{ text: 'Suspected fracture', flag: true }];
    c.pointPhotos = links({ [pointKeyOfChip('Suspected fracture')]: [{ id: 'p1' }] });
    expect(make(c, { photoIds: ['p2'] }).found).toEqual([]);
  });

  it('a photo of two problems is under both of them, and counted once', () => {
    const c = ortho();
    c.problem = { '0': [{ text: 'Gum recession', hl: false }, { text: 'Mouth breather', hl: false }] };
    c.pointPhotos = links({ [pointKeyOfChip('Gum recession')]: [{ id: 'p1' }], [pointKeyOfChip('Mouth breather')]: [{ id: 'p1' }, { id: 'p2' }] });
    const content = make(c, { photoIds: ['p1', 'p2'] });
    expect(content.found.map((l) => ids(l.photos))).toEqual([['p1'], ['p1', 'p2']]);
    expect(pagePhotoIds(content).sort()).toEqual(['p1', 'p2']);
  });

  it('a photo linked to the same problem twice is under it once', () => {
    const c = ortho();
    c.problem = { '0': [{ text: 'Gum recession', hl: false }] };
    c.pointPhotos = links({ [pointKeyOfChip('Gum recession')]: [{ id: 'p1' }, { id: 'p1' }] });
    expect(ids(make(c, { photoIds: ['p1'] }).found[0]!.photos)).toEqual(['p1']);
  });

  it('the before and the after of the case keep their role under a line', () => {
    const c = ortho();
    c.problem = { '0': [{ text: 'Gum recession', hl: false }] };
    c.beforeIds = ['p1'];
    c.afterIds = ['p2'];
    c.pointPhotos = links({ [pointKeyOfChip('Gum recession')]: [{ id: 'p1' }, { id: 'p2' }] });
    const content = make(c, { photoIds: ['p1', 'p2'], photos: PHOTOS.map((p) => ({ ...p, category: p.id === 'p1' ? 'before' : p.id === 'p2' ? 'after' : p.category })) });
    expect(content.found[0]!.photos!.map((p) => p.role)).toEqual(['before', 'after']);
  });
});

describe('the general group at the top: picture A (shipped) and picture B', () => {
  /** p1 on the cavity, p2 on a step, p3 and p4 on nothing (the general situation). */
  function mixed(): CaseRecord {
    const c = tooth47();
    c.journey = addStepPhoto(undefined, 'p:0', 'Extractions', 'p2', 'during');
    c.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'p1' }] });
    return c;
  }

  it('A: holds only the photos that are linked to no problem and on no step, in the dentist\'s order', () => {
    const content = make(mixed(), { photoIds: ['p4', 'p1', 'p3', 'p2'] });
    expect(ids(content.photos)).toEqual(['p4', 'p3']);
    expect(ids(content.found[0]!.photos)).toEqual(['p1']);
    expect(ids(content.stages[0]!.steps[0]!.photos)).toEqual(['p2']);
    // nothing is shown twice in the section
    const shown = [...ids(content.photos), ...content.found.flatMap((l) => ids(l.photos)), ...content.stages.flatMap((s) => s.steps.flatMap((x) => ids(x.photos)))];
    expect(new Set(shown).size).toBe(shown.length);
  });

  it('A: a photo on a skipped or missing step is not "on a step", it stays in the top group', () => {
    const c = mixed();
    c.journey = addStepPhoto(undefined, 'p:0', 'No such step', 'p2', 'during');
    expect(ids(make(c, { photoIds: ['p2', 'p3'] }).photos)).toEqual(['p2', 'p3']);
  });

  it('B: holds every ticked photo as well, the linked ones again under their problems', () => {
    const content = make(mixed(), { photoIds: ['p4', 'p1', 'p3', 'p2'], everyPhotoAtTop: true });
    expect(ids(content.photos)).toEqual(['p4', 'p1', 'p3', 'p2']);
    expect(ids(content.found[0]!.photos)).toEqual(['p1']);
    expect(ids(content.stages[0]!.steps[0]!.photos)).toEqual(['p2']);
    expect(pagePhotoIds(content).sort()).toEqual(['p1', 'p2', 'p3', 'p4']);
  });

  it('a case with no linked photo and no step photo has the same top group in A and in B', () => {
    const c = tooth47();
    expect(ids(make(c, { photoIds: ['p3', 'p4'] }).photos)).toEqual(['p3', 'p4']);
    expect(hashOne(make(c, { photoIds: ['p3', 'p4'] }))).toBe(hashOne(make(c, { photoIds: ['p3', 'p4'], everyPhotoAtTop: true })));
  });
});

describe('the fingerprint and the helpers', () => {
  it('changes when a diagnosis photo is ticked and when its place changes, and is the old one when none is ticked', () => {
    const c = tooth47();
    const none = hashOne(make(c, { photoIds: [] }));
    c.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'p1' }, { id: 'p2' }] });
    expect(hashOne(make(c, { photoIds: [] }))).toBe(none);
    const one = hashOne(make(c, { photoIds: ['p1'] }));
    expect(one).not.toBe(none);
    expect(hashOne(make(c, { photoIds: ['p1', 'p2'] }))).not.toBe(one);
    expect(hashOne(make(c, { photoIds: ['p1'] }))).toBe(one);
    // the place changes: the same photo for another tooth of the point
    c.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'p1', t: '36' }] });
    expect(hashOne(make(c, { photoIds: ['p1'] }))).not.toBe(one);
  });

  it('a photo that is not linked to a point keeps its old place and hash', () => {
    const c = tooth47();
    const a = hashOne(make(c, { photoIds: ['p3'] }));
    c.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'p1' }] });
    const content = make(c, { photoIds: ['p3'] });
    expect(ids(content.photos)).toEqual(['p3']);
    expect(hashOne(content)).toBe(a);
  });

  it('a link to a photo that is gone is skipped', () => {
    const c = tooth47();
    c.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'gone' }, { id: 'p1' }] });
    const content = make(c, { photoIds: ['gone', 'p1'] });
    expect(ids(content.teeth!.items[0]!.foundPhotos)).toEqual(['p1']);
    expect(ids(content.found[0]!.photos)).toEqual(['p1']);
  });

  it('withPhotos takes a diagnosis photo out of every place, and drops the field when none is left (a line made for its photos stays, with none)', () => {
    const c = ortho();
    c.widgets = { teeth: findingsChart({ '47': ['caries.deep'], '36': ['caries.deep'] }), teethPlan: planChart({ '47': ['rct'] }) };
    c.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'p1', t: '47' }, { id: 'p2' }, { id: 'p3', t: '36' }] });
    const content = make(c, { photoIds: ['p1', 'p2', 'p3'] });
    expect(pagePhotoIds(content).sort()).toEqual(['p1', 'p2', 'p3']);
    const cut = withPhotos(content, new Set(['p3']));
    expect(cut.teeth!.items[0]!.foundPhotos).toBeUndefined();
    expect('foundPhotos' in cut.teeth!.items[0]!).toBe(false);
    expect(ids(cut.found[0]!.photos)).toEqual(['p3']);
    expect(pagePhotoIds(cut)).toEqual(['p3']);
    const none = withPhotos(content, new Set());
    expect(none.found).toHaveLength(1);
    expect('photos' in none.found[0]!).toBe(false);
  });
});
