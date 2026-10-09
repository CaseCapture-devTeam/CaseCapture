import { beforeAll, describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { addStepPhoto, cycleMark } from '@/features/cases/journey';
import type { CaseRecord, PointPhotos } from '@/domain/types';
import { loadWordingOf } from './build';
import { patientPageContent, withPhotos, type ContentOptions, type PageContent } from './content';
import { photoPlaces, placesOf, stageIsOpen } from './photoPlaces';
import { renderPatientPage } from './template';
import { copyOf } from './testKit';
import type { PageWording } from './wording';

/**
 * The ticked photos reach the patient where he can see them: a finding's photos beside its line in "What we found" (a row that opens the tooth's story), the photos of a
 * folded (finished) stage as a count and a strip on its closed line, and `photoPlaces` tells the dentist's dialog where each photo shows.
 */

let wording: PageWording | null = null;
beforeAll(async () => {
  wording = await loadWordingOf('ortho', ['ortho']);
});

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAD0lEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
const ids = ['s1', 's2', 's3', 's4', 'f1', 'f2', 'f3', 'g1', 'g2'];
const PHOTOS = ids.map((id, i) => ({ id, category: 'steps', order: i, cover: false }));
const IMAGES = Object.fromEntries(ids.map((id) => [id, PNG]));
const count = (html: string, needle: string) => html.split(needle).length - 1;
const links = (points: Record<string, Array<{ id: string; t?: string }>>): PointPhotos => ({ v: 1, points });
const planChart = (teeth: Record<string, string[]>) => ({ formatVersion: 1, teeth: Object.fromEntries(Object.entries(teeth).map(([f, p]) => [f, { plan: p }])) });
const findingsChart = (teeth: Record<string, string[]>) => ({ formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: Object.fromEntries(Object.entries(teeth).map(([f, s]) => [f, { status: s }])) });

/**
 * "Initial" (p:0) is FINISHED with three photos on its steps (Extractions: s1 before, s2 after; Bond upper: s3); "Active" (p:1) is the current stage with one photo (s4).
 * No finding photos unless `withFindings`.
 */
function ortho(withFindings = false): CaseRecord {
  const { c } = fixtureCase('ortho');
  c.problem = {};
  c.findings = [];
  c.plan = [];
  c.steps = { '0': [{ text: 'Extractions', hl: false }, { text: 'Bond upper', hl: false }], '1': [{ text: 'Space closure', hl: false }], '2': [] };
  c.widgets = {};
  c.beforeIds = [];
  c.afterIds = [];
  let j = addStepPhoto(undefined, 'p:0', 'Extractions', 's1', 'before');
  j = addStepPhoto(j, 'p:0', 'Extractions', 's2', 'after');
  j = addStepPhoto(j, 'p:0', 'Bond upper', 's3', 'after');
  j = addStepPhoto(j, 'p:1', 'Space closure', 's4', 'during');
  j = cycleMark(cycleMark(j, 'p:0', 'Extractions', 1), 'p:0', 'Bond upper', 2);
  c.journey = j;
  c.pointPhotos = undefined;
  if (withFindings) {
    // tooth 47 has a deep cavity and a planned root canal (so it has a story)
    c.widgets = { teeth: findingsChart({ '47': ['caries.deep'] }), teethPlan: planChart({ '47': ['rct'] }) };
    c.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'f1' }, { id: 'f2' }, { id: 'f3' }] });
  }
  return c;
}
const make = (c: CaseRecord, over: Partial<ContentOptions> = {}): PageContent =>
  patientPageContent(c, getSpecialty('ortho'), wording, {
    lang: 'en',
    photoIds: ids,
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
const render = (en: PageContent, ar: PageContent = { ...en, lang: 'ar' }) => renderPatientPage({ en: { ...en, lang: 'en' }, ar }, IMAGES, { origin: 'https://app.test' });
/** The page of a case in both languages (the Arabic copy is built from the case in Arabic). */
const bilingual = (c: CaseRecord, over: Partial<ContentOptions> = {}) => render(make(c, { ...over, lang: 'en' }), make(c, { ...over, lang: 'ar' }));
/** The "What we found" section of one copy. */
const foundSection = (html: string, lang: 'en' | 'ar') => {
  const copy = copyOf(html, lang);
  const from = copy.indexOf(`id="${lang}-h-found"`);
  expect(from, 'a "What we found" section').toBeGreaterThan(-1);
  return copy.slice(from, copy.indexOf('</section>', from));
};
/** The summary of every stage of one copy. */
const summaries = (html: string, lang: 'en' | 'ar') => [...copyOf(html, lang).matchAll(/<summary>([\s\S]*?)<\/summary>/g)].map((m) => m[1]!).filter((s) => s.includes('<h3>'));

describe('A · a finding with ticked photos shows them beside its line in "What we found"', () => {
  it('gives the photo the finding line it belongs to', () => {
    const p = make(ortho(true));
    const t = p.teeth!.items.find((x) => x.fdi === '47')!;
    expect(t.foundPhotos!.map((x) => x.id)).toEqual(['f1', 'f2', 'f3']);
    expect(t.foundPhotos!.every((x) => x.line === 'tooth:47:f:caries.deep')).toBe(true);
    expect(t.found.some((l) => l.key === 'tooth:47:f:caries.deep')).toBe(true);
  });

  it('writes one row: the finding\'s words, the first two thumbnails and "+1", then the tooth chip, all one link to the tooth\'s story', () => {
    const c = make(ortho(true));
    const line = c.teeth!.items.find((x) => x.fdi === '47')!.found[0]!.text;
    const html = render(c);
    const section = foundSection(html, 'en');
    expect(section).toContain('<ul class="lines fshots">');
    expect(count(section, '<li>')).toBe(1);
    expect(section).toContain(`<span class="ft">${line}</span>`);
    expect(count(section, '<svg class="th"')).toBe(2);
    expect(section).toContain('<span class="thn" aria-hidden="true"><bdi dir="ltr">+1</bdi></span>');
    expect(section).toContain('<a class="fsa" href="#en-t47" aria-label="Tooth 47, 3 photos">');
    expect(section).toContain('<span class="tb"><bdi>Tooth 47</bdi></span>');
    // the link goes to a sheet that exists, in the same copy, where the three photos are big
    const sheet = copyOf(html, 'en').split('<div id="en-t47" class="tp"')[1]!.split('</section>')[0]!;
    expect(count(sheet, '<figure>')).toBe(3);
    // each picture is written once, whatever the number of windows on it
    expect(count(html, '<symbol ')).toBe(ids.length);
    expect(html).not.toContain('<script');
  });

  it('is the same in Arabic: its own copy, its own words, a link to its own sheet', () => {
    const html = bilingual(ortho(true));
    const section = foundSection(html, 'ar');
    expect(section).toContain('href="#ar-t47"');
    expect(section).toContain('aria-label="السن 47، الصور: 3"');
    expect(section).toContain('<bdi>السن 47</bdi>');
    expect(copyOf(html, 'ar')).toContain('<div id="ar-t47" class="tp"');
    expect(count(html, '<symbol ')).toBe(ids.length);
  });

  it('a row per finding line: two findings on a tooth are two rows, each with its own photos', () => {
    const c = ortho(true);
    c.widgets = { teeth: findingsChart({ '47': ['caries.deep', 'missing'] }), teethPlan: planChart({ '47': ['rct'] }) };
    c.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'f1' }], 'i:teeth|missing': [{ id: 'f2' }, { id: 'f3' }] });
    const html = bilingual(c);
    const section = foundSection(html, 'en');
    expect(count(section, '<li>')).toBe(2);
    expect(count(section, '<svg class="th"')).toBe(3);
    expect(section).toContain('aria-label="Tooth 47, 1 photo"');
    expect(section).toContain('aria-label="Tooth 47, 2 photos"');
    expect(section).not.toContain('class="thn"');
  });

  it('a group\'s photos are a row too, with the group\'s name as the chip and a link to the group\'s story', () => {
    const c = ortho(true);
    const upper = ['18', '17', '16', '15', '14', '13', '12', '11', '21', '22', '23', '24', '25', '26', '27', '28'];
    c.widgets = { teeth: findingsChart(Object.fromEntries(upper.map((f) => [f, ['wear']]))), teethPlan: planChart(Object.fromEntries(upper.map((f) => [f, ['splint']]))) };
    c.pointPhotos = links({ 'i:teeth|wear': [{ id: 'g1' }] });
    const html = bilingual(c);
    const section = foundSection(html, 'en');
    expect(section).toContain('href="#en-g-upper"');
    expect(section).toContain('<span class="tb tbg"><bdi>Your upper teeth</bdi></span>');
    expect(count(section, '<svg class="th"')).toBe(1);
    expect(copyOf(html, 'en')).toContain('<div id="en-g-upper" class="tp"');
  });

  it('has no row and no new markup when no diagnosis photo is ticked', () => {
    const html = bilingual(ortho(true), { photoIds: ['s1', 's2', 's3', 's4'] });
    expect(html).not.toContain('fshots"');
    expect(html).not.toContain('class="fsa"');
  });

  it('a photo whose picture is missing leaves no row and no empty link', () => {
    const c = ortho(true);
    const none = renderPatientPage({ en: make(c, { lang: 'en', photoIds: ['f1'] }), ar: make(c, { lang: 'ar', photoIds: ['f1'] }) }, {}, {});
    expect(none).not.toContain('class="fsa"');
    expect(none).not.toContain('fshots');
  });

  it('a photo left out to keep the page small leaves its row (and its thumbnails) too; the others stay', () => {
    const c = make(ortho(true));
    const html = render(withPhotos(c, new Set(['s1', 's2', 's3', 's4', 'f1'])));
    const section = foundSection(html, 'en');
    expect(count(section, '<svg class="th"')).toBe(1);
    expect(section).toContain('aria-label="Tooth 47, 1 photo"');
    expect(render(withPhotos(c, new Set(['s1', 's2', 's3', 's4'])))).not.toContain('class="fsa"');
  });

  it('keeps the page rules: logical properties, thumbnails and links at least 44 px, the strip hidden while the stage is open', () => {
    const html = render(make(ortho(true)));
    expect(html).toContain('svg.th{display:block;flex:none;width:52px;height:52px');
    expect(html).toContain('.thn{display:inline-flex;align-items:center;justify-content:center;flex:none;min-width:44px;height:52px');
    expect(html).toContain('.fsa{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-height:44px');
    expect(html).toContain('details[open]>summary .ths{display:none}');
    expect(html).not.toMatch(/margin-left|margin-right|padding-left|padding-right/);
  });
});

