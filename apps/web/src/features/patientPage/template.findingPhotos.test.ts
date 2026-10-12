import { describe, expect, it } from 'vitest';
import type { PageContent, PageFindingPhoto, PageGroup, PageLine, PagePhoto, PageTooth } from './content';
import { renderPatientPage } from './template';
import { copyOf } from './testKit';

const line = (key: string, text: string): PageLine => ({ key, text, source: 'plain', auto: text });
const img = (n: number) => `data:image/png;base64,iVBORw0KGgo${'A'.repeat(20)}${n}AAAA`;
const IMAGES = { d1: img(1), d2: img(2), d3: img(3), s1: img(4) };
const count = (html: string, needle: string) => html.split(needle).length - 1;
const fp = (id: string, caption?: string): PageFindingPhoto => ({ id, role: 'other', ...(caption ? { caption } : {}) });
const gp = (id: string, caption?: string): PagePhoto => ({ id, role: 'other', ...(caption ? { caption } : {}) });

const tooth = (over: Partial<PageTooth> = {}): PageTooth => ({ fdi: '47', label: '47', name: 'Lower right second molar', state: 'planned', found: [line('tooth:47:f:caries.deep', 'A deep cavity close to the nerve')], plan: [line('tooth:47:p:rct', 'Root canal')], steps: [], photos: [], ...over });
const group = (over: Partial<PageGroup> = {}): PageGroup => ({ id: 'upper', name: line('group:upper', 'Your upper teeth'), state: 'planned', found: [line('group:upper:f:wear', 'Wear')], plan: [line('group:upper:p:splint', 'Night guard')], steps: [], photos: [], ...over });

function content(over: Partial<PageContent> = {}, items: PageTooth[] = [tooth()], groups: PageGroup[] = []): PageContent {
  return {
    v: 1,
    lang: 'en',
    clinic: { name: 'Noor Dental', doctor: '', logo: null },
    firstName: null,
    photos: [],
    found: [line('f:caries', 'A cavity')],
    stages: [],
    teeth: { system: 'FDI', dentition: 'permanent', items, ...(groups.length ? { groups } : {}) },
    progress: { done: 0, total: 0, percent: 0 },
    milestone: null,
    nextVisit: null,
    whatsapp: null,
    madeWith: true,
    ...over,
  };
}
const arabic = (c: PageContent): PageContent => ({ ...c, lang: 'ar' });
const render = (c: PageContent) => renderPatientPage({ en: { ...c, lang: 'en' }, ar: arabic(c) }, IMAGES, { origin: 'https://app.test' });
const sheetOf = (html: string, id: string) => {
  const from = html.indexOf(`<div id="${id}" class="tp"`);
  expect(from, id).toBeGreaterThan(-1);
  const next = html.indexOf('<div id="', from + 5);
  return html.slice(from, next < 0 ? html.indexOf('</section>', from) : next);
};
/** The text between the "What we found" heading of a sheet and the next heading. */
const foundPart = (sheet: string) => {
  const from = sheet.indexOf('<h4>What we found</h4>');
  expect(from).toBeGreaterThan(-1);
  const next = sheet.indexOf('<h4>', from + 5);
  return sheet.slice(from, next < 0 ? undefined : next);
};

