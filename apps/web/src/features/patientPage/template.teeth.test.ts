import { describe, expect, it } from 'vitest';
import type { PageContent, PageLine, PageStage, PageTooth } from './content';
import { renderPatientPage } from './template';
import { copyOf } from './testKit';

const line = (key: string, text: string): PageLine => ({ key, text, source: 'plain', auto: text });
// three different tiny pictures (the bytes only have to differ)
const img = (n: number) => `data:image/png;base64,iVBORw0KGgo${'A'.repeat(20)}${n}AAAA`;
const IMAGES = { a1: img(1), a2: img(2), a3: img(3) };
const count = (html: string, needle: string) => html.split(needle).length - 1;

const tooth = (over: Partial<PageTooth> & { fdi: string }): PageTooth => ({
  label: over.fdi,
  name: 'Upper right first molar',
  state: 'planned',
  found: [],
  plan: [],
  steps: [],
  photos: [],
  ...over,
});

const ROOT = 's:p:0|root canal';
const CROWN = 's:p:0|crown';

const teethOf = (): PageTooth[] => [
  tooth({
    fdi: '16',
    state: 'done',
    found: [line('tooth:16:f:caries', 'A cavity in the tooth')],
    plan: [line('tooth:16:p:rct', 'Root canal treatment to save the tooth')],
    steps: [{ key: ROOT, text: 'Root canal', status: 'done' }, { key: CROWN, text: 'Crown', status: 'now' }],
    photos: [{ id: 'a2', role: 'before' }, { id: 'a3', role: 'after' }],
  }),
  tooth({ fdi: '26', state: 'now', steps: [{ key: CROWN, text: 'Crown', status: 'now' }] }),
  tooth({ fdi: '36', state: 'planned' }),
];

function content(over: Partial<PageContent> = {}, teeth: PageTooth[] | null = teethOf()): PageContent {
  return {
    v: 1,
    lang: 'en',
    clinic: { name: 'Noor Dental', doctor: 'Dr Sara', logo: null },
    firstName: null,
    photos: [{ id: 'a1', role: 'before' }],
    found: [line('f:x', 'A cavity')],
    ...(teeth ? { teeth: { system: 'FDI' as const, dentition: 'permanent' as const, items: teeth } } : {}),
    stages: [
      {
        id: 'p:0',
        title: line('t:p:0', 'Treatment'),
        owner: null,
        state: 'current',
        steps: [
          { ...line(ROOT, 'Root canal'), status: 'done', photos: [{ id: 'a2', role: 'before' }, { id: 'a3', role: 'after' }] },
          { ...line(CROWN, 'Crown'), status: 'now' },
        ],
      },
    ],
    progress: { done: 1, total: 2, percent: 50 },
    milestone: 'half',
    nextVisit: null,
    whatsapp: '201000000000',
    madeWith: true,
    ...over,
  };
}
/** The page for one content; the Arabic copy is made from `arabic` when given (the same content by default: only the fixed words of the page differ). */
const render = (c: PageContent, arabic: PageContent = c, images: Record<string, string> = IMAGES) =>
  renderPatientPage({ en: { ...c, lang: 'en' }, ar: { ...arabic, lang: 'ar' } }, images, { origin: 'https://app.test' });
/** The English copy of that page, and the Arabic one. */
const english = (c: PageContent, arabic?: PageContent) => copyOf(render(c, arabic), 'en');
const arabicOf = (c: PageContent, arabic?: PageContent) => copyOf(render(c, arabic), 'ar');
const cssOf = (html: string) => html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
const sheetOf = (html: string, id: string) => {
  const from = html.indexOf(`<div id="${id}" class="tp"`);
  const next = html.indexOf('<div id="', from + 5);
  return html.slice(from, next < 0 ? html.indexOf('</section>', from) : next);
};
const stage = (id: string, title: string, state: PageStage['state'], steps: string[]): PageStage => ({
  id,
  title: line(`t:${id}`, title),
  owner: null,
  state,
  steps: steps.map((t) => ({ ...line(`s:${id}|${t}`, t), status: state === 'done' ? ('done' as const) : ('next' as const) })),
});
const idsOf = (html: string) => [...html.matchAll(/ id="([^"]*)"/g)].map((m) => m[1]!);