describe('B · a folded stage shows its photos on the closed line', () => {
  it('says "2 steps · 3 photos" and shows a strip of the first two thumbnails and "+1", only for the finished stage', () => {
    const html = bilingual(ortho());
    const [done, current] = summaries(html, 'en');
    expect(done).toContain('<span class="cnt">2 steps · 3 photos</span>');
    expect(done).toContain('<span class="ths">');
    expect(count(done!, '<svg class="th"')).toBe(2);
    expect(done).toContain('<bdi dir="ltr">+1</bdi>');
    // the current stage is open and shows its photo under the step: no strip, no count of photos
    expect(current).toContain('<span class="cnt">1 step</span>');
    expect(current).not.toContain('class="ths"');
    expect(count(copyOf(html, 'en'), '<details open>')).toBe(1);
  });

  it('is the same in Arabic with the page\'s own wording, and the strip sits in the summary (a tap opens the stage)', () => {
    const html = bilingual(ortho());
    const [done] = summaries(html, 'ar');
    expect(done).toContain('<span class="cnt">الخطوات: 2 · الصور: 3</span>');
    expect(count(done!, '<svg class="th"')).toBe(2);
    expect(copyOf(html, 'ar')).toContain('dir="rtl"');
  });

  it('shows neither count nor strip for a finished stage whose photos are not ticked', () => {
    const html = bilingual(ortho(), { photoIds: ['s4'] });
    const [done] = summaries(html, 'en');
    expect(done).toContain('<span class="cnt">2 steps</span>');
    expect(done).not.toContain('class="ths"');
    expect(done).not.toContain('photo');
  });

  it('a photo shown on two steps of the stage counts once, and the thumbnails are the same picture again (no new bytes)', () => {
    const c = ortho();
    // s1 sits on both steps of the finished stage
    c.journey = addStepPhoto(c.journey, 'p:0', 'Bond upper', 's1', 'before');
    const html = render(make(c));
    expect(count(html, '<symbol ')).toBe(ids.length);
    const [done] = summaries(html, 'en');
    expect(done).toContain('2 steps · 3 photos');
  });

  it('when every stage is finished the last one stays open and has no strip, the earlier ones do', () => {
    const c = ortho();
    c.journey = cycleMark(c.journey, 'p:1', 'Space closure', 3);
    const p = make(c);
    expect(p.stages.map((s) => s.state)).toEqual(['done', 'done']);
    expect(stageIsOpen(p, 0)).toBe(false);
    expect(stageIsOpen(p, 1)).toBe(true);
    const [first, last] = summaries(render(p), 'en');
    expect(first).toContain('class="ths"');
    expect(last).not.toContain('class="ths"');
  });

  it('adds nothing to the content: a page with only finished stages\' photos has the content it always had (no new field, so the fingerprint stays)', () => {
    const p = make(ortho());
    expect(JSON.stringify(p)).not.toContain('"line"');
    expect(p.foundPhotos).toBeUndefined();
    expect(Object.keys(p).sort()).toEqual(['clinic', 'firstName', 'found', 'lang', 'madeWith', 'milestone', 'nextVisit', 'photos', 'progress', 'stages', 'v', 'whatsapp'].concat(p.teeth ? ['teeth'] : []).sort());
  });

  it('a stage trimmed of some photos for size loses its count and strip with them', () => {
    const c = make(ortho());
    const html = render(withPhotos(c, new Set(['s1'])));
    const [done] = summaries(html, 'en');
    expect(done).toContain('2 steps · 1 photo');
    expect(count(done!, '<svg class="th"')).toBe(1);
    const bare = render(withPhotos(c, new Set(['s4'])));
    expect(summaries(bare, 'en')[0]).toContain('<span class="cnt">2 steps</span>');
    expect(summaries(bare, 'en')[0]).not.toContain('class="ths"');
  });
});

