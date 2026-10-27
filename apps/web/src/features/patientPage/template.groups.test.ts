import { describe, expect, it } from 'vitest';
import type { PageContent, PageGroup, PageLine, PageTooth } from './content';
import { pageWords } from './pageWords';
import { renderPatientPage } from './template';
import { copyOf, textOf } from './testKit';

const line = (key: string, text: string): PageLine => ({ key, text, source: 'plain', auto: text });
const img = (n: number) => `data:image/png;base64,iVBORw0KGgo${'A'.repeat(20)}${n}AAAA`;
const IMAGES = { a1: img(1), a2: img(2), a3: img(3) };
const count = (html: string, needle: string) => html.split(needle).length - 1;

const BOND = 's:p:0|bond upper';
const CROWN = 's:p:0|crown';

const group = (over: Partial<PageGroup> = {}): PageGroup => ({
  id: 'upper',
  name: line('group:upper', 'Your upper teeth'),
  state: 'planned',
  found: [],
  plan: [line('group:upper:p:splint', 'Night guard')],
  steps: [],
  photos: [],
  ...over,
});
const tooth = (over: Partial<PageTooth> & { fdi: string }): PageTooth => ({ label: over.fdi, name: 'Upper right first molar', state: 'planned', found: [], plan: [], steps: [], photos: [], ...over });

function content(groups: PageGroup[], items: PageTooth[] = [], over: Partial<PageContent> = {}): PageContent {
  return {
    v: 1,
    lang: 'en',
    clinic: { name: 'Noor Dental', doctor: 'Dr Sara', logo: null },
    firstName: null,
    photos: [],
    found: [],
    teeth: { system: 'FDI', dentition: 'permanent', items, ...(groups.length ? { groups } : {}) },
    stages: [
      {
        id: 'p:0',
        title: line('t:p:0', 'Treatment'),
        owner: null,
        state: 'current',
        steps: [
          { ...line(BOND, 'Bond upper'), status: 'done', photos: [{ id: 'a2', role: 'before' }, { id: 'a3', role: 'after' }] },
          { ...line(CROWN, 'Crown'), status: 'now' },
        ],
      },
    ],
    progress: { done: 1, total: 2, percent: 50 },
    milestone: 'half',
    nextVisit: null,
    whatsapp: null,
    madeWith: true,
    ...over,
  };
}
const arabic = (c: PageContent): PageContent => ({
  ...c,
  lang: 'ar',
  teeth: c.teeth && {
    ...c.teeth,
    ...(c.teeth.groups ? { groups: c.teeth.groups.map((g) => ({ ...g, name: line(g.name.key, pageWords('ar').teeth.group.name[g.id]), plan: g.plan.map((l) => line(l.key, 'واقٍ ليلي')) })) } : {}),
  },
});
const render = (c: PageContent, ar: PageContent = arabic(c)) => renderPatientPage({ en: { ...c, lang: 'en' }, ar }, IMAGES, { origin: 'https://app.test' });
const sheetOf = (html: string, id: string) => {
  const from = html.indexOf(`<div id="${id}" class="tp"`);
  expect(from, id).toBeGreaterThan(-1);
  const next = html.indexOf('<div id="', from + 5);
  return html.slice(from, next < 0 ? html.indexOf('</section>', from) : next);
};
const mapOf = (html: string) => html.slice(html.indexOf('<svg class="mouth"'), html.indexOf('</svg>', html.indexOf('<svg class="mouth"')) + 6);

const STEP_GROUP = { key: BOND, text: 'Bond upper', status: 'done' as const };

