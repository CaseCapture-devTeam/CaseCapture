import { beforeAll, describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { addStepPhoto, setStepTeeth } from '@/features/cases/journey';
import type { CaseRecord, PointPhotos } from '@/domain/types';
import { loadWordingOf } from './build';
import { pagePhotoIds, patientPageContent, type ContentOptions, type PageContent } from './content';
import { renderPatientPage } from './template';
import { both, copyOf } from './testKit';
import type { PageWording } from './wording';

/**
 * The owner's rule: the general group of photos holds every ticked photo, in the order the dentist set; a photo linked to a problem or to a step is shown THERE as well, as another
 * `<use>` of the one picture (the bytes are written once).
 */

let wording: PageWording | null = null;
beforeAll(async () => {
  wording = await loadWordingOf('ortho', ['ortho']);
});

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAD0lEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
const ids = ['a', 'b', 'c', 'd', 'e'];
const PHOTOS = ids.map((id, i) => ({ id, category: 'steps', order: i, cover: false }));
const IMAGES = Object.fromEntries(ids.map((id) => [id, PNG]));
const links = (points: PointPhotos['points']): PointPhotos => ({ v: 1, points });
const count = (html: string, needle: string) => html.split(needle).length - 1;

/** Tooth 47 has a deep cavity and a planned root canal; photo `c` is linked to the cavity; photo `d` is the "after" of the step "Extractions" (on tooth 47). */
function theCase(): CaseRecord {
  const { c } = fixtureCase('ortho');
  c.problem = {};
  c.findings = [];
  c.plan = [];
  c.steps = { '0': [{ text: 'Extractions', hl: false }], '1': [], '2': [] };
  c.beforeIds = [];
  c.afterIds = [];
  c.heroId = null;
  c.widgets = {
    teeth: { formatVersion: 1, system: 'FDI', dentition: 'permanent', teeth: { '47': { status: ['caries.deep'] } } },
    teethPlan: { formatVersion: 1, teeth: { '47': { plan: ['rct'] } } },
  };
  c.pointPhotos = links({ 'i:teeth|caries.deep': [{ id: 'c' }] });
  c.journey = setStepTeeth(addStepPhoto(undefined, 'p:0', 'Extractions', 'd', 'after'), 'p:0', 'Extractions', ['47']);
  return c;
}
const make = (c: CaseRecord, photoIds: string[]): PageContent => {
  const o: ContentOptions = { lang: 'en', photoIds, showName: false, say: {}, photos: PHOTOS, clinic: 'Smile Clinic', doctor: '', logo: null, whatsapp: null, madeWith: true, today: '2026-10-06' };
  return patientPageContent(c, getSpecialty('ortho'), wording, o);
};
const render = (content: PageContent) => renderPatientPage(both(content), IMAGES, { origin: 'https://app.test' });
const idsOf = (list: ReadonlyArray<{ id: string }> | undefined) => (list ?? []).map((x) => x.id);

describe('the general group of photos', () => {
  it('holds every ticked photo, in the order of the ticked list', () => {
    const content = make(theCase(), ['e', 'c', 'a', 'd']);
    expect(idsOf(content.photos)).toEqual(['e', 'c', 'a', 'd']);
    expect(idsOf(make(theCase(), ['a', 'b', 'c', 'd', 'e']).photos)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('keeps a photo that is linked to a problem or to a step (it is shown there as well, not moved)', () => {
    const content = make(theCase(), ['a', 'c', 'd']);
    expect(idsOf(content.photos)).toEqual(['a', 'c', 'd']);
    expect(idsOf(content.teeth!.items[0]!.foundPhotos)).toEqual(['c']);
    expect(idsOf(content.stages[0]!.steps[0]!.photos)).toEqual(['d']);
  });

  it('is shown at the top of "What we found" in the page, in the ticked order, and there is no separate "Your situation"', () => {
    const html = render(make(theCase(), ['e', 'c', 'a']));
    const en = copyOf(html, 'en');
    expect(en).not.toContain('h-situation');
    const from = en.indexOf('id="en-h-found"');
    const section = en.slice(from, en.indexOf('</section>', from));
    expect([...section.matchAll(/<use href="#(ph\d+)"\/>/g)].slice(0, 3).map((m) => m[1])).toEqual(['ph1', 'ph2', 'ph3']);
    expect(section.indexOf('class="gp"')).toBeGreaterThan(-1);
  });
});

describe('the before and the after side by side keep the place of the first of them', () => {
  it('a, [before + after], b: the pair is not pulled to the top', () => {
    const c = theCase();
    c.beforeIds = ['c'];
    c.afterIds = ['e'];
    const content = make(c, ['a', 'c', 'b', 'e']);
    expect(content.photos.map((p) => `${p.id}:${p.role}`)).toEqual(['a:other', 'c:before', 'b:other', 'e:after']);
    const en = copyOf(render(content), 'en');
    const from = en.indexOf('id="en-h-found"');
    const whole = en.slice(from, en.indexOf('</section>', from));
    expect([...whole.matchAll(/<use href="#(ph\d+)"\/>/g)].slice(0, 4).map((m) => m[1])).toEqual(['ph1', 'ph2', 'ph4', 'ph3']);
  });
});

describe('a picture is written once, however often it is shown', () => {
  it('one symbol and one data:image per photo; the linked ones are more `<use>` windows in the same copy', () => {
    const content = make(theCase(), ['a', 'c', 'd']);
    const html = render(content);
    expect(pagePhotoIds(content)).toHaveLength(3);
    expect(count(html, '<symbol ')).toBe(3);
    expect(count(html, 'data:image/png')).toBe(3);
    expect(html).not.toContain('<script');
    const uses = (lang: 'en' | 'ar') => [...copyOf(html, lang).matchAll(/<use href="#(ph\d+)"\/>/g)].map((m) => m[1]!);
    for (const lang of ['en', 'ar'] as const) {
      const per = new Map<string, number>();
      for (const u of uses(lang)) per.set(u, (per.get(u) ?? 0) + 1);
      // a: the group only. c: the group + its tooth's story + the thumbnail row beside its finding. d: the group + under its step + the folded line/tooth panel (at least 2 places).
      expect(per.get('ph1')).toBe(1);
      expect(per.get('ph2')!).toBeGreaterThanOrEqual(3);
      expect(per.get('ph3')!).toBeGreaterThanOrEqual(2);
    }
  });
});