describe("diagnosis photos in a tooth's panel", () => {
  it('sit under "What we found", after its lines and before the plan, as the page\'s own figures', () => {
    const html = render(content({}, [tooth({ foundPhotos: [fp('d1')] })]));
    const sheet = copyOf(html, 'en') && sheetOf(copyOf(html, 'en'), 'en-t47');
    const part = foundPart(sheet);
    expect(part).toContain('A deep cavity close to the nerve');
    expect(part).toContain('<figure><svg class="ph"');
    expect(count(part, '<use href="#')).toBe(1);
    expect(sheet.indexOf('<use')).toBeGreaterThan(sheet.indexOf('<h4>What we found</h4>'));
    expect(sheet.indexOf('<use')).toBeLessThan(sheet.indexOf('<h4>The plan for this tooth</h4>'));
    expect(part).not.toContain('<figcaption>');
  });

  it('write the caption it was given (the line it belongs to) and nothing else', () => {
    const html = render(content({}, [tooth({ found: [line('a', 'A deep cavity close to the nerve'), line('b', 'A missing tooth')], foundPhotos: [fp('d1', 'A missing tooth')] })]));
    expect(foundPart(sheetOf(copyOf(html, 'en'), 'en-t47'))).toContain('<figcaption>A missing tooth</figcaption>');
  });

  it('are written once as a symbol even when the picture shows in several places and in both languages', () => {
    const c = content({ photos: [gp('d1')] }, [tooth({ foundPhotos: [fp('d1'), fp('d2')] })], [group({ foundPhotos: [fp('d1')] })]);
    const html = render(c);
    expect(count(html, '<symbol ')).toBe(2);
    // d1: general section + tooth + group = 3 windows per language; d2: 1 per language; the two panels' photos are also small thumbnails in "What we found" (3 more)
    expect(count(copyOf(html, 'en'), '<use ')).toBe(7);
    expect(count(copyOf(html, 'ar'), '<use ')).toBe(7);
    expect(html).not.toContain('<script');
  });

  it('a photo with no picture bytes leaves no empty heading or window', () => {
    const html = render(content({}, [tooth({ found: [], foundPhotos: [fp('missing')] })]));
    expect(html).not.toContain('What we found</h4>');
    expect(count(html, '<use ')).toBe(0);
  });

  it('a tooth with no finding line but a photo still says "What we found"', () => {
    const html = render(content({}, [tooth({ found: [], foundPhotos: [fp('d1')] })]));
    const part = foundPart(sheetOf(copyOf(html, 'en'), 'en-t47'));
    expect(part).toContain('<use ');
    expect(part).not.toContain('<ul class="lines">');
  });

  it('are in both copies, the Arabic one right to left, with the Arabic heading', () => {
    const html = render(content({}, [tooth({ foundPhotos: [fp('d1')] })]));
    expect(html).toContain('<div class="L L-ar" lang="ar" dir="rtl">');
    const ar = copyOf(html, 'ar');
    expect(sheetOf(ar, 'ar-t47')).toContain('ما وجدناه</h4>');
    expect(count(sheetOf(ar, 'ar-t47'), '<use ')).toBe(1);
  });

  it('a group\'s panel shows its diagnosis photos the same way', () => {
    const html = render(content({}, [], [group({ foundPhotos: [fp('d2')] })]));
    const part = foundPart(sheetOf(copyOf(html, 'en'), 'en-g-upper'));
    expect(part).toContain('Wear');
    expect(count(part, '<use ')).toBe(1);
  });

  it('use only the layout of the page: logical properties, 44 px free of script, the picture rules present', () => {
    const html = render(content({}, [tooth({ foundPhotos: [fp('d1')] })]));
    expect(html).toContain('.fpics{margin-block-start:12px}');
    expect(html).toContain('svg.ph{');
    expect(html).not.toMatch(/margin-left|margin-right|padding-left|padding-right/);
  });
});

describe('the group of photos at the top of "What we found"', () => {
  it('sits under the heading and above the lines, each picture with its caption when it has one; a diagnosis photo is not shown twice there', () => {
    const html = render(content({ found: [line('f:a', 'A cavity'), line('f:b', 'Crowded teeth')], photos: [gp('d1', 'A cavity'), gp('d2')], foundPhotos: [fp('d1', 'A cavity')] }, []));
    const en = copyOf(html, 'en');
    const from = en.indexOf('id="en-h-found"');
    const section = en.slice(from, en.indexOf('</section>', from));
    expect(count(section, '<use ')).toBe(2);
    expect(section.indexOf('<use')).toBeGreaterThan(section.indexOf('What we found'));
    expect(section.lastIndexOf('<use')).toBeLessThan(section.indexOf('Crowded teeth'));
    expect(en).not.toContain('id="en-h-situation"');
    expect(section).toContain('<figcaption>A cavity</figcaption>');
    expect(count(section, '<figcaption>')).toBe(1);
  });

  it('make the section appear even when the page prints no finding line', () => {
    const html = render(content({ found: [], photos: [gp('d1')], teeth: undefined }, []));
    const en = copyOf(html, 'en');
    expect(en).toContain('id="en-h-found">What we found</h2>');
    expect(count(en, '<use ')).toBe(1);
    expect(copyOf(html, 'ar')).toContain('ما وجدناه</h2>');
  });

  it('are not in the page at all when none was given (a page like today\'s)', () => {
    const html = render(content({ found: [line('f:a', 'A cavity')], teeth: undefined }, []));
    expect(html).not.toContain('class="grid fpics');
    expect(html).not.toContain('fpics');
  });

  it('a single picture is one wide window, several are two by two; the caption is escaped', () => {
    const one = render(content({ found: [], photos: [gp('d1', '<b>x</b>')], teeth: undefined }, []));
    expect(one).toContain('<div class="gp"><div class="grid one">');
    expect(one).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(one).not.toContain('<b>x</b>');
    const two = render(content({ found: [], photos: [gp('d1'), gp('d2')], teeth: undefined }, []));
    expect(two).toContain('<div class="gp"><div class="grid">');
  });
});