describe('a group on the page', () => {
  const page = render(content([group({ steps: [STEP_GROUP], photos: [{ id: 'a2', role: 'before' }, { id: 'a3', role: 'after' }] })]));
  const en = copyOf(page, 'en');
  const ar = copyOf(page, 'ar');

  it('is ONE chip, named for the group and its treatment, and no tooth chip at all', () => {
    const chips = en.slice(en.indexOf('<ul class="tchips'), en.indexOf('</ul>', en.indexOf('<ul class="tchips')));
    expect(count(chips, '<li>')).toBe(1);
    expect(chips).toContain('class="tchip tgrp" href="#en-g-upper"');
    expect(chips).toContain('Your upper teeth · Night guard');
    expect(chips).toContain('aria-label="Your upper teeth, Night guard: Still to do"');
    expect(chips).toContain('<span class="lgm plan">');
    expect(en).not.toMatch(/id="en-t\d\d"/);
  });

  it('has its own sheet, opened the way a tooth’s is, with its plan, its steps and its photos', () => {
    const s = sheetOf(en, 'en-g-upper');
    expect(s).toContain('role="dialog" aria-labelledby="en-gh-upper"');
    expect(s).toContain('<h3 id="en-gh-upper"><bdi>Your upper teeth</bdi></h3>');
    expect(s).toContain('<span class="tag st-planned">Still to do</span>');
    expect(s).toContain('<h4>The plan for these teeth</h4>');
    expect(s).toContain('<li>Night guard</li>');
    expect(s).toContain('<h4>Done so far</h4>');
    expect(s).toContain('Bond upper');
    expect(count(s, '<use ')).toBe(2);
    expect(page).toContain('.tp:target{display:flex}');
  });

  it('shows each picture once in the whole page, however many places show it', () => {
    expect(count(page, '<symbol id="ph1"')).toBe(1);
    expect(count(page, '<symbol id="ph2"')).toBe(1);
    expect(count(page, '<symbol')).toBe(2);
  });

  it('draws the group once in the map: one link over a band, no link per tooth', () => {
    const map = mapOf(en);
    expect(count(map, '<a ')).toBe(1);
    expect(map).toContain('<a class="gl" tabindex="0" href="#en-g-upper" aria-label="Your upper teeth, Night guard: Still to do">');
    expect(count(map, 'class="gband"')).toBe(1);
    expect(map).toContain('class="th gb a1 b-plan c1"');
    expect(map).not.toMatch(/href="#en-t\d\d"/);
    // the teeth of the group are plain shapes, hidden from screen readers, and numbered
    expect(count(map, '<g class="u" aria-hidden="true">')).toBe(32);
  });

  it('puts the group’s own wording and the right-to-left markup in the Arabic copy, which is not mirrored', () => {
    expect(page).toContain('<div class="L L-ar" lang="ar" dir="rtl">');
    const chips = ar.slice(ar.indexOf('<ul class="tchips'), ar.indexOf('</ul>', ar.indexOf('<ul class="tchips')));
    expect(chips).toContain('href="#ar-g-upper"');
    expect(chips).toContain('أسنانك العلوية · واقٍ ليلي');
    expect(chips).toContain('aria-label="أسنانك العلوية، واقٍ ليلي: لم يُنجز بعد"');
    expect(sheetOf(ar, 'ar-g-upper')).toContain('خطة هذه الأسنان');
    // the map is drawn the same way in both copies
    const plain = (map: string) => map.replace(/aria-label="[^"]*"/g, '').replace(/<text class="rl[^>]*>[^<]*<\/text>/g, '');
    expect(plain(mapOf(ar).replaceAll('ar-g-upper', 'en-g-upper'))).toBe(plain(mapOf(en)));
  });

  it('has no script and carries the base the links need', () => {
    expect(page).not.toMatch(/<script|\son\w+=|javascript:/i);
    expect(page).toContain('<base href="about:srcdoc">');
  });

  it('counts a group as one area, never as a number of teeth', () => {
    const counts = en.slice(en.indexOf('<div class="sum pad">'), en.indexOf('</div></div></div>', en.indexOf('<div class="sum pad">')));
    expect(counts).toContain('Areas finished');
    expect(counts).toContain('Areas still to treat');
    expect(counts).not.toContain('Teeth finished');
    expect(textOf(en)).not.toMatch(/\b(16|32) teeth/);
    expect(ar).toContain('مناطق اكتمل علاجها');
  });

  it('says what the coloured band is in the hint', () => {
    expect(en).toContain('Tap a coloured tooth, or a coloured band around the teeth, to read its story.');
  });

  it('links a step about the group with ONE badge to the group, not a badge per tooth', () => {
    const timeline = en.slice(en.indexOf('<ol class="stages">'));
    const step = timeline.slice(timeline.indexOf('<li class="step is-done">'), timeline.indexOf('</li>', timeline.indexOf('<li class="step is-done">')));
    expect(count(step, '<a ')).toBe(1);
    expect(step).toContain('class="tb tbg" href="#en-g-upper" aria-label="Your upper teeth"');
  });
});