describe('the page, in order', () => {
  it('with teeth: progress card, your mouth, what we found (with the group of photos), step by step, next visit, question, private, made with', () => {
    const html = english(content({ nextVisit: 'Tuesday 14 October 2026' }));
    const order = ['id="en-h-progress"', 'id="en-h-teeth"', 'id="en-h-found"', 'id="en-h-steps"', 'id="en-h-visit"', 'I have a question', 'This page is private', 'Made with CaseCapture'];
    const at = order.map((s) => html.indexOf(s));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((x, y) => x - y)).toEqual(at);
    expect(html).toContain('<h2 id="en-h-teeth" class="pad">Your mouth</h2>');
    expect(html).toContain('<h2 id="en-h-steps">Step by step</h2>');
  });

  it('without teeth: progress card, what we found, step by step; no map, no radios, no sheets, no <base>', () => {
    const html = render(content({}, null));
    const copy = copyOf(html, 'en');
    const at = ['id="en-h-progress"', 'id="en-h-found"', 'id="en-h-steps"'].map((s) => copy.indexOf(s));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((x, y) => x - y)).toEqual(at);
    for (const gone of ['class="tsec"', 'name="mv-', 'class="mouth"', 'class="tp"', 'class="tb"', 'tchip', '<base', '.tp:target', 'mv-start', 'html:has(']) expect(html, gone).not.toContain(gone);
    // the language switch is not a part of the teeth section
    expect(html).toContain('name="lg"');
  });
});

