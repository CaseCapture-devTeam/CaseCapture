import { beforeAll, describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { fixtureCase } from '@/features/export/preview/fixtures';
import type { CaseRecord, PointPhotos } from '@/domain/types';
import { loadWordingOf } from './build';
import { patientPageContent, type ContentOptions, type PageContent } from './content';
import type { PageWording } from './wording';

let wording: PageWording | null = null;
beforeAll(async () => {
  wording = await loadWordingOf('ortho', ['ortho']);
});

const meta = (id: string, order: number) => ({ id, category: 'diagnosis', order, cover: false });
const PHOTOS = ['p1', 'p2', 'p3', 'p4'].map((id, i) => meta(id, i));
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
const findingsChart = (teeth: Record<string, string[]>, extra: Record<string, unknown> = {}) => ({
  formatVersion: 1,
  system: 'FDI',
  dentition: 'permanent',
  teeth: Object.fromEntries(Object.entries(teeth).map(([f, s]) => [f, { status: s }])),
  ...extra,
});
const planChart = (teeth: Record<string, string[]>) => ({ formatVersion: 1, teeth: Object.fromEntries(Object.entries(teeth).map(([f, p]) => [f, { plan: p }])) });
const links = (points: PointPhotos['points']): PointPhotos => ({ v: 1, points });
const ids = (list: ReadonlyArray<{ id: string }> | undefined) => (list ?? []).map((x) => x.id);

function ortho(): CaseRecord {
  const { c } = fixtureCase('ortho');
  c.problem = {};
  c.findings = [];
  c.plan = [];
  c.steps = { '0': [{ text: 'Extractions', hl: false }], '1': [], '2': [] };
  c.widgets = {};
  c.journey = undefined;
  c.pointPhotos = undefined;
  return c;
}
const make = (c: CaseRecord, over: Partial<ContentOptions> = {}): PageContent => patientPageContent(c, getSpecialty('ortho'), wording, opts(over));
/** The photos under each line of "What we found", the ids of each line in the order of the lines. */
const underLines = (content: PageContent) => content.found.filter((l) => l.photos).map((l) => ids(l.photos));

describe('the patient page, for a finding on teeth chosen one by one', () => {
  const chart = () => ({ teeth: findingsChart({ '46': ['caries.deep'], '47': ['caries.deep'] }), teethPlan: planChart({ '46': ['rct'], '47': ['rct'] }) });

  it('each tooth is a line of its own with its own photos, and a photo opens its own tooth\'s sheet', () => {
    const c = ortho();
    c.widgets = chart();
    c.pointPhotos = links({ 'i:teeth|caries.deep@46': [{ id: 'p1' }], 'i:teeth|caries.deep@47': [{ id: 'p2' }, { id: 'p3' }] });
    const content = make(c, { photoIds: ['p1', 'p2', 'p3'] });
    expect(content.found).toHaveLength(2);
    // (the chart reads the lower right from 48 to 41: 47 comes before 46)
    expect(underLines(content)).toEqual([['p2', 'p3'], ['p1']]);
    expect(content.found.map((l) => l.photos!.map((p) => p.sheet))).toEqual([['t47', 't47'], ['t46']]);
    expect(ids(content.teeth!.items.find((t) => t.fdi === '46')!.foundPhotos)).toEqual(['p1']);
    expect(ids(content.teeth!.items.find((t) => t.fdi === '47')!.foundPhotos)).toEqual(['p2', 'p3']);
    // the photos are shown with their lines, not again in the top group
    expect(content.photos).toEqual([]);
  });

  it('teeth chosen TOGETHER stay one line, as before', () => {
    const c = ortho();
    c.widgets = { ...chart(), teeth: findingsChart({ '46': ['caries.deep'], '47': ['caries.deep'] }, { _groups: { 'caries.deep': [['46', '47']] } }) };
    c.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'p1', t: '47' }, { id: 'p2' }] });
    const content = make(c, { photoIds: ['p1', 'p2'] });
    expect(content.found).toHaveLength(1);
    expect(underLines(content)).toEqual([['p1', 'p2']]);
  });

  it('an older case (its photos on the option\'s one row) reads row by row: the photo of a tooth on that tooth\'s line, a photo of none on the first line', () => {
    const c = ortho();
    c.widgets = chart();
    c.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'p1', t: '46' }, { id: 'p2' }] });
    const content = make(c, { photoIds: ['p1', 'p2'] });
    expect(content.found).toHaveLength(2);
    expect(underLines(content)).toEqual([['p2'], ['p1']]);
  });
});