describe('a tooth that is also part of a group', () => {
  const c = content([group()], [tooth({ fdi: '16', plan: [line('tooth:16:p:crown', 'A crown on the tooth')], groups: ['upper'] })]);
  const html = render(c);
  const en = copyOf(html, 'en');

  it('keeps its chip and its sheet, and the sheet links to the group in one short line', () => {
    expect(count(en, 'class="tchip"')).toBe(1);
    expect(en).toContain('class="tchip tgrp"');
    const s = sheetOf(en, 'en-t16');
    expect(s).toContain('<div class="also"><span>Also part of:</span><a class="tb tbg" href="#en-g-upper"><bdi>Your upper teeth · Night guard</bdi></a></div>');
    expect(s).toContain('A crown on the tooth');
  });

  it('puts the group chip before the single tooth chips', () => {
    expect(en.indexOf('href="#en-g-upper" aria-label')).toBeGreaterThan(-1);
    const chips = en.slice(en.indexOf('<ul class="tchips'), en.indexOf('</ul>', en.indexOf('<ul class="tchips')));
    expect(chips.indexOf('tgrp')).toBeLessThan(chips.indexOf('href="#en-t16"'));
  });

  it('draws the tooth over the band, as its own link, and the group as one link under it', () => {
    const map = mapOf(en);
    expect(count(map, '<a ')).toBe(2);
    expect(map.indexOf('href="#en-g-upper"')).toBeLessThan(map.indexOf('href="#en-t16"'));
  });

  it('counts one group and one tooth', () => {
    expect(en).toContain('<dd translate="no">2</dd>');
  });
});

describe('the three views and the states of a group', () => {
  it('marks a done group green with a tick badge, in the chip and the map, and a group in progress with a dot', () => {
    const done = copyOf(render(content([group({ state: 'done', steps: [STEP_GROUP] })])), 'en');
    expect(mapOf(done)).toContain('class="th gb a1 b-done c1"');
    expect(done).toContain('<span class="lgm done">');
    expect(done).toContain('<span class="tag st-done">Done</span>');
    const now = copyOf(render(content([group({ state: 'now', steps: [STEP_GROUP] })])), 'en');
    expect(mapOf(now)).toContain('b-now');
    expect(now).toContain('<span class="lgm now">');
  });

  it('carries the three view switches, and the band and its badge answer to all three (never colour alone)', () => {
    const html = render(content([group()]));
    for (const v of ['start', 'today', 'plan']) expect(html).toContain(`id="mv-en-${v}"`);
    const css = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
    expect(css).toContain('.mouth .b-plan .gband{fill:var(--now-soft);stroke:var(--accent);stroke-width:2;stroke-dasharray:4 2.6}');
    expect(css).toContain('.mv-start:checked~.mwrap .mouth .th.a1 .gband');
    expect(css).toContain('.mv-plan:checked~.mwrap .mouth .th.c1 .gband');
    expect(css).toContain('.mouth .u,.mouth .gbd{pointer-events:none}');
    // one badge in the hollow of the arch, with the same marks as a tooth
    const map = mapOf(copyOf(html, 'en'));
    expect(map).toMatch(/<g class="gbd th gb a1 b-plan c1" aria-hidden="true"><g transform="translate\([\d.]+ [\d.]+\)"><circle class="cr" r="9"\/><path class="m-tick"/);
  });
});

describe('only groups', () => {
  it('lists no tooth and the section still shows, in both languages', () => {
    const c = content([group(), group({ id: 'lower', name: line('group:lower', 'Your lower teeth'), plan: [line('group:lower:p:splint', 'Night guard')] })]);
    const html = render(c);
    for (const lang of ['en', 'ar'] as const) {
      const copy = copyOf(html, lang);
      expect(count(copy, '<li><a class="tchip')).toBe(2);
      expect(copy).toContain(`href="#${lang}-g-lower"`);
    }
    expect(html).not.toMatch(/id="(?:en|ar)-t\d\d"/);
  });

  it('is no bigger than a page with a single tooth: a full-mouth treatment is one entry, not thirty-two', () => {
    const whole = group({ id: 'whole', name: line('group:whole', 'All your teeth'), plan: [line('group:whole:p:whitening', 'Whitening')] });
    const withGroup = render(content([whole])).length;
    const oneTooth = render(content([], [tooth({ fdi: '16', plan: [line('tooth:16:p:crown', 'A crown on the tooth')] })])).length;
    expect(withGroup - oneTooth).toBeLessThan(12 * 1024);
  });
});
