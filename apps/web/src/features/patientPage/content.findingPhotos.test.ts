import { beforeAll, describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { addStepPhoto, setStepTeeth } from '@/features/cases/journey';
import { pointKeyOfChip } from '@/features/cases/pointPhotos';
import type { CaseRecord, PointPhotos } from '@/domain/types';
import { ARCH_ORDER, teethOf } from '@/features/specialties/widgets/teeth/numbering';
import { loadWordingOf } from './build';
import { findingPhotoIds, pagePhotoIds, patientPageContent, withPhotos, type ContentOptions, type PageContent } from './content';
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
const findingsChart = (teeth: Record<string, string[]>) => ({ formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: Object.fromEntries(Object.entries(teeth).map(([f, s]) => [f, { status: s }])) });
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

/** Tooth 47 has a deep cavity and a planned root canal (so it has a panel); its cavity is the point `i:teeth|caries.deep`. */
function tooth47(): CaseRecord {
  const c = ortho();
  c.widgets = { teeth: findingsChart({ '47': ['caries.deep'] }), teethPlan: planChart({ '47': ['rct'] }) };
  return c;
}

describe('diagnosis photos in the story of a tooth', () => {
  it('a ticked photo of a point about exactly one tooth sits in that tooth\'s panel, and is also in the general group of photos', () => {
    const c = tooth47();
    c.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'p1' }, { id: 'p2' }] });
    const content = make(c, { photoIds: ['p1'] });
    expect(content.teeth!.items.map((t) => t.fdi)).toEqual(['47']);
    expect(content.teeth!.items[0]!.foundPhotos).toEqual([{ id: 'p1', role: 'other', line: 'tooth:47:f:caries.deep' }]);
    expect(ids(content.photos)).toEqual(['p1']);
    expect(content.foundPhotos).toBeUndefined();
    expect(pagePhotoIds(content)).toEqual(['p1']);
    expect(findingPhotoIds(content)).toEqual(['p1']);
  });

  it('a photo the dentist did not tick is absent everywhere, and the page is exactly the page without any link', () => {
    const c = tooth47();
    const bare = make(c, { photoIds: [] });
    c.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'p1' }, { id: 'p2' }] });
    const content = make(c, { photoIds: [] });
    expect(JSON.stringify(content)).not.toContain('foundPhotos');
    expect(hashOne(content)).toBe(hashOne(bare));
  });

  it('the link\'s own tooth wins: a photo taken for 47 on a point of several teeth is 47\'s, a photo with no tooth of that point is the general one', () => {
    const c = ortho();
    c.widgets = { teeth: findingsChart({ '46': ['caries.deep'], '47': ['caries.deep'] }), teethPlan: planChart({ '47': ['rct'] }) };
    c.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'p1', t: '47' }, { id: 'p2' }] });
    const content = make(c, { photoIds: ['p1', 'p2'] });
    expect(ids(content.teeth!.items.find((t) => t.fdi === '47')!.foundPhotos)).toEqual(['p1']);
    expect(ids(content.foundPhotos)).toEqual(['p2']);
    // every ticked photo is in the general group as well, in the order they were ticked
    expect(ids(content.photos)).toEqual(['p1', 'p2']);
  });

  it('a photo is placed on the tooth once, however many points it is on', () => {
    const c = tooth47();
    c.findings = [{ text: 'Deep cavity', flag: true }];
    c.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'p1' }], [pointKeyOfChip('Deep cavity')]: [{ id: 'p1', t: '47' }] });
    const content = make(c, { photoIds: ['p1'] });
    expect(ids(content.teeth!.items[0]!.foundPhotos)).toEqual(['p1']);
    expect(content.foundPhotos).toBeUndefined();
  });

  it('a photo that is also a step photo of that tooth is not repeated in its "What we found"', () => {
    const c = tooth47();
    let j = setStepTeeth(undefined, 'p:0', 'Extractions', ['47']);
    j = addStepPhoto(j, 'p:0', 'Extractions', 'p1', 'before');
    c.journey = j;
    c.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'p1' }, { id: 'p2' }] });
    const content = make(c, { photoIds: ['p1', 'p2'] });
    const t = content.teeth!.items[0]!;
    expect(ids(t.photos)).toEqual(['p1']);
    expect(ids(t.foundPhotos)).toEqual(['p2']);
    // the step photo stays under its step and in the general group; so does the finding photo
    expect(ids(content.photos)).toEqual(['p1', 'p2']);
    expect(pagePhotoIds(content).sort()).toEqual(['p1', 'p2']);
  });

  it('a cover photo linked to a finding is in the general group AND in the story of its finding', () => {
    const c = tooth47();
    c.heroId = 'p1';
    c.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'p1' }] });
    const content = make(c, { photoIds: ['p1'], photos: [{ ...meta('p1', 0), cover: true }, ...PHOTOS.slice(1)] });
    expect(ids(content.photos)).toEqual(['p1']);
    expect(content.teeth!.items[0]!.foundPhotos).toEqual([{ id: 'p1', role: 'other', line: 'tooth:47:f:caries.deep' }]);
    expect(content.foundPhotos).toBeUndefined();
    expect(pagePhotoIds(content)).toEqual(['p1']);
  });

  it('with two findings on the tooth each photo says its finding\'s line; with one finding it says nothing (the line above does)', () => {
    const c = ortho();
    c.widgets = { teeth: findingsChart({ '47': ['caries.deep', 'missing'] }), teethPlan: planChart({ '47': ['rct'] }) };
    c.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'p1' }], 'i:teeth|missing': [{ id: 'p2' }] });
    const t = make(c, { photoIds: ['p1', 'p2'] }).teeth!.items[0]!;
    expect(t.found).toHaveLength(2);
    // in the order of the lines of the panel, each with its own line's words
    const line = (end: string) => t.found.find((l) => l.key.endsWith(end))!;
    expect(t.foundPhotos).toEqual(t.found.map((l) => ({ id: l === line('caries.deep') ? 'p1' : 'p2', role: 'other', caption: l.text, line: l.key })));
    const single = tooth47();
    single.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'p1' }] });
    expect(make(single, { photoIds: ['p1'] }).teeth!.items[0]!.foundPhotos).toEqual([{ id: 'p1', role: 'other', line: 'tooth:47:f:caries.deep' }]);
  });

  it('a tooth that is not listed (only a finding, no plan, no step) does not get a panel for a photo: the photo goes to the general "What we found", named by the tooth', () => {
    const c = ortho();
    c.widgets = { teeth: findingsChart({ '36': ['caries.deep'] }) };
    c.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'p1' }] });
    const content = make(c, { photoIds: ['p1'] });
    expect(content.teeth).toBeUndefined();
    expect(content.foundPhotos).toEqual([{ id: 'p1', role: 'other', caption: 'Lower left first molar' }]);
    // the general group holds it with the same words
    expect(content.photos).toEqual([{ id: 'p1', role: 'other', caption: 'Lower left first molar' }]);
  });

  it('with the mouth map switched off every diagnosis photo is in the general "What we found"', () => {
    const c = tooth47();
    c.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'p1' }] });
    const content = make(c, { photoIds: ['p1'], teeth: false });
    expect(content.teeth).toBeUndefined();
    expect(ids(content.foundPhotos)).toEqual(['p1']);
  });

  it('says its words in Arabic too', () => {
    const c = ortho();
    c.widgets = { teeth: findingsChart({ '36': ['caries.deep'] }) };
    c.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'p1' }] });
    const ar = make(c, { photoIds: ['p1'], lang: 'ar' });
    expect(ar.foundPhotos![0]!.caption).toMatch(/\p{Script=Arabic}/u);
  });
});

