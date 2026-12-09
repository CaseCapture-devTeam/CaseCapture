import { describe, expect, it } from 'vitest';
import type { FoundLine, PageContent, PageFindingPhoto, PageGroup, PageLine, PageLinePhoto, PagePhoto, PageTooth } from './content';
import { renderPatientPage } from './template';
import { copyOf } from './testKit';

const line = (key: string, text: string): PageLine => ({ key, text, source: 'plain', auto: text });
const img = (n: number) => `data:image/png;base64,iVBORw0KGgo${'A'.repeat(20)}${n}AAAA`;
const IMAGES = { d1: img(1), d2: img(2), d3: img(3), s1: img(4) };
const count = (html: string, needle: string) => html.split(needle).length - 1;
const fp = (id: string, caption?: string): PageFindingPhoto => ({ id, role: 'other', ...(caption ? { caption } : {}) });
const gp = (id: string, caption?: string): PagePhoto => ({ id, role: 'other', ...(caption ? { caption } : {}) });
const lp = (id: string, extra: Partial<PageLinePhoto> = {}): PageLinePhoto => ({ id, role: 'other', ...extra });
const withPics = (key: string, text: string, photos: PageLinePhoto[]): FoundLine => ({ ...line(key, text), photos });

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
/** The "What we found" section of one copy. */
const foundOf = (html: string, lang: 'en' | 'ar' = 'en') => {
  const copy = copyOf(html, lang);
  const from = copy.indexOf(`id="${lang}-h-found"`);
  expect(from).toBeGreaterThan(-1);
  return copy.slice(from, copy.indexOf('</section>', from));
};

describe("diagnosis photos in a tooth's sheet", () => {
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
    // d1: top group + tooth + group = 3 windows per language; d2: 1 per language (a sheet's photos are not repeated as thumbnails: the photos sit under their lines)
    expect(count(copyOf(html, 'en'), '<use ')).toBe(4);
    expect(count(copyOf(html, 'ar'), '<use ')).toBe(4);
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

  it("a group's sheet shows its diagnosis photos the same way", () => {
    const html = render(content({}, [], [group({ foundPhotos: [fp('d2')] })]));
    const part = foundPart(sheetOf(copyOf(html, 'en'), 'en-g-upper'));
    expect(part).toContain('Wear');
    expect(count(part, '<use ')).toBe(1);
  });

  it('use only the layout of the page: logical properties, free of script, the picture rules present', () => {
    const html = render(content({}, [tooth({ foundPhotos: [fp('d1')] })]));
    expect(html).toContain('.fpics{margin-block-start:12px}');
    expect(html).toContain('svg.ph{');
    expect(html).not.toMatch(/margin-left|margin-right|padding-left|padding-right/);
  });
});

describe('the group of photos at the top of "What we found"', () => {
  it('sits under the heading and above the findings, each picture with its caption when it has one', () => {
    const html = render(content({ found: [line('f:a', 'A cavity'), line('f:b', 'Crowded teeth')], photos: [gp('d1', 'Smile'), gp('d2')] }, []));
    const en = copyOf(html, 'en');
    const from = en.indexOf('id="en-h-found"');
    const section = en.slice(from, en.indexOf('</section>', from));
    expect(count(section, '<use ')).toBe(2);
    expect(section.indexOf('<use')).toBeGreaterThan(section.indexOf('What we found'));
    expect(section.lastIndexOf('<use')).toBeLessThan(section.indexOf('Crowded teeth'));
    expect(en).not.toContain('id="en-h-situation"');
    expect(section).toContain('<figcaption>Smile</figcaption>');
    expect(count(section, '<figcaption>')).toBe(1);
  });

  it('makes the section appear even when the page prints no finding line', () => {
    const html = render(content({ found: [], photos: [gp('d1')], teeth: undefined }, []));
    const en = copyOf(html, 'en');
    expect(en).toContain('id="en-h-found">What we found</h2>');
    expect(count(en, '<use ')).toBe(1);
    expect(copyOf(html, 'ar')).toContain('ما وجدناه</h2>');
  });

  it("a page without a photo is a page like today's: no block, no grid, none of the photo rules", () => {
    const html = render(content({ found: [line('f:a', 'A cavity')], teeth: undefined }, []));
    expect(html).not.toContain('fpics');
    expect(html).not.toContain('class="fb"');
    expect(html).not.toContain('.fgr');
  });

  it('a single picture is one wide window, several are two by two; the caption is escaped', () => {
    const one = render(content({ found: [], photos: [gp('d1', '<b>x</b>')], teeth: undefined }, []));
    expect(one).toContain('<div class="gp"><div class="grid one">');
    expect(one).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(one).not.toContain('<b>x</b>');
    const two = render(content({ found: [], photos: [gp('d1'), gp('d2')], teeth: undefined }, []));
    expect(two).toContain('<div class="gp"><div class="grid">');
  });

  it('the before and the after sit side by side', () => {
    const html = render(content({ found: [], photos: [{ id: 'd1', role: 'before' }, { id: 'd2', role: 'after' }], teeth: undefined }, []));
    const en = copyOf(html, 'en');
    expect(en).toContain('<div class="pair"><figure>');
    expect(en).toContain('<figcaption>Before</figcaption>');
    expect(en).toContain('<figcaption>After</figcaption>');
  });
});

