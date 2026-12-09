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
 * The owner's rule (picture A, shipped): the general group of photos at the top of "What we found" holds the ticked photos that are linked to no problem and sit on no step, in the order the
 * dentist set; a photo linked to a problem is under that problem, a photo of a step is under its step, so nothing is shown twice in the section. Each picture's bytes are written once.
 * Picture B (the build option `everyPhotoAtTop`) keeps every ticked photo in the top group as well.
 */

let wording: PageWording | null = null;
beforeAll(async () => {
  wording = await loadWordingOf('ortho', ['ortho']);
});

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAD0lEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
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
const make = (c: CaseRecord, photoIds: string[], everyPhotoAtTop = false): PageContent => {
  const o: ContentOptions = { lang: 'en', photoIds, showName: false, say: {}, photos: PHOTOS, clinic: 'Smile Clinic', doctor: '', logo: null, whatsapp: null, madeWith: true, today: '2026-10-06', ...(everyPhotoAtTop ? { everyPhotoAtTop } : {}) };
  return patientPageContent(c, getSpecialty('ortho'), wording, o);
};
const render = (content: PageContent) => renderPatientPage(both(content), IMAGES, { origin: 'https://app.test' });
const idsOf = (list: ReadonlyArray<{ id: string }> | undefined) => (list ?? []).map((x) => x.id);

describe('the general group of photos', () => {
  it('holds the ticked photos that are linked to nothing, in the order of the ticked list', () => {
    const content = make(theCase(), ['e', 'c', 'a', 'd']);
    expect(idsOf(content.photos)).toEqual(['e', 'a']);
    expect(idsOf(make(theCase(), ['a', 'b', 'c', 'd', 'e']).photos)).toEqual(['a', 'b', 'e']);
  });

  it('does not hold a photo that is linked to a problem or to a step: it is shown there, once', () => {
    const content = make(theCase(), ['a', 'c', 'd']);
    expect(idsOf(content.photos)).toEqual(['a']);
    expect(idsOf(content.teeth!.items[0]!.foundPhotos)).toEqual(['c']);
    expect(idsOf(content.found[0]!.photos)).toEqual(['c']);
    expect(idsOf(content.stages[0]!.steps[0]!.photos)).toEqual(['d']);
  });

  it('picture B holds every ticked photo, the linked ones again', () => {
    const content = make(theCase(), ['a', 'c', 'd'], true);
    expect(idsOf(content.photos)).toEqual(['a', 'c', 'd']);
    expect(idsOf(content.found[0]!.photos)).toEqual(['c']);
  });

  it('is shown at the top of "What we found" in the page, in the ticked order, and there is no separate "Your situation"', () => {
    const html = render(make(theCase(), ['e', 'c', 'a']));
    const en = copyOf(html, 'en');
    expect(en).not.toContain('h-situation');
    const from = en.indexOf('id="en-h-found"');
    const section = en.slice(from, en.indexOf('</section>', from));
    // e and a (ph1, ph3 in the order the page meets the pictures: the top group first, then the finding's photo c)
    const uses = [...section.matchAll(/<use href="#(ph\d+)"\/>/g)].map((m) => m[1]);
    expect(uses.slice(0, 2)).toEqual(['ph1', 'ph2']);
    expect(uses).toHaveLength(3);
    expect(section.indexOf('class="gp"')).toBeGreaterThan(-1);
    // the finding's photo comes after the group, with its words
    expect(section.indexOf('class="gp"')).toBeLessThan(section.indexOf('class="fb"'));
  });
});

describe('the before and the after side by side keep the place of the first of them', () => {
  it('a, [before + after], b: the pair is not pulled to the top', () => {
    const c = theCase();
    c.beforeIds = ['b'];
    c.afterIds = ['f'];
    const content = make(c, ['a', 'b', 'e', 'f']);
    expect(content.photos.map((p) => `${p.id}:${p.role}`)).toEqual(['a:other', 'b:before', 'e:other', 'f:after']);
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
      // a (ph1): the top group only. d (ph2): under its step + in the tooth's story (its step photos). c (ph3): under its finding + in the tooth's "What we found".
      expect(per.get('ph1')).toBe(1);
      expect(per.get('ph2')!).toBeGreaterThanOrEqual(2);
      expect(per.get('ph3')).toBe(2);
    }
  });

  it('picture B shows the linked ones in the top group too, still one symbol per photo', () => {
    const content = make(theCase(), ['a', 'c', 'd'], true);
    const html = render(content);
    expect(count(html, '<symbol ')).toBe(3);
    expect(count(html, 'data:image/png')).toBe(3);
    const a = make(theCase(), ['a', 'c', 'd']);
    expect(count(copyOf(html, 'en'), '<use ')).toBe(count(copyOf(render(a), 'en'), '<use ') + 2);
  });
});
