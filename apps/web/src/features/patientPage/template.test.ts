import { beforeAll, describe, expect, it } from 'vitest';
import { loadWordingOf } from './build';
import type { PageWording } from './wording';
import { getSpecialty } from '@/app/stores';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { cycleMark, setNextVisit, setOwner, writeJourney } from '@/features/cases/journey';
import type { CaseRecord } from '@/domain/types';
import { chipTwin, labelTwin } from './wording';
import { NO_SAY, mapContents, patientPageContents, type BilingualContent, type BilingualOptions } from './content';
import { renderPatientPage, ringDash, whatsappHref } from './template';
import { pageWords } from './pageWords';
import { copyOf, textOf } from './testKit';

let wording: PageWording | null = null;
beforeAll(async () => {
  wording = await loadWordingOf('ortho', ['ortho']);
});

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const JPG = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';

function ortho(): CaseRecord {
  const { c } = fixtureCase('ortho');
  c.problem = { '0': [{ text: 'Mouth breather', hl: false }], '1': [{ text: 'Class II skeletal', hl: false }] };
  c.plan = [{ id: 'a', label: 'Appliance', values: ['Roth'] }];
  c.steps = { '0': [{ text: 'Extractions', hl: false }, { text: 'Bond upper', hl: false }], '1': [{ text: 'Space closure', hl: false }], '2': [] };
  c.patient.name = 'Mona Hassan Ali';
  c.beforeIds = ['b'];
  c.afterIds = ['a'];
  return c;
}
const PHOTOS = [
  { id: 'b', category: 'extraoral', order: 0, cover: false },
  { id: 'a', category: 'final', order: 1, cover: false },
  { id: 'o', category: 'intraoral', order: 2, cover: true },
];
const IMAGES = { b: JPG, a: JPG, o: PNG };

function contents(c: CaseRecord, over: Partial<BilingualOptions> = {}): BilingualContent {
  return patientPageContents(c, getSpecialty('ortho'), wording, {
    photoIds: ['o', 'b', 'a'],
    showName: false,
    say: NO_SAY,
    photos: PHOTOS,
    clinic: 'Smile Clinic',
    doctor: 'Hassan',
    logo: PNG,
    whatsapp: '+201001234567',
    madeWith: true,
    today: '2026-10-06',
    ...over,
  });
}
const page = (c: CaseRecord = ortho(), over: Partial<BilingualOptions> = {}, origin = 'https://app.test') => renderPatientPage(contents(c, over), IMAGES, { origin });
const en = (html: string) => copyOf(html, 'en');
const ar = (html: string) => copyOf(html, 'ar');
const count = (html: string, needle: string) => html.split(needle).length - 1;