describe('a finding with photos is a block: its words, then ITS photos directly under them', () => {
  const noTeeth = { teeth: undefined };

  it("the words come first and the photos right under them; a finding without photos stays a bullet, in the dentist's order", () => {
    const found = [line('f:a', 'First, no photo'), withPics('f:b', 'Second, with a photo', [lp('d1')]), line('f:c', 'Third, no photo'), withPics('f:d', 'Fourth, with photos', [lp('d2'), lp('d3')])];
    const section = foundOf(render(content({ found, ...noTeeth }, [])));
    // ONE list: the order of the words is the order of the list
    expect(count(section, '<ul class="lines">')).toBe(1);
    const at = (text: string) => section.indexOf(text);
    expect(at('First, no photo')).toBeLessThan(at('Second, with a photo'));
    expect(at('Second, with a photo')).toBeLessThan(at('Third, no photo'));
    expect(at('Third, no photo')).toBeLessThan(at('Fourth, with photos'));
    expect(section).toContain('<li>First, no photo</li>');
    expect(section).toContain('<li>Third, no photo</li>');
    expect(section).toContain('<li class="fb"><p class="ft">Second, with a photo</p><div class="fgr one"><figure>');
    expect(section).toContain('<li class="fb"><p class="ft">Fourth, with photos</p><div class="fgr two"><figure>');
    // the photo is inside the same list item as its words, not in a separate list after all the lines
    const secondAt = at('<li class="fb"><p class="ft">Second');
    const second = section.slice(secondAt, section.indexOf('</li>', secondAt));
    expect(count(second, '<use ')).toBe(1);
    expect(count(section, '<use ')).toBe(3);
  });

  it('one photo is one wide window, two are side by side, three or more go two to a row', () => {
    const ids = ['d1', 'd2', 'd3', 's1'];
    const grid = (n: number) => foundOf(render(content({ found: [withPics('f:a', 'Words', ids.slice(0, n).map((id) => lp(id)))], ...noTeeth }, [])));
    expect(grid(1)).toContain('<div class="fgr one">');
    expect(grid(2)).toContain('<div class="fgr two">');
    expect(grid(3)).toContain('<div class="fgr many">');
    expect(grid(4)).toContain('<div class="fgr many">');
    expect(count(grid(4), '<figure>')).toBe(4);
  });

  it('the page carries the rules of the block: a calm single window, two columns, the odd last across the row, logical properties only', () => {
    const html = render(content({ found: [withPics('f:a', 'Words', [lp('d1')])], ...noTeeth }, []));
    expect(html).toContain('.fgr{display:grid;grid-template-columns:1fr 1fr');
    expect(html).toContain('.fgr.one svg.ph{aspect-ratio:auto;height:min(56vw,340px)}');
    expect(html).toContain('.fgr.many figure:last-child:nth-child(odd){grid-column:1/-1}');
    expect(html).not.toMatch(/margin-left|margin-right|padding-left|padding-right/);
    expect(html).not.toContain('<script');
  });

  it('a photo whose tooth has a sheet is a link to that sheet in its own copy; a photo with no sheet is a plain picture', () => {
    const found = [withPics('f:a', 'A deep cavity', [lp('d1', { sheet: 't47' }), lp('d2')])];
    const html = render(content({ found }, [tooth()]));
    const en = foundOf(html, 'en');
    expect(count(en, '<a class="fl" href="#en-t47" aria-label="Tooth 47, 1 photo">')).toBe(1);
    expect(count(en, '<a class="fl"')).toBe(1);
    expect(count(en, '<figure>')).toBe(2);
    // the link goes to a sheet that exists in that copy
    expect(copyOf(html, 'en')).toContain('<div id="en-t47" class="tp"');
    const ar = foundOf(html, 'ar');
    expect(ar).toContain('<a class="fl" href="#ar-t47"');
    expect(copyOf(html, 'ar')).toContain('<div id="ar-t47" class="tp"');
  });

  it('a link to a sheet the page does not have is not made (a stale sheet id never leaves a dead link)', () => {
    const html = render(content({ found: [withPics('f:a', 'A deep cavity', [lp('d1', { sheet: 't99' })])], ...noTeeth }, []));
    expect(foundOf(html)).not.toContain('<a class="fl"');
    expect(count(foundOf(html), '<use ')).toBe(1);
  });

  it("a group's sheet link is named for the group", () => {
    const html = render(content({ found: [withPics('f:a', 'Wear', [lp('d1', { sheet: 'g-upper' })])] }, [], [group()]));
    expect(foundOf(html)).toContain('<a class="fl" href="#en-g-upper" aria-label="Your upper teeth, 1 photo">');
  });

  it('the caption under a photo is the tooth it was taken for, else Before / After, escaped', () => {
    const found = [withPics('f:a', 'Stains', [lp('d1', { caption: 'Upper <left> molar' }), { id: 'd2', role: 'before' }, { id: 'd3', role: 'after' }])];
    const section = foundOf(render(content({ found, ...noTeeth }, [])));
    expect(section).toContain('<figcaption>Upper &lt;left&gt; molar</figcaption>');
    expect(section).toContain('<figcaption>Before</figcaption>');
    expect(section).toContain('<figcaption>After</figcaption>');
    expect(section).not.toContain('<left>');
  });

  it('the same photo under two findings is two windows on ONE symbol and one data address', () => {
    const found = [withPics('f:a', 'One', [lp('d1')]), withPics('f:b', 'Two', [lp('d1'), lp('d2')])];
    const html = render(content({ found, ...noTeeth }, []));
    expect(count(html, '<symbol ')).toBe(2);
    expect(count(html, 'data:image/png')).toBe(2);
    expect(count(foundOf(html, 'en'), '<use ')).toBe(3);
    expect(count(foundOf(html, 'ar'), '<use ')).toBe(3);
  });

  it('a photo with no picture bytes leaves the finding a plain bullet', () => {
    const html = render(content({ found: [withPics('f:a', 'No bytes', [lp('missing')])], ...noTeeth }, []));
    const section = foundOf(html);
    expect(section).toContain('<li>No bytes</li>');
    expect(section).not.toContain('class="fb"');
    expect(html).not.toContain('.fgr');
  });

  it("the thumbnail rows are gone: a sheet's photos are not repeated as a second list after the findings", () => {
    const html = render(content({ found: [withPics('f:a', 'A cavity', [lp('d1', { sheet: 't47' })])] }, [tooth({ foundPhotos: [fp('d1')] })]));
    expect(html).not.toContain('fshots');
    expect(html).not.toContain('class="fsa"');
    expect(html).not.toContain('<svg class="th"');
  });

  it('is in both copies, the Arabic one right to left', () => {
    const html = render(content({ found: [withPics('f:a', 'Gum recession', [lp('d1')])], ...noTeeth }, []));
    expect(html).toContain('<div class="L L-ar" lang="ar" dir="rtl">');
    expect(foundOf(html, 'ar')).toContain('<li class="fb"><p class="ft">Gum recession</p>');
    expect(copyOf(html, 'ar')).toContain('ما وجدناه</h2>');
  });

  it("escapes the finding's words", () => {
    const section = foundOf(render(content({ found: [withPics('f:a', '<img src=x onerror=1>', [lp('d1')])], ...noTeeth }, [])));
    expect(section).not.toContain('<img');
    expect(section).toContain('&lt;img src=x');
  });
});
