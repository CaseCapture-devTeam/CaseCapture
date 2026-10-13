import { beforeAll, describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { fixtureCase } from '@/features/export/preview/fixtures';
import type { CaseRecord } from '@/domain/types';
import { loadWordingOf } from './build';
import { findingPhotoIds, hashOfContent, patientPageContent, previewLines, withPhotos, type ContentOptions, type PageContent } from './content';
import { renderPatientPage } from './template';
import { copyOf } from './testKit';
import type { PageWording } from './wording';

/** "What we found" lists the PROBLEMS; the points that are findings come after them under "Also noted", never worded as a problem, and a finding keeps its photos. */
let wording: PageWording | null = null;
beforeAll(async () => {
  wording = await loadWordingOf('ortho', ['ortho']);
});

const meta = (id: string, order: number) => ({ id, category: 'diagnosis', order, cover: false });
const PHOTOS = ['p1', 'p2', 'p3'].map((id, i) => meta(id, i));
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

/** An orthodontic case: "Convex profile" and "Spacing" (problems), "Straight profile" (a finding by the app's guess). */
function ortho(): CaseRecord {
  const { c } = fixtureCase('ortho');
  c.problem = {
    '2': [{ text: 'Spacing', hl: false }],
    '3': [
      { text: 'Straight profile', hl: false },
      { text: 'Convex profile', hl: false },
    ],
  };
  c.findings = [];
  c.plan = [];
  c.steps = { '0': [{ text: 'Bond upper', hl: false }], '1': [], '2': [] };
  c.widgets = {};
  c.journey = undefined;
  c.pointPhotos = undefined;
  c.pointKinds = undefined;
  return c;
}
const make = (c: CaseRecord, over: Partial<ContentOptions> = {}): PageContent => patientPageContent(c, getSpecialty('ortho'), wording, opts(over));
const texts = (list: ReadonlyArray<{ text: string }> | undefined) => (list ?? []).map((l) => l.text);

describe('two groups on the page', () => {
  it('the problems are in "found", the findings in "alsoNoted", in the dentist\'s order, each line once', () => {
    const content = make(ortho());
    expect(content.found.map((l) => l.key)).toEqual(['f:spacing', 'f:convex profile']);
    expect(content.alsoNoted?.map((l) => l.key)).toEqual(['f:straight profile']);
    // the finding is worded in plain words, not as a problem, and not among the problems
    expect(texts(content.alsoNoted)).toEqual(['Seen from the side, your face is straight and balanced']);
    expect(texts(content.found)).not.toContain('Seen from the side, your face is straight and balanced');
  });

  it('a case with no finding has no alsoNoted field at all (its content and hash are what they always were)', () => {
    const c = ortho();
    c.problem = { '2': [{ text: 'Spacing', hl: false }] };
    const content = make(c);
    expect('alsoNoted' in content).toBe(false);
    expect(content.found).toHaveLength(1);
  });

  it('the dentist\'s flip moves a line between the groups, the line key stays, and his own wording survives the flip', () => {
    const c = ortho();
    const say = { 'f:straight profile': 'Your profile is nicely straight', 'f:convex profile': 'Your profile curves outwards' };
    const before = make(c, { say });
    expect(before.alsoNoted![0]).toMatchObject({ key: 'f:straight profile', text: 'Your profile is nicely straight', source: 'edited' });
    c.pointKinds = { v: 1, k: { 'c:straight profile': 'p', 'c:convex profile': 'f' } };
    const after = make(c, { say });
    expect(after.found.find((l) => l.key === 'f:straight profile')).toMatchObject({ text: 'Your profile is nicely straight', source: 'edited' });
    expect(after.alsoNoted!.find((l) => l.key === 'f:convex profile')).toMatchObject({ text: 'Your profile curves outwards', source: 'edited' });
    expect(after.found.map((l) => l.key)).toEqual(['f:spacing', 'f:straight profile']);
    expect(after.alsoNoted!.map((l) => l.key)).toEqual(['f:convex profile']);
  });

  it('flipping a point changes what the patient would read (the hash), and flipping back restores it', () => {
    const c = ortho();
    const h = (x: CaseRecord) => hashOfContent({ en: make(x), ar: make(x, { lang: 'ar' }) });
    const base = h(c);
    expect(h({ ...c, pointKinds: { v: 1, k: { 'c:straight profile': 'p' } } })).not.toBe(base);
    expect(h({ ...c, pointKinds: { v: 1, k: { 'c:straight profile': 'f' } } })).toBe(base);
  });

  it('the Arabic copy has the same two groups with the same keys', () => {
    const content = make(ortho(), { lang: 'ar' });
    expect(content.found.map((l) => l.key)).toEqual(['f:spacing', 'f:convex profile']);
    expect(content.alsoNoted!.map((l) => l.key)).toEqual(['f:straight profile']);
    expect(content.alsoNoted![0]!.text).toBe('يبدو الوجه من الجانب مستقيمًا ومتوازنًا');
  });
});

describe('a finding keeps its photos', () => {
  it('a ticked photo linked to a finding sits under its line in "alsoNoted", counts as a diagnosis photo, and is not in the top group', () => {
    const c = ortho();
    c.pointPhotos = { v: 1, points: { 'c:straight profile': [{ id: 'p1' }], 'c:convex profile': [{ id: 'p2' }] } };
    const content = make(c, { photoIds: ['p1', 'p2', 'p3'] });
    expect(content.alsoNoted![0]!.photos?.map((p) => p.id)).toEqual(['p1']);
    expect(content.found.find((l) => l.key === 'f:convex profile')!.photos?.map((p) => p.id)).toEqual(['p2']);
    expect(content.photos.map((p) => p.id)).toEqual(['p3']);
    expect(findingPhotoIds(content).sort()).toEqual(['p1', 'p2']);
  });

  it('leaving a photo out of the page takes it off the finding line too', () => {
    const c = ortho();
    c.pointPhotos = { v: 1, points: { 'c:straight profile': [{ id: 'p1' }] } };
    const content = make(c, { photoIds: ['p1'] });
    const kept = withPhotos(content, new Set<string>());
    expect(kept.alsoNoted![0]).not.toHaveProperty('photos');
  });

  it('"what the patient will read" shows the two groups, the problems first', () => {
    const groups = previewLines(make(ortho()));
    expect(groups.map((g) => g.id).slice(0, 2)).toEqual(['found', 'alsoNoted']);
    expect(groups[0]!.lines.map((l) => l.key)).toEqual(['f:spacing', 'f:convex profile']);
    expect(groups[1]!.lines.map((l) => l.key)).toEqual(['f:straight profile']);
  });
});

describe('the page', () => {
  const html = (c: CaseRecord) => renderPatientPage({ en: make(c), ar: make(c, { lang: 'ar' }) }, {}, { origin: 'https://app.test' });
  const foundOf = (page: string, lang: 'en' | 'ar') => {
    const copy = copyOf(page, lang);
    const from = copy.indexOf(`id="${lang}-h-found"`);
    return copy.slice(from, copy.indexOf('</section>', from));
  };

  it('lists the problems, then a small heading "Also noted" and the findings in a quieter list', () => {
    const section = foundOf(html(ortho()), 'en');
    expect(section).toContain('<h3 class="sub" id="en-h-noted">Also noted</h3>');
    expect(section.indexOf('There are gaps between your teeth')).toBeGreaterThan(-1);
    expect(section.indexOf('There are gaps between your teeth')).toBeLessThan(section.indexOf('Also noted'));
    const noted = section.indexOf('Also noted');
    expect(section.indexOf('Seen from the side, your face is straight')).toBeGreaterThan(noted);
    expect(section.indexOf('Seen from the side, your face curves outwards')).toBeLessThan(noted);
    expect(section).toContain('<ul class="lines quiet">');
  });

  it('is in Arabic with its own heading, and a case with only problems prints no such heading', () => {
    expect(foundOf(html(ortho()), 'ar')).toContain('ملاحظات أخرى');
    const c = ortho();
    c.problem = { '2': [{ text: 'Spacing', hl: false }] };
    expect(html(c)).not.toContain('Also noted');
    expect(html(c)).not.toContain('class="lines quiet"');
  });

  it('a case with only findings still has its "What we found" section', () => {
    const c = ortho();
    c.problem = { '3': [{ text: 'Straight profile', hl: false }] };
    const section = foundOf(html(c), 'en');
    expect(section).toContain('Also noted');
    expect(section).toContain('Seen from the side, your face is straight');
  });
});