describe('the document', () => {
  it('is standalone HTML that is built with English checked (the viewer opens it as it was sent, else as the phone speaks), with the viewport, noindex and a title in both languages', () => {
    const html = page();
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('<html lang="en" dir="ltr">');
    expect(html).toContain('name="viewport"');
    expect(html).toContain('<meta name="robots" content="noindex, nofollow">');
    expect(html).toContain('<title>Your treatment journey · رحلة علاجك</title>');
    expect(html).toContain('IBM Plex Sans Arabic');
    // the Arabic font stack belongs to the Arabic copy only, not to the whole body
    expect(html).toMatch(/\[lang=ar\]\{font-family:'IBM Plex Sans Arabic'/);
    expect(html).not.toMatch(/body\{[^}]*IBM Plex/);
  });

  it('holds an English copy and an Arabic copy, each with its own language and direction', () => {
    const html = page();
    expect(count(html, '<div class="L L-en" lang="en" dir="ltr">')).toBe(1);
    expect(count(html, '<div class="L L-ar" lang="ar" dir="rtl">')).toBe(1);
    expect(html.indexOf('class="L L-en"')).toBeLessThan(html.indexOf('class="L L-ar"'));
    expect(en(html)).toContain(pageWords('en').title);
    expect(ar(html)).toContain(pageWords('ar').title);
    expect(en(html)).not.toContain(pageWords('ar').title);
    expect(ar(html)).not.toContain(pageWords('en').title);
  });

  it('has no script, no event handler, nothing loaded from anywhere', () => {
    for (const html of [page(), page(ortho(), { showName: true, say: { en: { 't:p:0': 'x' }, ar: {} } })]) {
      expect(html).not.toMatch(/<script/i);
      expect(html).not.toMatch(/\son[a-z]+\s*=/i);
      expect(html).not.toMatch(/javascript:/i);
      expect(html).not.toMatch(/<link[\s>]/i);
      expect(html).not.toMatch(/@import|url\(\s*['"]?https?:/i);
      expect(html).not.toMatch(/src="https?:/i);
    }
  });

  it('uses logical CSS only: nothing says left or right', () => {
    const html = page();
    const css = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
    expect(css).not.toMatch(/(^|[;{\s])(left|right)\s*:/);
    expect(css).not.toMatch(/(margin|padding|border)-(left|right)/);
    expect(css).not.toMatch(/text-align\s*:\s*(left|right)/);
    expect(css).toContain('inset-inline-start');
    expect(css).toContain('padding-inline-start');
  });

  it('is calm and readable: 18px type, a 640px column, a dark-mode palette', () => {
    const html = page();
    expect(html).toContain('font-size:18px');
    expect(html).toContain('max-width:640px');
    expect(html).toContain('@media (prefers-color-scheme:dark)');
    expect(html).toContain('color-scheme');
  });
});

describe('the language switch', () => {
  const css = (html: string) => html.slice(html.indexOf('<style>'), html.indexOf('</style>'));

  it('is two radio buttons hidden by a clip, English checked, in front of the copies and the switch', () => {
    const html = page();
    expect([...html.matchAll(/<input class="sr lg" type="radio" name="lg" id="(lg-\w+)" value="(\w+)" autocomplete="off" aria-describedby="lg-d"( checked)?>/g)].map((m) => [m[1], m[2], !!m[3]])).toEqual([
      ['lg-en', 'en', true],
      ['lg-ar', 'ar', false],
    ]);
    expect(count(html, 'name="lg"')).toBe(2);
    const at = (s: string) => html.indexOf(s);
    expect(at('id="lg-ar"')).toBeLessThan(at('class="lgbar"'));
    expect(at('class="lgbar"')).toBeLessThan(at('class="L L-en"'));
    expect(at('class="L L-en"')).toBeLessThan(at('class="L L-ar"'));
    // hidden by a clip, never by display:none (a display:none radio cannot be reached by the keyboard)
    expect(css(html)).toMatch(/\.sr\{position:absolute;width:1px;height:1px;[^}]*clip:rect\(0,0,0,0\)/);
    expect(css(html)).not.toMatch(/\.(?:lg|sr)[^{]*\{[^}]*display:none/);
  });

  it('shows two labels wired to the radios, with the name of the language in that language, and a group name in both languages', () => {
    const html = page();
    expect(html).toContain('<label for="lg-en" lang="en">English</label><label for="lg-ar" lang="ar">العربية</label>');
    expect(html).toContain('<div class="lgs" role="group" aria-label="Language · اللغة">');
    expect(html).toContain('<span id="lg-d" class="sr">Language · اللغة</span>');
    // both labels and both radios are outside the copies: the page has one switch
    expect(html.indexOf('for="lg-ar"')).toBeLessThan(html.indexOf('class="L L-en"'));
  });

  it('hides the other copy by a sibling rule: English is what shows by default, the Arabic button shows the Arabic copy', () => {
    const style = css(page());
    expect(style).toContain('.L-ar{display:none}');
    expect(style).toContain('#lg-ar:checked~.L-en{display:none}');
    expect(style).toContain('#lg-ar:checked~.L-ar{display:block}');
  });

  it('makes the chosen language a raised, bordered, bold pill with a tick, rings the focused one, and is 44 px tall', () => {
    const style = css(page());
    expect(style).toMatch(/#lg-en:checked~\.lgbar \[for=lg-en\],#lg-ar:checked~\.lgbar \[for=lg-ar\]\{[^}]*border-color:var\(--accent\)[^}]*font-weight:700[^}]*box-shadow/);
    // not by colour alone: the chosen label also gets a tick
    expect(style).toMatch(/#lg-en:checked~\.lgbar \[for=lg-en\]::before,#lg-ar:checked~\.lgbar \[for=lg-ar\]::before\{content:"";[^}]*clip-path:var\(--tick\)/);
    expect(style).toMatch(/#lg-en:focus-visible~\.lgbar \[for=lg-en\],#lg-ar:focus-visible~\.lgbar \[for=lg-ar\]\{outline:3px solid var\(--accent\)/);
    expect(style).toMatch(/\.lgs label\{[^}]*min-height:44px/);
  });
});

describe('the sections, in order', () => {
  it('shows every section for a full case, in the agreed order, in each copy', () => {
    const c = ortho();
    writeJourney(c, setNextVisit(c.journey, '2026-10-14'));
    const html = page(c);
    for (const [copy, p] of [[en(html), 'en-'] as const, [ar(html), 'ar-'] as const]) {
      const w = p === 'en-' ? pageWords('en') : pageWords('ar');
      const order = ['class="clinic"', w.title, `id="${p}h-progress"`, `id="${p}h-found"`, `id="${p}h-steps"`, `id="${p}h-visit"`, w.ask, w.private, w.madeWith];
      const at = order.map((s) => copy.indexOf(s));
      expect(at.every((i) => i >= 0), p).toBe(true);
      expect([...at].sort((x, y) => x - y), p).toEqual(at);
    }
  });

  it('leaves out what is not there', () => {
    const c = ortho();
    c.problem = {};
    c.plan = [];
    c.steps = {};
    c.doctor = '';
    const html = page(c, { whatsapp: null, madeWith: false, logo: null, photoIds: [], clinic: '', doctor: '' });
    for (const s of ['h-found', 'h-progress', 'h-steps', 'h-teeth', 'h-visit', 'I have a question', 'عندي سؤال', 'Made with CaseCapture', 'class="clinic"', '<symbol', 'class="defs"']) expect(html).not.toContain(s);
    expect(en(html)).toContain('This page is private: only people with this link can open it.');
    expect(ar(html)).toContain(pageWords('ar').private);
    // the switch is still there
    expect(html).toContain('class="lgbar"');
  });

  it('has no "Your plan" section: the plan rows of a case never reach the page, in either language', () => {
    for (const lang of ['en', 'ar'] as const) {
      const row = labelTwin(wording, 'planRow', 'Appliance', lang, 'ortho');
      const value = chipTwin(wording, 'ortho', 'Roth', lang);
      expect(row, 'the fixture row has a plain title').toBeTruthy();
      expect(value, 'the fixture value has a plain twin').toBeTruthy();
      const html = copyOf(page(), lang);
      expect(html).not.toContain('h-plan');
      expect(html).not.toContain('class="group"');
      expect(html).not.toContain(lang === 'en' ? '>Your plan</h2>' : '>خطتك</h2>');
      expect(html).not.toContain(row!);
      expect(html).not.toContain(value!);
      expect(html).not.toContain('Roth');
      expect(html).toContain(pageWords(lang).found);
      expect(html).toContain(`id="${lang}-h-found"`);
    }
  });

  it('an Arabic copy has no English word on it but the names the dentist typed, and "CaseCapture"; an English copy has no Arabic letter', () => {
    const c = ortho();
    c.doctor = '';
    writeJourney(c, setOwner(c.journey, 'p:1', 'د. سارة'));
    writeJourney(c, setNextVisit(c.journey, '2026-10-14'));
    const html = page(c, { clinic: '', doctor: '', logo: null });
    const arabic = textOf(ar(html)).replace(/CaseCapture/g, '');
    expect(arabic.match(/[A-Za-z]+/g) ?? []).toEqual([]);
    const english = textOf(en(html));
    expect(english.match(/\p{Script=Arabic}+/gu) ?? []).toEqual([]);
  });

  it('shows the next visit only when one is set', () => {
    expect(en(page())).not.toContain('Your next visit');
    const c = ortho();
    writeJourney(c, setNextVisit(c.journey, '2026-10-14'));
    expect(en(page(c))).toContain('Your next visit');
    expect(en(page(c))).toMatch(/14 October 2026/);
    expect(ar(page(c))).toContain(pageWords('ar').nextVisit);
  });

  it('greets by first name only when it is on', () => {
    expect(page()).not.toContain('Mona');
    const named = page(ortho(), { showName: true });
    expect(en(named)).toContain('<p class="kicker"><bdi>Hello <bdi translate="no">Mona</bdi></bdi></p>');
    expect(named).not.toContain('Hassan Ali');
    expect(ar(named)).toContain('أهلًا <bdi translate="no">Mona</bdi>');
  });

  it('puts before and after side by side with their captions, and other photos below, every picture through <use>', () => {
    const html = en(page());
    expect(html).toMatch(/<div class="pair"><figure><svg class="ph" viewBox="0 0 4 3" style="aspect-ratio:4\/3" aria-hidden="true"><use href="#ph\d"\/><\/svg><figcaption>Before<\/figcaption><\/figure><figure><svg[^>]*><use href="#ph\d"\/><\/svg><figcaption>After<\/figcaption><\/figure><\/div>/);
    expect(html).toMatch(/<div class="grid one"><figure><svg class="ph"/);
    expect(html).not.toContain('<img');
    expect(page()).not.toMatch(/alt="[^"]/);
    expect(ar(page())).toContain(`<figcaption>${pageWords('ar').before}</figcaption>`);
  });

  it('never uses a picture that is not a data image', () => {
    const html = renderPatientPage(contents(ortho()), { b: 'https://evil.test/x.png', a: 'javascript:alert(1)', o: PNG });
    expect(html).not.toContain('evil.test');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('class="pair"');
  });
});

describe('each picture is written once, whatever the number of copies and places', () => {
  it('writes the bytes of every distinct picture, and of the logo, exactly once', () => {
    const html = page();
    // three photos (two of them have the same bytes, as the fixture is small) and the logo: four pictures, four data addresses
    expect(count(html, 'data:image')).toBe(4);
    expect(count(html, '<symbol id=')).toBe(4);
    expect(count(html, '<image href=')).toBe(4);
    // each is shown through <use>, in both copies
    for (const id of ['ph1', 'ph2', 'ph3', 'ph-logo']) {
      expect(count(en(html), `<use href="#${id}"/>`), `en ${id}`).toBe(1);
      expect(count(ar(html), `<use href="#${id}"/>`), `ar ${id}`).toBe(1);
    }
    expect(html.indexOf('<svg class="defs"')).toBeLessThan(html.indexOf('id="lg-en"'));
  });

  it('puts the logo through a symbol too, and has no picture rules for a page without pictures', () => {
    const html = page(ortho(), { logo: null, photoIds: [] });
    expect(html).not.toContain('data:image');
    expect(html).not.toContain('svg.ph');
  });
});

describe('the specialists', () => {
  it('are named under their stage only when the dentist switched it on, in both languages', () => {
    const c = ortho();
    writeJourney(c, setOwner(c.journey, 'p:1', 'Dr. Khaled'));
    for (const off of [page(c), page(c, { showSpecialists: false })]) {
      expect(off).not.toContain('Khaled');
      expect(off).not.toContain('class="owner"');
      expect(off).not.toContain('with Dr');
      expect(off).not.toContain('مع د');
    }
    const on = page(c, { showSpecialists: true });
    expect(en(on)).toContain('<span class="owner"><bdi>with <bdi translate="no">Dr. Khaled</bdi></bdi></span>');
    expect(ar(on)).toContain('<bdi>مع <bdi translate="no">Dr. Khaled</bdi></bdi>');
  });
});

describe('the progress', () => {
  it('is a ring with a text equivalent, the count in its middle and one warm sentence', () => {
    const c = ortho();
    writeJourney(c, cycleMark(c.journey, 'p:0', 'Extractions', 1));
    const html = page(c);
    expect(html).not.toContain('<progress');
    expect(en(html)).toContain('<svg viewBox="0 0 120 120" role="img" aria-label="1 of 3 steps done">');
    expect(en(html)).toContain('<div class="rc" aria-hidden="true"><b><bdi translate="no">1</bdi> of <bdi translate="no">3</bdi></b><span>Steps done</span></div>');
    expect(en(html)).toContain('A good start. Every visit moves you one step forward.');
    expect(ar(html)).toContain('aria-label="الخطوات المنجزة: 1 من 3"');
    expect(ar(html)).toContain('<b><bdi translate="no">1</bdi> من <bdi translate="no">3</bdi></b><span>الخطوات المنجزة</span>');
    expect(ar(html)).toContain('بداية طيبة. كل زيارة تقرّبك خطوة.');
  });

  it('draws the ring from a dash worked out in TypeScript: nothing for 0 %, 43 % and a full circle for 100 %', () => {
    const rings = (done: number, total: number) => {
      const html = renderPatientPage(
        mapContents(contents(ortho()), (x) => ({ ...x, progress: { done, total, percent: Math.round((done / total) * 100) } })),
        IMAGES,
      );
      return [...html.matchAll(/<circle class="rv"[^>]*>/g)].map((m) => m[0]);
    };
    expect(ringDash(0)).toEqual({ on: 0, off: 326.73 });
    expect(ringDash(43)).toEqual({ on: 140.49, off: 186.24 });
    expect(ringDash(100)).toEqual({ on: 326.73, off: 0 });
    expect(rings(0, 7)).toEqual([]);
    const three = '<circle class="rv" cx="60" cy="60" r="52" transform="rotate(-90 60 60)" stroke-dasharray="140.49 186.24"/>';
    // it starts at 12 o'clock and goes clockwise in both copies (nothing mirrors the drawing), and it needs no pathLength
    expect(rings(3, 7)).toEqual([three, three]);
    expect(rings(7, 7)[1]).toContain('stroke-dasharray="326.73 0"');
    expect(page()).not.toContain('pathLength');
    // the ring fills once on load and falls back to its final value without motion
    expect(page()).toContain('@keyframes ringfill{from{stroke-dasharray:0 327}}');
    expect(page()).toContain('.rv{stroke:var(--ok);stroke-linecap:round;animation:ringfill .9s ease-out}');
  });

  it('puts the next visit in a pill of the card, and the full section stays further down', () => {
    const c = ortho();
    writeJourney(c, setNextVisit(c.journey, '2026-10-14'));
    const html = en(page(c));
    expect(html).toMatch(/<p class="pill">Next visit: [^<]*14 October 2026<\/p>/);
    expect(html.indexOf('class="pill"')).toBeLessThan(html.indexOf('id="en-h-steps"'));
    expect(html).toContain('id="en-h-visit"');
    expect(ar(page(c))).toMatch(/<p class="pill">الزيارة القادمة: /);
    expect(page()).not.toContain('class="pill"');
  });

  it('says halfway, almost done and complete', () => {
    const c = ortho();
    c.steps = { '0': [{ text: 'a', hl: false }, { text: 'b', hl: false }], '1': [], '2': [] };
    let j = c.journey;
    j = cycleMark(j, 'p:0', 'a', 1);
    writeJourney(c, j);
    expect(en(page(c))).toContain('Halfway there. Thank you for keeping your visits.');
    writeJourney(c, cycleMark(j, 'p:0', 'b', 1));
    expect(en(page(c))).toContain('All the steps of your plan are done. Thank you for your trust.');
  });

  it('shows each stage with a word, its owner and its steps with words for screen readers', () => {
    const c = ortho();
    writeJourney(c, cycleMark(c.journey, 'p:0', 'Extractions', 1));
    writeJourney(c, setOwner(c.journey, 'p:1', 'Dr. Sara'));
    const html = en(page(c, { showSpecialists: true }));
    expect(html).toContain('class="stage is-current"');
    expect(html).toContain('class="stage is-todo"');
    expect(html).toContain('<span class="tag">Now</span>');
    expect(html).toContain('<span class="tag">Next</span>');
    expect(html).toContain('<span class="cnt">2 steps</span>');
    expect(ar(page(c))).toContain('<span class="cnt">الخطوات: 2</span>');
    expect(html).toContain('<bdi>with <bdi translate="no">Dr. Sara</bdi></bdi>');
    expect(html).toContain('class="step is-done"');
    expect(html).toContain('class="step is-now"');
    expect(html).toContain('<span class="sr"> (Done)</span>');
    expect(html).toContain('<span class="now-tag">Now</span>');
    expect(html).toContain('<span class="sr"> (Next)</span>');
    // the marks are shapes, hidden from screen readers
    expect(html).toContain('<span class="mark" aria-hidden="true"></span>');
    expect(html).toContain('<span class="sm" aria-hidden="true"></span>');
  });

  it('carries no date of a past step', () => {
    const c = ortho();
    writeJourney(c, cycleMark(c.journey, 'p:0', 'Extractions', Date.UTC(2026, 2, 3, 12)));
    const html = page(c);
    expect(html).not.toMatch(/March|3 Mar|2026-03|\b2026\b.*\b2026\b/);
  });
});

describe('the question button', () => {
  it('opens WhatsApp to the clinic number with a short message that holds nothing about the patient', () => {
    const html = en(page());
    const href = /<a class="btn" href="([^"]+)" target="_blank" rel="noopener">I have a question<\/a>/.exec(html)![1]!;
    expect(href).toBe('https://wa.me/201001234567?text=Hello%2C%20I%20have%20a%20question%20about%20my%20treatment.');
    for (const secret of ['Mona', 'Hassan', 'Smile', 'F-1']) expect(decodeURIComponent(href)).not.toContain(secret);
    expect(whatsappHref('+20 (100) 123-4567', 'x y')).toBe('https://wa.me/201001234567?text=x%20y');
  });

  it('is written in Arabic in the Arabic copy, with the Arabic message', () => {
    expect(ar(page())).toContain('عندي سؤال');
    expect(decodeURIComponent(/wa\.me\/\d+\?text=([^"]+)"/.exec(ar(page()))![1]!)).toBe(pageWords('ar').askText);
  });

  it('is not shown without a clinic number', () => {
    expect(page(ortho(), { whatsapp: null })).not.toContain('wa.me');
  });
});

describe('everything is escaped', () => {
  it('turns markup from the case into text', () => {
    const c = ortho();
    const evil = '<img src=x onerror=alert(1)>';
    c.problem = { '0': [{ text: evil, hl: false }] };
    c.plan = [{ id: 'z', label: '<b>Label</b>', values: ['"><script>alert(2)</script>'] }];
    c.steps = { '0': [{ text: "'; DROP TABLE", hl: false }], '1': [], '2': [] };
    writeJourney(c, setOwner(c.journey, 'p:0', '</bdi><script>x</script>'));
    c.patient.name = '<i>Mona</i>';
    const html = page(c, { showName: true, clinic: '<u>Clinic</u>', doctor: '<s>Dr</s>', say: { en: { 't:p:0': '<svg onload=alert(3)>' }, ar: { 't:p:0': '<svg onload=alert(4)>' } } });
    expect(html).not.toMatch(/<img src=x/);
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toContain('<svg onload');
    expect(html).not.toContain('<b>Label');
    expect(html).not.toContain('<i>Mona');
    expect(html).not.toContain('<u>Clinic');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(en(html)).toContain('&lt;svg onload=alert(3)&gt;');
    expect(ar(html)).toContain('&lt;svg onload=alert(4)&gt;');
  });
});

describe('Made with CaseCapture', () => {
  it('links to the app home when on, and is absent when off', () => {
    expect(en(page())).toContain('<a href="https://app.test/" target="_blank" rel="noopener">Made with CaseCapture</a>');
    expect(page(ortho(), { madeWith: false })).not.toContain('Made with CaseCapture');
    expect(ar(page())).toContain('صُنع بواسطة CaseCapture');
  });

  it('is printed without a link when the address is not known', () => {
    expect(en(renderPatientPage(contents(ortho()), IMAGES))).toContain('<p class="made">Made with CaseCapture</p>');
  });
});