describe('diagnosis photos of a group of teeth', () => {
  it('a photo with no tooth of a point about exactly an arch sits in that group\'s panel', () => {
    const c = ortho();
    c.widgets = { teeth: findingsChart(on(UPPER, 'caries')), teethPlan: planChart(on(UPPER, 'splint')) };
    c.pointPhotos = links({ 'i:teeth|caries': [{ id: 'p1' }] });
    const content = make(c, { photoIds: ['p1'] });
    expect(content.teeth!.groups!.map((g) => g.id)).toEqual(['upper']);
    expect(ids(content.teeth!.groups![0]!.foundPhotos)).toEqual(['p1']);
    expect(content.foundPhotos).toBeUndefined();
    expect(ids(content.photos)).toEqual(['p1']);
  });

  it('a full-mouth point without a panel for its group goes to the general section', () => {
    const c = ortho();
    c.widgets = { teeth: findingsChart(on(ALL, 'caries')) };
    c.pointPhotos = links({ 'i:teeth|caries': [{ id: 'p1' }] });
    const content = make(c, { photoIds: ['p1'] });
    expect(content.teeth).toBeUndefined();
    expect(ids(content.foundPhotos)).toEqual(['p1']);
  });

  it('a photo taken for one tooth of a group point goes to that tooth when it has a panel', () => {
    const c = ortho();
    c.widgets = { teeth: findingsChart(on(UPPER, 'caries')), teethPlan: planChart({ ...on(UPPER, 'splint'), '16': ['splint', 'crown'] }) };
    c.pointPhotos = links({ 'i:teeth|caries': [{ id: 'p1', t: '16' }, { id: 'p2' }] });
    const content = make(c, { photoIds: ['p1', 'p2'] });
    expect(ids(content.teeth!.items.find((t) => t.fdi === '16')!.foundPhotos)).toEqual(['p1']);
    expect(ids(content.teeth!.groups![0]!.foundPhotos)).toEqual(['p2']);
  });
});

