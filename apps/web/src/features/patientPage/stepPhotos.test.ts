import { beforeAll, describe, expect, it } from 'vitest';
import { getSpecialty } from '@/app/stores';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { addStepPhoto, markKey } from '@/features/cases/journey';
import type { CaseRecord } from '@/domain/types';
import { loadWordingOf } from './build';
import { pagePhotoIds, patientPageContent, withPhotos, type ContentOptions, type PageContent } from './content';
import { both, copyOf, hashOne } from './testKit';
import { defaultPhotoIds, stepPairIds, suggestedPhotoIds } from './photos';
import { pageWords } from './pageWords';
import { renderPatientPage } from './template';
import type { PageWording } from './wording';

let wording: PageWording | null = null;
beforeAll(async () => {
  wording = await loadWordingOf('ortho', ['ortho']);
});

const JPG = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
const PHOTOS = [
  { id: 'b', category: 'extraoral', order: 0, cover: false },
  { id: 'a', category: 'final', order: 1, cover: false },
  { id: 'o', category: 'intraoral', order: 2, cover: true },
  { id: 's1', category: 'steps', order: 3, cover: false },
  { id: 's2', category: 'steps', order: 4, cover: false },
  { id: 's3', category: 'steps', order: 5, cover: false },
  { id: 's4', category: 'steps', order: 6, cover: false },
];
const IMAGES = Object.fromEntries(PHOTOS.map((p) => [p.id, JPG]));