describe('the mouth map and its three views', () => {
  it('draws every listed tooth as a link to its sheet, with the name, the number and the state in words', () => {
    const html = english(content());
    expect([...html.matchAll(/<a tabindex="0" href="#en-t(\d\d)" aria-label="([^"]*)">/g)].map((m) => [m[1], m[2]])).toEqual([
      ['16', 'Tooth 16, upper right first molar: Done'],
      ['26', 'Tooth 26, upper right first molar: In progress'],
      ['36', 'Tooth 36, upper right first molar: Still to do'],
    ]);
    expect(html).toContain('<svg class="mouth"');
    expect(html).toContain('>Your right</text>');
    expect(html).toContain('>Your left</text>');
  });

  it('has, in each copy, exactly three radio buttons of its own with matching labels, Today checked, hidden by a clip and never by display:none, and no form', () => {
    const page = render(content());
    for (const lang of ['en', 'ar'] as const) {
      const html = copyOf(page, lang);
      expect(count(html, `name="mv-${lang}"`)).toBe(3);
      const radios = [...html.matchAll(new RegExp(`<input class="sr mv mv-(\\w+)" type="radio" name="mv-${lang}" id="mv-${lang}-(\\w+)" autocomplete="off" aria-describedby="mv-${lang}-d"( checked)?>`, 'g'))];
      expect(radios.map((m) => [m[1], m[2], !!m[3]])).toEqual([['start', 'start', false], ['today', 'today', true], ['plan', 'plan', false]]);
      for (const v of ['start', 'today', 'plan']) expect(html).toMatch(new RegExp(`<label class="lb-${v}" for="mv-${lang}-${v}">[^<]+</label>`));
      expect(html).toContain(`<span id="mv-${lang}-d" class="sr">`);
      // the radios come before the map, the tabs and the captions: the views are switched by sibling rules
      const at = (s: string) => html.indexOf(s);
      expect(at(`id="mv-${lang}-plan"`)).toBeLessThan(at('class="mtabs'));
      expect(at('class="mtabs')).toBeLessThan(at('class="mwrap"'));
      expect(at('class="mwrap"')).toBeLessThan(at('class="mcap'));
    }
    expect(copyOf(page, 'en')).toContain('<label class="lb-start" for="mv-en-start">At the start</label><label class="lb-today" for="mv-en-today">Today</label><label class="lb-plan" for="mv-en-plan">The plan</label>');
    expect(copyOf(page, 'en')).toContain('>Choose what the picture shows</span>');
    // the two copies never share a radio group, a label target or an id
    expect(count(page, 'name="mv-en"')).toBe(3);
    expect(count(page, 'name="mv-ar"')).toBe(3);
    expect(page).not.toContain('name="mv"');
    expect(page).not.toMatch(/<form/i);
    expect(cssOf(page)).toMatch(/\.sr\{position:absolute;width:1px;height:1px;[^}]*clip:rect\(0,0,0,0\)/);
    expect(cssOf(page)).not.toMatch(/(?:^|\})\.(?:sr|mv|lg)\{[^}]*display:none/);
  });

  it('switches the views by sibling rules on classes (one set for both copies); today is what shows when nothing is chosen; the only :has( is the scroll lock', () => {
    const page = render(content());
    const css = cssOf(page);
    expect(css).toContain('.mv-start:checked~.mwrap .mouth');
    expect(css).toContain('.mv-plan:checked~.mwrap .mouth');
    expect(css).toContain('.mcap,.mleg{display:none}');
    for (const v of ['start', 'today', 'plan']) {
      expect(css).toContain(`.mv-${v}:checked~p.v-${v}`);
      expect(css).toContain(`.mv-${v}:checked~ul.v-${v}`);
    }
    // no rule is keyed on the id of a copy's radio: the rules are written once
    expect(css).not.toMatch(/#mv-/);
    // the scroll lock is one rule, and it only counts a sheet inside the copy that is showing
    expect(css).toContain('html:has(#lg-en:checked):has(.L-en .tp:target),html:has(#lg-ar:checked):has(.L-ar .tp:target){overflow:hidden}');
    expect(css.match(/:has\(/g)).toHaveLength(4);
    expect(css).not.toContain('html:has(.tp:target)');
    for (const lang of ['en', 'ar'] as const) {
      const html = copyOf(page, lang);
      expect(count(html, 'class="mcap pad v-')).toBe(3);
      expect(count(html, 'class="mleg pad v-')).toBe(3);
    }
    const html = copyOf(page, 'en');
    expect(html).toContain('This is where each tooth stands today.');
    expect(html).toContain('These are the teeth your treatment is about.');
    expect(html).toContain('This is the picture when every step is done.');
    expect(html).toContain('Part of your treatment');
    expect(html).toContain('Treatment finished');
  });

  it('makes the selected tab a raised, bordered, bold pill and rings the focused one; tabs, chips, badges, Close and stage summaries are 44 px tall', () => {
    const css = cssOf(render(content()));
    expect(css).toContain('.mv-today:checked~.mtabs .lb-today');
    expect(css).toMatch(/\.lb-plan\{[^}]*border-color:var\(--accent\)[^}]*font-weight:700[^}]*box-shadow/);
    expect(css).toMatch(/\.mv-today:focus-visible~\.mtabs \.lb-today[^{]*\{outline:3px solid var\(--accent\)/);
    expect(css).toMatch(/\.mtabs label\{[^}]*min-height:44px/);
    // badges, chips, Close and the "12 teeth" button share one rule
    expect(css).toMatch(/\.tb,\.tchip,\.close,\.tmore>summary\{[^}]*min-width:44px;min-height:44px/);
    expect(css).toMatch(/\.stage>details>summary\{[^}]*min-height:44px/);
  });

  it('gives the map the width of a phone: 6 px of side padding on the section on small screens, a 420 px map, nothing wider than the screen', () => {
    const css = cssOf(render(content()));
    expect(css).toMatch(/@media \(max-width:640px\)\{\.tsec\{padding-inline:6px\}\.tsec \.pad\{margin-inline:12px\}\}/);
    expect(css).toContain('.mwrap{max-width:420px;margin-inline:auto}');
    expect(css).toMatch(/\.mouth\{[^}]*width:100%;height:auto;max-width:420px/);
    expect(css).toContain('.mwrap{direction:ltr}');
  });

  it('shows a hint, by a plain paragraph, that never goes away by a style rule', () => {
    const html = render(content());
    expect(copyOf(html, 'en')).toContain('<p class="thint pad">Tap a coloured tooth to read its story.</p>');
    expect(cssOf(html)).not.toMatch(/\.thint[^{]*\{[^}]*display:none/);
  });

  it('puts every tooth link in the srcdoc frame on its own document: <base href="about:srcdoc">, and only with the section', () => {
    expect(render(content())).toContain('<base href="about:srcdoc">');
    expect(count(render(content()), '<base')).toBe(1);
    expect(render(content({}, null))).not.toContain('<base');
  });
});

describe('the chips, the counts and the next step', () => {
  const chips = (html: string, p = 'en') =>
    [...html.matchAll(new RegExp(`<a class="tchip" href="#${p}-t(\\d\\d)" aria-label="([^"]*)"><span class="lgm (\\w+)"></span><bdi dir="ltr" translate="no">([^<]*)</bdi></a>`, 'g'))].map((m) => ({ fdi: m[1], aria: m[2], cue: m[3], label: m[4] }));

  it('has one linked, labelled chip per listed tooth, the state also as a mark, and each points at a sheet that exists', () => {
    const html = english(content());
    expect(chips(html)).toEqual([
      { fdi: '16', aria: 'Tooth 16, upper right first molar: Done', cue: 'done', label: '16' },
      { fdi: '26', aria: 'Tooth 26, upper right first molar: In progress', cue: 'now', label: '26' },
      { fdi: '36', aria: 'Tooth 36, upper right first molar: Still to do', cue: 'plan', label: '36' },
    ]);
    expect(html).toContain('<p class="chipsT pad">Teeth in your treatment</p>');
    for (const c of chips(html)) expect(html).toContain(`<div id="en-t${c.fdi}" class="tp"`);
    expect(cssOf(render(content()))).toContain('.lgm.plan{border-style:dashed}');
  });

  it('writes the number in the dentist’s numbering, left to right', () => {
    const html = english(content({}, [tooth({ fdi: '16', label: 'UR6', state: 'done' })]));
    expect(chips(html)[0]).toMatchObject({ fdi: '16', label: 'UR6' });
    expect(html).toContain('aria-label="Tooth UR6, upper right first molar: Done"');
  });

  it('says what is done so far and what is still to do, one encouraging line, and the next step with its teeth', () => {
    const html = english(content());
    expect(html).toContain('<h3>Done so far</h3><dl><div class="srow"><dt>Teeth finished</dt><dd translate="no">1</dd></div><div class="srow"><dt>Steps done</dt><dd translate="no">1</dd></div></dl>');
    expect(html).toContain('<h3>Still to do</h3><dl><div class="srow"><dt>Teeth still to treat</dt><dd translate="no">2</dd></div><div class="srow"><dt>Steps left</dt><dd translate="no">1</dd></div></dl>');
    expect(html).toContain('<p class="cheer pad">Each visit you keep brings the end closer.</p>');
    const next = html.slice(html.indexOf('class="nextb pad"'), html.indexOf('<div id="en-t16"'));
    expect(next).toContain('<p class="nextl">Next: Crown</p>');
    expect(next).toMatch(/href="#en-t16"[^>]*>.*href="#en-t26"/);
    expect(next).not.toContain('href="#en-t36"');
  });

  it('has one line for every milestone, in both languages, and none without a milestone', () => {
    const lines = { ready: 'Your first visit starts it all.', started: 'Each visit you keep brings the end closer.', half: 'Each visit you keep brings the end closer.', almost: 'Only a little is left. Please keep your next visits.', complete: 'Nothing is left to do. Regular check-ups help you look after your teeth.' } as const;
    for (const [m, text] of Object.entries(lines)) expect(english(content({ milestone: m as keyof typeof lines }))).toContain(`<p class="cheer pad">${text}</p>`);
    expect(arabicOf(content({ milestone: 'complete' }))).toContain('<p class="cheer pad">لم يبقَ شيء. الفحوص الدورية تساعدك على العناية بأسنانك.</p>');
    expect(english(content({ milestone: null }))).not.toContain('class="cheer');
  });

  it('has no "Next:" line when no step is happening now', () => {
    const c = content();
    c.stages[0]!.steps[1]!.status = 'next';
    expect(render(c)).not.toContain('class="nextb');
  });
});

describe('a tooth’s sheet', () => {
  it('is a dialog with a dimmed backdrop link and a sticky header with Close, hidden until its link is the target', () => {
    const page = render(content());
    for (const lang of ['en', 'ar'] as const) {
      for (const f of ['16', '26', '36']) {
        expect(copyOf(page, lang)).toContain(`<div id="${lang}-t${f}" class="tp" role="dialog" aria-labelledby="${lang}-th${f}" tabindex="-1"><a class="scrim" href="#close" tabindex="-1" aria-hidden="true"></a><div class="sheet" tabindex="-1"><div class="shead"><h3 id="${lang}-th${f}">`);
      }
    }
    expect(copyOf(page, 'en')).toContain('<a class="close" href="#close">Close</a>');
    expect(copyOf(page, 'ar')).toContain('<a class="close" href="#close">إغلاق</a>');
    const css = cssOf(page);
    expect(css).toContain('.tp{display:none;position:fixed;inset:0;z-index:20;flex-direction:column;justify-content:flex-end}');
    expect(css).toContain('.tp:target{display:flex}');
    expect(css).toMatch(/\.sheet\{position:relative;max-height:86%;overflow-y:auto;overscroll-behavior:contain/);
    expect(css).toMatch(/\.shead\{position:sticky;inset-block-start:0/);
    expect(css).toContain('@media (min-width:700px){.tp{justify-content:center;align-items:center}.sheet{width:min(520px,calc(100% - 32px))');
    expect(page).not.toContain('aria-modal');
    expect(page).toContain('<h3 id="en-th16"><bdi>Tooth <bdi dir="ltr" translate="no">16</bdi> · upper right first molar</bdi></h3>');
  });

  it('closes by links to #close, and nothing on the page has that id (an unmatched fragment scrolls nowhere)', () => {
    const page = render(content());
    expect(page).not.toMatch(/id="close"/);
    expect(page).not.toMatch(/name="close"/);
    expect(count(copyOf(page, 'en'), 'href="#close"')).toBe(6);
    expect(count(copyOf(page, 'ar'), 'href="#close"')).toBe(6);
  });

  it('answers every link to a tooth with a sheet, and every link of a copy points into that copy', () => {
    const page = render(content());
    const ids = new Set(idsOf(page));
    const links = [...page.matchAll(/ href="#([^"]*)"/g)].map((m) => m[1]!).filter((id) => id !== 'close');
    expect(links.length).toBeGreaterThan(18);
    for (const id of links) expect(ids.has(id), id).toBe(true);
    for (const lang of ['en', 'ar'] as const) {
      const own = [...copyOf(page, lang).matchAll(/ href="#([^"]*)"/g)].map((m) => m[1]!).filter((id) => id !== 'close' && !/^ph\d/.test(id));
      expect(own.length).toBeGreaterThan(9);
      for (const id of own) expect(id.startsWith(`${lang}-t`), `${lang}: ${id}`).toBe(true);
    }
  });

  it('is a div inside the section, after the chips, and none of the page’s boxes can trap a fixed element', () => {
    const page = render(content());
    const html = copyOf(page, 'en');
    expect(html.indexOf('<ul class="tchips')).toBeLessThan(html.indexOf('<div id="en-t16"'));
    expect(html.indexOf('<div id="en-t36"')).toBeLessThan(html.indexOf('</section>', html.indexOf('<div id="en-t36"')));
    expect(page).not.toMatch(/<section id="(?:en|ar)-t\d\d"/);
    // no rule of an ancestor of a sheet (html, body, the copy, main, section, the map) says transform, filter, contain or will-change
    const rules = [...cssOf(page).matchAll(/(?:^|\})\s*([^{}@]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1]!.trim(), body: m[2]! }));
    for (const r of rules) {
      if (!/^(?:html|body|\.L(?:-\w+)?|\.page|section|\.tsec|\.mm)(?:[ ,:.].*)?$/.test(r.sel) || /^(?:section|\.tsec|\.mm)\s*[.>]/.test(r.sel)) continue;
      if (/::?(?:before|after)/.test(r.sel)) continue;
      expect(r.body, r.sel).not.toMatch(/(?:^|;)\s*(?:transform|filter|contain|will-change|perspective|backdrop-filter)\s*:/);
    }
  });

  it('tells the story in order: found, the plan for this tooth, done so far, still to do (with the current step flagged), photos', () => {
    const p16 = sheetOf(copyOf(render(content()), 'en'), 'en-t16');
    const at = (s: string) => p16.indexOf(s);
    const order = ['<h4>What we found</h4>', 'A cavity in the tooth', '<h4>The plan for this tooth</h4>', 'Root canal treatment to save the tooth', '<h4>Done so far</h4>', '<h4>Still to do</h4>', 'class="pics"'];
    expect(order.every((s) => at(s) >= 0)).toBe(true);
    expect(order.map(at)).toEqual([...order.map(at)].sort((a, b) => a - b));
    const done = p16.slice(at('<h4>Done so far</h4>'), at('<h4>Still to do</h4>'));
    const todo = p16.slice(at('<h4>Still to do</h4>'), at('class="pics"'));
    expect(done).toContain('<li class="step is-done">');
    expect(done).toContain('Root canal');
    expect(done).not.toContain('Crown');
    expect(todo).toContain('<li class="step is-now">');
    expect(todo).toContain('<span class="now-tag">Now</span>');
    expect(todo).not.toContain('Root canal');
    expect(p16).toContain('<span class="tag st-done">Done</span>');
  });

  it('leaves out a heading that has nothing under it', () => {
    const html = english(content());
    const p36 = sheetOf(html, 'en-t36');
    for (const h of ['What we found', 'The plan for this tooth', 'Done so far', 'Still to do']) expect(p36, h).not.toContain(`<h4>${h}</h4>`);
    expect(p36).toContain('<span class="tag st-planned">Still to do</span>');
    const p26 = sheetOf(html, 'en-t26');
    expect(p26).not.toContain('<h4>Done so far</h4>');
    expect(p26).toContain('<h4>Still to do</h4>');
    const only = sheetOf(english(content({}, [tooth({ fdi: '47', state: 'planned', plan: [line('k', 'Removing the tooth')] })])), 'en-t47');
    expect(only).toContain('Removing the tooth');
    expect(only).not.toContain('<h4>Still to do</h4>');
  });
});

describe('a sheet and the language switch', () => {
  it('lets a sheet lock the scroll only when it sits in the copy that is showing, and a sheet of the hidden copy is never drawn', () => {
    const css = cssOf(render(content()));
    // the lock names the copy through the checked radio: the English sheet counts only with English checked, the Arabic one with Arabic checked
    expect(css).toContain('html:has(#lg-en:checked):has(.L-en .tp:target)');
    expect(css).toContain('html:has(#lg-ar:checked):has(.L-ar .tp:target)');
    // not a sibling combinator inside :has( ): WebKit does not re-evaluate that one when a radio button or the target changes
    expect(css).not.toMatch(/:has\([^)]*~/);
    // a hidden copy is display:none, and a sheet is a descendant of its copy, so it cannot be drawn
    expect(css).toContain('#lg-ar:checked~.L-en{display:none}');
    expect(css).toContain('.L-ar{display:none}');
    const page = render(content());
    for (const lang of ['en', 'ar'] as const) expect(page.indexOf(`<div id="${lang}-t16"`)).toBeGreaterThan(page.indexOf(`class="L L-${lang}"`));
    expect(page.indexOf('<div id="en-t16"')).toBeLessThan(page.indexOf('class="L L-ar"'));
  });
});

describe('the timeline', () => {
  const stagesOf = (html: string) => [...html.matchAll(/<li class="stage is-(\w+)"><span class="mark" aria-hidden="true"><\/span><details( open)?><summary>/g)].map((m) => [m[1], !!m[2]]);

  it('closes the finished stages and opens the current and the future ones', () => {
    const c = content({}, null);
    c.stages = [stage('p:0', 'Check-up', 'done', ['a']), stage('p:1', 'Fillings', 'current', ['b', 'c']), stage('p:2', 'Crowns', 'todo', ['d'])];
    const html = english(c);
    expect(stagesOf(html)).toEqual([['done', false], ['current', true], ['todo', true]]);
    expect(html).toContain('<summary><h3>Check-up</h3><span class="tag">Done</span><span class="cnt">1 step</span></summary>');
    expect(html).toContain('<span class="cnt">2 steps</span>');
  });

  it('opens the last stage when every stage is finished', () => {
    const c = content({}, null);
    c.stages = [stage('p:0', 'Check-up', 'done', ['a']), stage('p:1', 'Fillings', 'done', ['b'])];
    c.progress = { done: 2, total: 2, percent: 100 };
    expect(stagesOf(english(c))).toEqual([['done', false], ['done', true]]);
    expect(stagesOf(arabicOf(c))).toEqual([['done', false], ['done', true]]);
  });

  it('has a chevron that turns when the stage opens, by a style rule only, and a fade of 0.15 s', () => {
    const css = cssOf(render(content({}, null)));
    expect(css).toContain('details[open]>summary::after{transform:rotate(180deg)}');
    expect(css).toContain('details[open]>:not(summary){animation:fadein .15s ease-out}');
    expect(css).toMatch(/summary:focus-visible\{outline:3px solid/);
  });

  it('puts a badge under each step that some tooth lists, linked to that tooth, and none under the others', () => {
    const html = english(content());
    const timeline = html.slice(html.indexOf('id="en-h-steps"'));
    const step = (text: string) => timeline.slice(timeline.indexOf(`<span class="txt">${text}`), timeline.indexOf('</li>', timeline.indexOf(`<span class="txt">${text}`)));
    expect(step('Root canal')).toContain('<div class="tbw"><div class="tbs"><a class="tb" href="#en-t16" aria-label="Tooth 16"><bdi dir="ltr" translate="no">16</bdi></a></div></div>');
    const crown = step('Crown');
    expect([...crown.matchAll(/<a class="tb" href="#en-t(\d\d)" aria-label="([^"]*)">/g)].map((m) => [m[1], m[2]])).toEqual([['16', 'Tooth 16'], ['26', 'Tooth 26']]);
    // a step no tooth lists has no badge; a tooth with no step is on no badge
    const c = content();
    c.stages[0]!.steps.push({ ...line('s:p:0|polish', 'Polish'), status: 'next' });
    const html2 = english(c);
    const polish = html2.slice(html2.indexOf('<span class="txt">Polish'), html2.indexOf('</li>', html2.indexOf('<span class="txt">Polish')));
    expect(polish).not.toContain('class="tb"');
    expect(count(html2, 'href="#en-t36"')).toBe(2); // the map and the chip, no badge
  });

  it('gives a badge the number of the dentist’s system and a name that says "Tooth", in Arabic too', () => {
    const c = content({}, [tooth({ fdi: '16', label: 'UR6', steps: [{ key: ROOT, text: 'Root canal', status: 'done' }] })]);
    expect(english(c)).toContain('<a class="tb" href="#en-t16" aria-label="Tooth UR6"><bdi dir="ltr" translate="no">UR6</bdi></a>');
    expect(arabicOf(c)).toContain('<a class="tb" href="#ar-t16" aria-label="السن UR6"><bdi dir="ltr" translate="no">UR6</bdi></a>');
  });

  it('holds more than six badges in a small nested details, six or fewer in the open', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => tooth({ fdi: String(11 + i), steps: [{ key: ROOT, text: 'Root canal', status: 'done' }] }));
    const six = english(content({}, many(6)));
    expect(six).not.toContain('class="tmore"');
    expect(count(six, 'class="tb"')).toBe(6);
    const twelve = english(content({}, many(8).concat(many(12).slice(8).map((t, i) => ({ ...t, fdi: String(21 + i) })))));
    expect(twelve).toContain('<details class="tmore"><summary>12 teeth</summary><div class="tbs">');
    expect(count(twelve, 'class="tb"')).toBe(12);
    expect(arabicOf(content({}, many(7)))).toContain('<summary>الأسنان: 7</summary>');
  });

  it('has no badges when the dentist switched the teeth off', () => {
    const html = english(content({}, null));
    expect(html).not.toContain('class="tb"');
    expect(html).not.toContain('class="tmore"');
    expect(html).toContain('class="step is-done"');
  });
});

describe('the progress ring and the palette', () => {
  it('has the three new variables in light and in dark', () => {
    const css = cssOf(render(content()));
    expect(css).toContain('--warn:#B45309;--warn-soft:#FDF1D7;--scrim:rgb(8 12 18/.5)');
    expect(css).toContain('--warn:#FBBF24;--warn-soft:#3A2A08;--scrim:rgb(0 0 0/.6)');
    expect(css).toMatch(/@media \(prefers-color-scheme:dark\)\{:root\{[^}]*--scrim:/);
  });

  it('keeps every animation for people whose device asks for less motion, only gentler (slower, a 12 px slide), and animates only transform and opacity (plus the ring’s own dash)', () => {
    const css = cssOf(render(content()));
    expect(css).not.toMatch(/@media \(prefers-reduced-motion:reduce\)\{[^}]*animation:none/);
    expect(css).toContain('@media (prefers-reduced-motion:reduce){.rv{animation-duration:1.44s}details[open]>:not(summary){animation-duration:.24s}.tp:target .sheet{animation-name:sheetin-gentle;animation-duration:.35s}.tp:target .scrim{animation-duration:.35s}@keyframes sheetin-gentle{from{opacity:0;transform:translateY(12px)}}}');
    expect(css).toContain('.tp:target .sheet{animation:sheetin .22s ease-out}');
    expect(css).toContain('@keyframes sheetin{from{opacity:0;transform:translateY(28px)}}');
    expect(css).toContain('@keyframes fadein{from{opacity:0}}');
    // the ring starts from empty and its base state is the final value
    expect(css).toContain('@keyframes ringfill{from{stroke-dasharray:0 327}}');
    expect(css).not.toMatch(/transition:(?!none)/);
  });
});

describe('the page is plain HTML and CSS', () => {
  it('has no script, no event handler, no javascript: link, nothing loaded from the network, no form', () => {
    const html = render(content());
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
    expect(html).not.toMatch(/javascript:/i);
    expect(html).not.toMatch(/<(iframe|object|embed|link|form)\b/i);
    expect(html).not.toMatch(/(?:src|srcset|poster)="(?!data:image)/i);
    expect(html).not.toMatch(/url\((?!["']?data:)/i);
    expect(html).not.toMatch(/@import/i);
    // every link is the patient's own fragment, the WhatsApp line or the "Made with" link
    for (const h of html.matchAll(/ href="([^"]*)"/g)) expect(h[1], h[1]).toMatch(/^(#|about:srcdoc$|data:image\/|https:\/\/wa\.me\/|https:\/\/app\.test\/)/);
  });

  it('uses logical properties only', () => {
    const css = cssOf(render(content()));
    expect(css).not.toMatch(/(?:margin|padding|border)-(?:left|right)\b|(?:^|[;{\s])(?:left|right):|text-align:(?:left|right)|-(?:top|bottom)-(?:left|right)-radius/);
  });

  it('escapes the dentist’s words and the clinic’s in the teeth section too', () => {
    const evil = '<img src=x onerror=alert(1)> & "q"';
    const html = english(content({}, [tooth({ fdi: '16', state: 'now', found: [line('k', evil)], plan: [line('k2', evil)], steps: [{ key: ROOT, text: evil, status: 'next' }], name: evil, label: evil })]));
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt; &amp; &quot;q&quot;');
  });

  it('works right to left: the Arabic copy is rtl, the map stays left to right, the words are Arabic with western digits', () => {
    const arabic = content({}, [tooth({ fdi: '16', state: 'done', name: 'الرحى الأولى — أعلى اليمين', steps: [{ key: ROOT, text: 'علاج العصب', status: 'done' }] })]);
    const page = render(content(), arabic);
    const html = copyOf(page, 'ar');
    expect(page).toContain('<div class="L L-ar" lang="ar" dir="rtl">');
    expect(html).toContain('<h2 id="ar-h-teeth" class="pad">فمك</h2>');
    expect(html).toContain('اضغط على أي سنّ ملوَّن لقراءة قصته.');
    expect(html).toContain('<label class="lb-start" for="mv-ar-start">في البداية</label><label class="lb-today" for="mv-ar-today">اليوم</label><label class="lb-plan" for="mv-ar-plan">الخطة</label>');
    expect(html).toContain('<span id="mv-ar-d" class="sr">اختر ما تعرضه الصورة</span>');
    expect(html).toContain('السن <bdi dir="ltr" translate="no">16</bdi> · الرحى الأولى — أعلى اليمين');
    expect(html).toContain('aria-label="السن 16، الرحى الأولى — أعلى اليمين: تمّ"');
    expect(html).toContain('>إغلاق</a>');
    expect(html).toContain('>يمينك</text>');
    expect(html).toContain('>يسارك</text>');
    expect(html).toContain('<p class="chipsT pad">الأسنان في علاجك</p>');
    expect(html).toContain('<h3>ما تمّ حتى الآن</h3>');
    expect(html).toContain('<dt>أسنان اكتمل علاجها</dt>');
    expect(html).toContain('<h2 id="ar-h-steps">خطوة بخطوة</h2>');
    expect(cssOf(page)).toContain('.mwrap{direction:ltr}');
    expect(page).not.toMatch(/[٠-٩]/);
    // the map is drawn for each copy in its own words, and its tooth numbers stay the dentist's western digits
    expect(copyOf(page, 'en')).toContain('>Your right</text>');
    expect(html).not.toContain('Your right');
  });
});

describe('no id is ever written twice', () => {
  it('has no duplicated id and no shared radio group anywhere in the document, with teeth, steps and pictures in both copies', () => {
    const page = render(content({ clinic: { name: 'Noor Dental', doctor: 'Dr Sara', logo: img(9) } }));
    const ids = idsOf(page);
    expect(ids.length).toBeGreaterThan(20);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
    // the ids of a copy carry its language; only the switch, the picture symbols and the switch's own words have none
    for (const lang of ['en', 'ar']) for (const id of idsOf(copyOf(page, lang as 'en' | 'ar'))) expect(id.includes(`${lang}-`), id).toBe(true);
    const groups = [...page.matchAll(/<input[^>]* name="([^"]*)"/g)].map((m) => m[1]);
    expect([...new Set(groups)].sort()).toEqual(['lg', 'mv-ar', 'mv-en']);
  });

  it('also holds for a page without teeth and a page with 32 teeth', () => {
    const none = idsOf(render(content({}, null)));
    expect(none.filter((id, i) => none.indexOf(id) !== i)).toEqual([]);
    const fdis = ['1', '2', '3', '4'].flatMap((q) => [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `${q}${n}`));
    const all = idsOf(render(content({}, fdis.map((fdi) => tooth({ fdi })))));
    expect(all.filter((id, i) => all.indexOf(id) !== i)).toEqual([]);
    expect(all.filter((id) => /^(?:en|ar)-t\d\d$/.test(id))).toHaveLength(64);
  });
});

describe('each picture is written once, wherever it is shown', () => {
  it('a picture shown under its step AND in a tooth’s sheet, in both copies, is one symbol shown through <use>', () => {
    const page = render(content());
    for (const n of [1, 2, 3]) expect(count(page, IMAGES[`a${n}` as 'a1']), `photo ${n}`).toBe(1);
    expect(count(page, '<symbol id=')).toBe(3);
    const html = copyOf(page, 'en');
    expect(count(html, '<use href="#ph1"/>')).toBe(1); // the first block
    expect(count(html, '<use href="#ph2"/>')).toBe(2); // under the step and in the sheet
    expect(count(html, '<use href="#ph3"/>')).toBe(2);
    expect(count(copyOf(page, 'ar'), '<use href="#ph2"/>')).toBe(2);
    expect(page).toContain('viewBox="0 0 4 3"');
    expect(page).toContain('aria-hidden="true"><use');
    // the pictures are inside the sheet, after the steps
    const p16 = sheetOf(html, 'en-t16');
    expect(p16.indexOf('class="pics"')).toBeGreaterThan(p16.indexOf('<h4>Still to do</h4>'));
    expect(p16).toContain('<use href="#ph2"/>');
  });

  it('a picture the page shows only once is a symbol as well, so that the second copy can show it without writing it again', () => {
    const page = render(content());
    expect(count(page, IMAGES.a1)).toBe(1);
    expect(page).not.toContain('<img');
    expect(count(page, 'data:image')).toBe(3);
  });

  it('a page without teeth still writes each picture once', () => {
    const page = render(content({}, null));
    expect(count(page, IMAGES.a2)).toBe(1);
    expect(page).toContain('svg.ph');
    expect(count(page, '<use href="#ph2"/>')).toBe(2); // the step, once per copy
  });

  it('counts a photo once for every sheet it is shown in, and still writes the bytes once', () => {
    const photos = [{ id: 'a2', role: 'before' as const }];
    const page = render(content({}, [tooth({ fdi: '16', photos }), tooth({ fdi: '26', photos }), tooth({ fdi: '36', photos })]));
    expect(count(page, IMAGES.a2)).toBe(1);
    expect(count(copyOf(page, 'en'), '<use href="#ph2"/>')).toBe(4); // step + three sheets
    expect(count(copyOf(page, 'ar'), '<use href="#ph2"/>')).toBe(4);
  });

  it('a picture that is not a data address is never used', () => {
    const html = render(content(), undefined, { ...IMAGES, a2: 'https://evil.test/x.png' });
    expect(html).not.toContain('evil.test');
  });
});

describe('the size of the page', () => {
  it('stays small with 32 listed teeth in two languages: the HTML without photos is under 110 KB, and every tooth has a map link, a chip and a sheet in each copy', () => {
    const fdis = ['1', '2', '3', '4'].flatMap((q) => [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `${q}${n}`));
    const all = fdis.map((fdi, i) => tooth({ fdi, state: (['done', 'now', 'planned'] as const)[i % 3], plan: [line(`p${fdi}`, 'A filling to close the cavity')] }));
    const html = render(content({ photos: [] }, all), undefined, {});
    expect(html.length).toBeLessThan(110_000);
    for (const lang of ['en', 'ar']) {
      for (const f of fdis) {
        expect(html, f).toContain(`<a tabindex="0" href="#${lang}-t${f}" aria-label=`);
        expect(html, f).toContain(`<a class="tchip" href="#${lang}-t${f}"`);
        expect(html, f).toContain(`<div id="${lang}-t${f}" class="tp"`);
      }
    }
  });
});