describe('diagnosis photos of a typed finding and of scattered teeth', () => {
  it('photos of a point with several scattered teeth and no tooth go to the general section', () => {
    const c = ortho();
    c.widgets = { teeth: findingsChart({ '46': ['caries.deep'], '47': ['caries.deep'] }), teethPlan: planChart({ '47': ['rct'] }) };
    c.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'p1' }] });
    const content = make(c, { photoIds: ['p1'] });
    expect(ids(content.foundPhotos)).toEqual(['p1']);
    expect(content.teeth!.items[0]!.foundPhotos).toBeUndefined();
  });

  it('a typed finding\'s photo goes under its line of the general "What we found" (the caption is that line when there are several)', () => {
    const c = ortho();
    c.problem = { '0': [{ text: 'Mouth breather', hl: false }, { text: 'Gum recession', hl: false }] };
    c.pointPhotos = links({ [pointKeyOfChip('Gum recession')]: [{ id: 'p1' }], [pointKeyOfChip('Mouth breather')]: [{ id: 'p2' }] });
    const content = make(c, { photoIds: ['p1', 'p2'] });
    expect(content.found.map((l) => l.text).length).toBeGreaterThan(1);
    const [first, second] = content.foundPhotos ?? [];
    // in the order of the lines, each with its line's words
    expect(ids(content.foundPhotos)).toEqual(['p2', 'p1']);
    expect(first!.caption).toBe(content.found.find((l) => l.key.includes('breather'))!.text);
    expect(second!.caption).toBe(content.found.find((l) => l.key.includes('recession'))!.text);
    // the general group lists them in the order they were ticked, with the same words
    expect(content.photos.map((p) => [p.id, p.caption])).toEqual([['p1', second!.caption], ['p2', first!.caption]]);
  });

  it('a typed finding that the page does not print has its photo with no words at all', () => {
    const c = ortho();
    c.findings = [{ text: 'Suspected fracture', flag: true }];
    c.pointPhotos = links({ [pointKeyOfChip('Suspected fracture')]: [{ id: 'p1' }] });
    const content = make(c, { photoIds: ['p1'] });
    expect(content.foundPhotos).toEqual([{ id: 'p1', role: 'other' }]);
    expect(JSON.stringify(content)).not.toContain('Suspected');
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
  });

  it('withPhotos takes a diagnosis photo out of every place, and drops the field when none is left', () => {
    const c = ortho();
    c.widgets = { teeth: findingsChart({ '47': ['caries.deep'], '36': ['caries.deep'] }), teethPlan: planChart({ '47': ['rct'] }) };
    c.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'p1', t: '47' }, { id: 'p2' }, { id: 'p3', t: '36' }] });
    const content = make(c, { photoIds: ['p1', 'p2', 'p3'] });
    expect(pagePhotoIds(content).sort()).toEqual(['p1', 'p2', 'p3']);
    const cut = withPhotos(content, new Set(['p3']));
    expect(cut.teeth!.items[0]!.foundPhotos).toBeUndefined();
    expect('foundPhotos' in cut.teeth!.items[0]!).toBe(false);
    expect(ids(cut.foundPhotos)).toEqual(['p3']);
    expect(pagePhotoIds(cut)).toEqual(['p3']);
  });
});