function ortho(): CaseRecord {
  const { c } = fixtureCase('ortho');
  c.problem = {};
  c.plan = [];
  c.steps = { '0': [{ text: 'Extractions', hl: false }, { text: 'Bond upper', hl: false }], '1': [{ text: 'Space closure', hl: false }], '2': [] };
  c.beforeIds = ['b'];
  c.afterIds = ['a'];
  // the first step holds a before, a during and an after; the second a during
  let j = addStepPhoto(undefined, 'p:0', 'Extractions', 's1', 'before');
  j = addStepPhoto(j, 'p:0', 'Extractions', 's2', 'during');
  j = addStepPhoto(j, 'p:0', 'Extractions', 's3', 'after');
  j = addStepPhoto(j, 'p:0', 'Bond upper', 's4', 'during');
  c.journey = j;
  return c;
}
function content(c: CaseRecord, over: Partial<ContentOptions> = {}): PageContent {
  return patientPageContent(c, getSpecialty('ortho'), wording, {
    lang: 'en',
    photoIds: ['o', 'b', 'a', 's1', 's2', 's3', 's4'],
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
}
const stepsOf = (p: PageContent) => p.stages.flatMap((s) => s.steps);

describe('the content: photos under steps', () => {
  it('puts the ticked photos of a step under the step, with their role (during is "other"), and the general group holds them too', () => {
    const p = content(ortho());
    const [first, second] = stepsOf(p);
    expect(first!.photos).toEqual([{ id: 's1', role: 'before' }, { id: 's2', role: 'other' }, { id: 's3', role: 'after' }]);
    expect(second!.photos).toEqual([{ id: 's4', role: 'other' }]);
    expect(p.photos.map((x) => x.id)).toEqual(['o', 'b', 'a', 's1', 's2', 's3', 's4']);
    expect(pagePhotoIds(p)).toEqual(['o', 'b', 'a', 's1', 's2', 's3', 's4']);
  });

  it('shows only what is ticked: an unticked step photo is neither under its step nor in the general group', () => {
    const p = content(ortho(), { photoIds: ['o', 's1', 's3'] });
    expect(stepsOf(p)[0]!.photos!.map((x) => x.id)).toEqual(['s1', 's3']);
    expect(stepsOf(p)[1]!.photos).toBeUndefined();
    expect(p.photos.map((x) => x.id)).toEqual(['o', 's1', 's3']);
    expect(pagePhotoIds(p)).toEqual(['o', 's1', 's3']);
  });

  it('skips a link to a photo that is gone, and leaves a step with no photo field at all', () => {
    const p = content(ortho(), { photos: PHOTOS.filter((x) => x.id !== 's3') });
    expect(stepsOf(p)[0]!.photos!.map((x) => x.id)).toEqual(['s1', 's2']);
    const plain = content(fixtureWithoutLinks());
    expect(stepsOf(plain).every((s) => !('photos' in s))).toBe(true);
  });

  it('a ticked photo of a step the patient does not see (left skipped by an older version) falls back to the first block', () => {
    const c = ortho();
    // "Bond upper" was left skipped by an older version (a tap can no longer make one): a skipped step is left out of the page
    c.journey = { ...(c.journey ?? { v: 1 }), marks: { ...(c.journey?.marks ?? {}), [markKey('p:0', 'Bond upper')]: { s: 'skipped' } } };
    const p = content(c);
    expect(stepsOf(p).map((s) => s.text)).not.toContain('Bond upper');
    expect(p.photos.map((x) => x.id)).toContain('s4');
  });

  it('a case with no photo on any step gives exactly the content (and the fingerprint) it always did', () => {
    const c = fixtureWithoutLinks();
    const p = content(c, { photoIds: ['o', 'b', 'a'] });
    expect(JSON.stringify(p)).not.toContain('"photos":[]');
    expect(p.stages.flatMap((s) => s.steps).some((s) => 'photos' in s)).toBe(false);
    expect(hashOne(p)).toBe(hashOne(content(c, { photoIds: ['o', 'b', 'a'] })));
  });

  it('ticking or unticking a step photo changes what the patient reads: the fingerprint follows', () => {
    const c = ortho();
    const all = hashOne(content(c));
    expect(hashOne(content(c, { photoIds: ['o', 'b', 'a', 's1', 's3'] }))).not.toBe(all);
    expect(hashOne(content(c))).toBe(all);
  });

  it('withPhotos keeps only the photos named, in the first block and under the steps', () => {
    const p = withPhotos(content(ortho()), new Set(['b', 's1', 's4']));
    expect(pagePhotoIds(p)).toEqual(['b', 's1', 's4']);
    expect(stepsOf(p)[0]!.photos).toEqual([{ id: 's1', role: 'before' }]);
    expect(withPhotos(content(ortho()), new Set(['o'])).stages.flatMap((s) => s.steps).some((s) => 'photos' in s)).toBe(false);
  });
});

function fixtureWithoutLinks(): CaseRecord {
  const c = ortho();
  delete c.journey;
  return c;
}

describe('the default ticks of a new page', () => {
  const sp = getSpecialty('ortho');
  it('every photo of the case, the ones taken during a step too', () => {
    expect(defaultPhotoIds(ortho(), sp, PHOTOS)).toEqual(PHOTOS.map((p) => p.id));
  });
  it('the short list (for a limit): the cover, the pair, and the before / after photos of the steps; never one taken during a step', () => {
    const c = ortho();
    expect(stepPairIds(c, PHOTOS)).toEqual(['s1', 's3']);
    expect(suggestedPhotoIds(c, sp, PHOTOS)).toEqual(['o', 'b', 'a', 's1', 's3']);
  });
  it('the short list is the cover and the pair for a case with no photo on a step, and ignores a photo that is gone', () => {
    expect(suggestedPhotoIds(fixtureWithoutLinks(), sp, PHOTOS)).toEqual(['o', 'b', 'a']);
    expect(stepPairIds(ortho(), PHOTOS.filter((x) => x.id !== 's1'))).toEqual(['s3']);
  });
});

describe('the template: photos under steps', () => {
  const whole = (over: Partial<ContentOptions> = {}, c: CaseRecord = ortho()) => renderPatientPage(both(content(c, over)), IMAGES, { origin: 'https://app.test' });
  /** One language's copy of the page. */
  const page = (lang: 'en' | 'ar' = 'en', over: Partial<ContentOptions> = {}) => copyOf(whole(over), lang);
  /** The n-th step of the page, as its own markup (a step's words are the plain twin, so steps are found by position). */
  const stepBlock = (html: string, n: number) => (html.split('<li class="step')[n + 1] ?? '').split('</li>')[0]!;

  it('prints a step\'s photos inside the step: the before and after side by side, then the others, with the page\'s words', () => {
    const html = page();
    const step = stepBlock(html, 0);
    expect(step).toContain('<div class="sp">');
    expect(step).toContain('<div class="pair">');
    expect(step.indexOf('>Before<')).toBeLessThan(step.indexOf('>After<'));
    expect((step.match(/<use /g) ?? []).length).toBe(3);
    expect(step).toContain('<figcaption>During treatment</figcaption>');
    expect(step.indexOf('class="pair"')).toBeLessThan(step.indexOf('class="grid'));
    // the second step holds one picture, in a grid of one
    const second = stepBlock(html, 1);
    expect(second).toContain('<div class="grid one">');
    expect((second.match(/<use /g) ?? []).length).toBe(1);
  });

  it('is plain HTML and CSS: no script, no event handler, nothing loaded from anywhere, one picture per photo (in each copy)', () => {
    const html = whole();
    expect(html).not.toMatch(/<script|\son[a-z]+=|<link|<iframe|url\(|@import/i);
    // 7 photos, each written once as a symbol; each is shown in the general group, and the 4 that sit on steps are shown again under their step (another `<use>`, no extra bytes)
    const n = pagePhotoIds(content(ortho())).length;
    expect((html.match(/<symbol id="ph\d+"/g) ?? []).length).toBe(n);
    expect((html.match(/<img /g) ?? []).length).toBe(0);
    for (const lang of ['en', 'ar'] as const) expect((copyOf(html, lang).match(/<use /g) ?? []).length).toBe(n + 4);
    expect(html).toContain('prefers-color-scheme:dark');
  });

  it('uses logical properties only for the new rules, so one sheet serves both directions', () => {
    const html = whole();
    const rules = html.slice(html.indexOf('.sp{'), html.indexOf('.sp{') + 120);
    expect(rules).toContain('padding-inline-start');
    expect(html.match(/\.sp[^{]*\{[^}]*\b(?:margin|padding)-(?:left|right)\b/)).toBeNull();
  });

  it('writes the captions in Arabic in the Arabic copy, which is right to left', () => {
    const html = page('ar');
    expect(whole()).toContain('<div class="L L-ar" lang="ar" dir="rtl">');
    const step = stepBlock(html, 0);
    expect(step).toContain(`<figcaption>${pageWords('ar').before}</figcaption>`);
    expect(step).toContain(`<figcaption>${pageWords('ar').after}</figcaption>`);
    expect(step).toContain(`<figcaption>${pageWords('ar').during}</figcaption>`);
  });

  it('leaves a step with no ticked photo without a picture block, and a page with none exactly as it was in the markup', () => {
    const html = page('en', { photoIds: ['o', 'b', 'a'] });
    expect(html).not.toContain('<div class="sp">');
    const none = copyOf(whole({ photoIds: ['o', 'b', 'a'] }, fixtureWithoutLinks()), 'en');
    expect(none).toBe(html);
  });

  it('only draws a picture that is a data address: an unknown id or a bad address is left out', () => {
    const html = copyOf(renderPatientPage(both(content(ortho())), { ...IMAGES, s1: 'javascript:alert(1)', s2: 'https://elsewhere.test/x.png' }, {}), 'en');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('elsewhere.test');
    expect((stepBlock(html, 0).match(/<use /g) ?? []).length).toBe(1);
  });
});
