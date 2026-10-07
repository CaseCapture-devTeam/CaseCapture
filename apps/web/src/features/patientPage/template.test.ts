import { beforeAll, describe, expect, it } from 'vitest';
import { loadWordingOf } from './build';
import type { PageWording } from './wording';
import { getSpecialty } from '@/app/stores';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { cycleMark, setNextVisit, setOwner, writeJourney } from '@/features/cases/journey';
import type { CaseRecord } from '@/domain/types';
import { chipTwin, labelTwin } from './wording';
import { patientPageContent, type ContentOptions, type PageContent } from './content';
import { renderPatientPage, ringDash, whatsappHref } from './template';
import { pageWords } from './pageWords';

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

function content(c: CaseRecord, over: Partial<ContentOptions> = {}): PageContent {
  return patientPageContent(c, getSpecialty('ortho'), wording, {
    lang: 'en',
    photoIds: ['o', 'b', 'a'],
    showName: false,
    say: {},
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
const page = (c: CaseRecord = ortho(), over: Partial<ContentOptions> = {}, origin = 'https://app.test') => renderPatientPage(content(c, over), IMAGES, { origin });
const bodyOf = (html: string) => html.slice(html.indexOf('<body>'));

describe('the document', () => {
  it('is standalone HTML with the language, direction, viewport and noindex', () => {
    const en = page();
    expect(en.startsWith('<!doctype html>')).toBe(true);
    expect(en).toContain('<html lang="en" dir="ltr">');
    expect(en).toContain('name="viewport"');
    expect(en).toContain('<meta name="robots" content="noindex, nofollow">');
    expect(en).toContain('<title>Your treatment journey</title>');
    const ar = page(ortho(), { lang: 'ar' });
    expect(ar).toContain('<html lang="ar" dir="rtl">');
    expect(ar).toContain('IBM Plex Sans Arabic');
    expect(ar).toContain('<title>رحلة علاجك</title>');
  });

  it('has no script, no event handler, nothing loaded from anywhere', () => {
    for (const html of [page(), page(ortho(), { lang: 'ar' })]) {
      expect(html).not.toMatch(/<script/i);
      expect(html).not.toMatch(/\son[a-z]+\s*=/i);
      expect(html).not.toMatch(/javascript:/i);
      expect(html).not.toMatch(/<link[\s>]/i);
      expect(html).not.toMatch(/@import|url\(\s*['"]?https?:/i);
      expect(html).not.toMatch(/src="https?:/i);
    }
  });

  it('uses logical CSS only: nothing says left or right', () => {
    const css = page().slice(page().indexOf('<style>'), page().indexOf('</style>'));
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

describe('the sections, in order', () => {
  it('shows every section for a full case, in the agreed order', () => {
    const c = ortho();
    writeJourney(c, setNextVisit(c.journey, '2026-10-14'));
    const html = bodyOf(page(c));
    const order = ['class="clinic"', 'Your treatment journey', 'id="h-progress"', 'id="h-situation"', 'id="h-found"', 'id="h-steps"', 'id="h-visit"', 'I have a question', 'This page is private', 'Made with CaseCapture'];
    const at = order.map((s) => html.indexOf(s));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((x, y) => x - y)).toEqual(at);
  });

  it('leaves out what is not there', () => {
    const c = ortho();
    c.problem = {};
    c.plan = [];
    c.steps = {};
    c.doctor = '';
    const html = page(c, { whatsapp: null, madeWith: false, logo: null, clinic: '', doctor: '', photoIds: [] });
    for (const s of ['h-situation', 'h-found', 'h-progress', 'h-steps', 'h-teeth', 'h-visit', 'I have a question', 'Made with CaseCapture', 'class="clinic"']) expect(html).not.toContain(s);
    expect(html).toContain('This page is private: only people with this link can open it.');
  });

  it('has no "Your plan" section: the plan rows of a case never reach the page, in either language', () => {
    for (const lang of ['en', 'ar'] as const) {
      const row = labelTwin(wording, 'planRow', 'Appliance', lang, 'ortho');
      const value = chipTwin(wording, 'ortho', 'Roth', lang);
      expect(row, 'the fixture row has a plain title').toBeTruthy();
      expect(value, 'the fixture value has a plain twin').toBeTruthy();
      const html = page(ortho(), { lang });
      expect(html).not.toContain('h-plan');
      expect(html).not.toContain('class="group"');
      expect(html).not.toContain(lang === 'en' ? '>Your plan</h2>' : '>خطتك</h2>');
      expect(html).not.toContain(row!);
      expect(html).not.toContain(value!);
      expect(html).not.toContain('Roth');
      expect(html).toContain(pageWords(lang).found);
      expect(html).toContain('id="h-found"');
    }
  });

  it('an Arabic page has no English word on it but the names the dentist typed, and "CaseCapture"', () => {
    const c = ortho();
    c.doctor = '';
    writeJourney(c, setOwner(c.journey, 'p:1', 'د. سارة'));
    writeJourney(c, setNextVisit(c.journey, '2026-10-14'));
    const html = page(c, { lang: 'ar', clinic: '', doctor: '', logo: null });
    const text = html
      .replace(/<style>[\s\S]*?<\/style>/, '')
      .replace(/<title>[\s\S]*?<\/title>/, '')
      .replace(/<[^>]*>/g, ' ')
      .replace(/CaseCapture/g, '');
    expect(text.match(/[A-Za-z]+/g) ?? []).toEqual([]);
  });

  it('shows the next visit only when one is set', () => {
    expect(page()).not.toContain('Your next visit');
    const c = ortho();
    writeJourney(c, setNextVisit(c.journey, '2026-10-14'));
    expect(page(c)).toContain('Your next visit');
    expect(page(c)).toMatch(/14 October 2026/);
  });

  it('greets by first name only when it is on', () => {
    expect(page()).not.toContain('Mona');
    const named = page(ortho(), { showName: true });
    expect(named).toContain('<p class="kicker"><bdi>Hello Mona</bdi></p>');
    expect(named).not.toContain('Hassan Ali');
    expect(page(ortho(), { showName: true, lang: 'ar' })).toContain('أهلًا Mona');
  });

  it('puts before and after side by side with their captions, and other photos below with empty alt text', () => {
    const html = page();
    expect(html).toMatch(/<div class="pair"><figure><img src="data:image\/jpeg[^"]*" alt="" loading="lazy"><figcaption>Before<\/figcaption><\/figure><figure><img[^>]*><figcaption>After<\/figcaption><\/figure><\/div>/);
    expect(html).toMatch(/<div class="grid one"><figure><img src="data:image\/png/);
    expect(html).not.toMatch(/alt="[^"]/);
  });

  it('never uses a picture that is not a data image', () => {
    const html = renderPatientPage(content(ortho()), { b: 'https://evil.test/x.png', a: 'javascript:alert(1)', o: PNG });
    expect(html).not.toContain('evil.test');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('class="pair"');
  });
});

describe('the specialists', () => {
  it('are named under their stage only when the dentist switched it on, in both languages', () => {
    const c = ortho();
    writeJourney(c, setOwner(c.journey, 'p:1', 'Dr. Khaled'));
    for (const off of [page(c), page(c, { showSpecialists: false }), page(c, { lang: 'ar' })]) {
      expect(off).not.toContain('Khaled');
      expect(off).not.toContain('class="owner"');
      expect(off).not.toContain('with Dr');
      expect(off).not.toContain('مع د');
    }
    expect(page(c, { showSpecialists: true })).toContain('<span class="owner"><bdi>with Dr. Khaled</bdi></span>');
    expect(page(c, { lang: 'ar', showSpecialists: true })).toContain('<bdi>مع Dr. Khaled</bdi>');
  });
});

describe('the progress', () => {
  it('is a ring with a text equivalent, the count in its middle and one warm sentence', () => {
    const c = ortho();
    writeJourney(c, cycleMark(c.journey, 'p:0', 'Extractions', 1));
    const html = page(c);
    expect(html).not.toContain('<progress');
    expect(html).toContain('<svg viewBox="0 0 120 120" role="img" aria-label="1 of 3 steps done">');
    expect(html).toContain('<div class="rc" aria-hidden="true"><b>1 of 3</b><span>Steps done</span></div>');
    expect(html).toContain('A good start. Every visit moves you one step forward.');
    const ar = page(c, { lang: 'ar' });
    expect(ar).toContain('aria-label="الخطوات المنجزة: 1 من 3"');
    expect(ar).toContain('<b>1 من 3</b><span>الخطوات المنجزة</span>');
    expect(ar).toContain('بداية طيبة. كل زيارة تقرّبك خطوة.');
  });

  it('draws the ring from a dash worked out in TypeScript: nothing for 0 %, 43 % and a full circle for 100 %', () => {
    const ring = (done: number, total: number, lang: 'en' | 'ar' = 'en') => {
      const html = renderPatientPage({ ...content(ortho()), lang, progress: { done, total, percent: Math.round((done / total) * 100) } }, IMAGES);
      return html.match(/<circle class="rv"[^>]*>/)?.[0] ?? null;
    };
    expect(ringDash(0)).toEqual({ on: 0, off: 326.73 });
    expect(ringDash(43)).toEqual({ on: 140.49, off: 186.24 });
    expect(ringDash(100)).toEqual({ on: 326.73, off: 0 });
    expect(ring(0, 7)).toBeNull();
    expect(ring(3, 7)).toBe('<circle class="rv" cx="60" cy="60" r="52" transform="rotate(-90 60 60)" stroke-dasharray="140.49 186.24"/>');
    expect(ring(7, 7)).toContain('stroke-dasharray="326.73 0"');
    // it starts at 12 o'clock and goes clockwise in both languages (nothing mirrors the drawing), and it needs no pathLength
    expect(ring(3, 7, 'ar')).toBe(ring(3, 7));
    expect(page()).not.toContain('pathLength');
    // the ring fills once on load and falls back to its final value without motion
    expect(page()).toContain('@keyframes ringfill{from{stroke-dasharray:0 327}}');
    expect(page()).toContain('.rv{stroke:var(--ok);stroke-linecap:round;animation:ringfill .9s ease-out}');
  });

  it('puts the next visit in a pill of the card, and the full section stays further down', () => {
    const c = ortho();
    writeJourney(c, setNextVisit(c.journey, '2026-10-14'));
    const html = page(c);
    expect(html).toMatch(/<p class="pill">Next visit: [^<]*14 October 2026<\/p>/);
    expect(html.indexOf('class="pill"')).toBeLessThan(html.indexOf('id="h-steps"'));
    expect(html).toContain('id="h-visit"');
    expect(page(c, { lang: 'ar' })).toMatch(/<p class="pill">الزيارة القادمة: /);
    expect(page()).not.toContain('class="pill"');
  });

  it('says halfway, almost done and complete', () => {
    const c = ortho();
    c.steps = { '0': [{ text: 'a', hl: false }, { text: 'b', hl: false }], '1': [], '2': [] };
    let j = c.journey;
    j = cycleMark(j, 'p:0', 'a', 1);
    writeJourney(c, j);
    expect(page(c)).toContain('Halfway there. Thank you for keeping your visits.');
    writeJourney(c, cycleMark(j, 'p:0', 'b', 1));
    expect(page(c)).toContain('All the steps of your plan are done. Thank you for your trust.');
  });

  it('shows each stage with a word, its owner and its steps with words for screen readers', () => {
    const c = ortho();
    writeJourney(c, cycleMark(c.journey, 'p:0', 'Extractions', 1));
    writeJourney(c, setOwner(c.journey, 'p:1', 'Dr. Sara'));
    const html = page(c, { showSpecialists: true });
    expect(html).toContain('class="stage is-current"');
    expect(html).toContain('class="stage is-todo"');
    expect(html).toContain('<span class="tag">Now</span>');
    expect(html).toContain('<span class="tag">Next</span>');
    expect(html).toContain('<span class="cnt">2 steps</span>');
    expect(page(c, { lang: 'ar' })).toContain('<span class="cnt">الخطوات: 2</span>');
    expect(html).toContain('<bdi>with Dr. Sara</bdi>');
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
    const html = page();
    const href = /<a class="btn" href="([^"]+)" target="_blank" rel="noopener">I have a question<\/a>/.exec(html)![1]!;
    expect(href).toBe('https://wa.me/201001234567?text=Hello%2C%20I%20have%20a%20question%20about%20my%20treatment.');
    for (const secret of ['Mona', 'Hassan', 'Smile', 'F-1']) expect(decodeURIComponent(href)).not.toContain(secret);
    expect(whatsappHref('+20 (100) 123-4567', 'x y')).toBe('https://wa.me/201001234567?text=x%20y');
  });

  it('is written in Arabic for an Arabic page', () => {
    expect(page(ortho(), { lang: 'ar' })).toContain('عندي سؤال');
    expect(decodeURIComponent(/wa\.me\/\d+\?text=([^"]+)"/.exec(page(ortho(), { lang: 'ar' }))![1]!)).toBe(pageWords('ar').askText);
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
    const html = page(c, { showName: true, clinic: '<u>Clinic</u>', doctor: '<s>Dr</s>', say: { 't:p:0': '<svg onload=alert(3)>' } });
    expect(html).not.toMatch(/<img src=x/);
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toContain('<svg onload');
    expect(html).not.toContain('<b>Label');
    expect(html).not.toContain('<i>Mona');
    expect(html).not.toContain('<u>Clinic');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('&lt;svg onload=alert(3)&gt;');
  });
});

describe('Made with CaseCapture', () => {
  it('links to the app home when on, and is absent when off', () => {
    expect(page()).toContain('<a href="https://app.test/" target="_blank" rel="noopener">Made with CaseCapture</a>');
    expect(page(ortho(), { madeWith: false })).not.toContain('Made with CaseCapture');
    expect(page(ortho(), { lang: 'ar' })).toContain('صُنع بواسطة CaseCapture');
  });

  it('is printed without a link when the address is not known', () => {
    expect(renderPatientPage(content(ortho()), IMAGES)).toContain('<p class="made">Made with CaseCapture</p>');
  });
});