describe('photoPlaces: where each ticked photo shows on the page (what the dentist\'s dialog tells him)', () => {
  it('a step photo of a finished stage is on a folded step, one of the current stage on an open one', () => {
    const places = photoPlaces(make(ortho()));
    expect(places.get('s1')).toEqual([{ kind: 'step', stageId: 'p:0', stepKey: expect.any(String), step: expect.any(String), folded: true }]);
    expect(places.get('s4')).toEqual([expect.objectContaining({ kind: 'step', stageId: 'p:1', folded: false })]);
  });

  it('a photo of a finding that sits in a tooth\'s story is a tooth place with the finding\'s words', () => {
    const p = make(ortho(true));
    const places = photoPlaces(p);
    const line = p.teeth!.items[0]!.found[0]!.text;
    expect(places.get('f1')).toEqual([{ kind: 'tooth', fdi: '47', label: '47', line }]);
    expect(placesOf(places, ['f1', 'f2', 'f3'])).toHaveLength(1);
    expect(placesOf(places, ['s1', 's2', 's3'])).toHaveLength(2);
  });

  it('a photo of a finding with no story to sit in is a general "What we found" place; a photo with no place at all is not in the map', () => {
    const c = ortho(true);
    c.widgets = { teeth: findingsChart({ '47': ['caries.deep'] }) };
    const p = make(c);
    expect(p.teeth?.items.find((t) => t.fdi === '47')).toBeUndefined();
    expect(photoPlaces(p).get('f1')).toEqual([{ kind: 'found' }]);
    expect(photoPlaces(p).has('nothing')).toBe(false);
    expect(photoPlaces(make(c, { photoIds: [] })).size).toBe(0);
  });

  it('a photo with no step and no finding shows in "Your situation"', () => {
    expect(photoPlaces(make(ortho())).get('g1')).toEqual([{ kind: 'situation' }]);
  });
});
