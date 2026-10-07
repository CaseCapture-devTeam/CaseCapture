import { describe, expect, it } from 'vitest';
import type { PageContent, PageLine, PageStage, PageTooth } from './content';
import { renderPatientPage } from './template';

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
const render = (c: PageContent) => renderPatientPage(c, IMAGES, { origin: 'https://app.test' });
const cssOf = (html: string) => html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
const sheetOf = (html: string, fdi: string) => {
  const from = html.indexOf(`<div id="t${fdi}" class="tp"`);
  const next = html.indexOf('<div id="t', from + 5);
  return html.slice(from, next < 0 ? html.indexOf('</section>', from) : next);
};
const stage = (id: string, title: string, state: PageStage['state'], steps: string[]): PageStage => ({
  id,
  title: line(`t:${id}`, title),
  owner: null,
  state,
  steps: steps.map((t) => ({ ...line(`s:${id}|${t}`, t), status: state === 'done' ? ('done' as const) : ('next' as const) })),
});

describe('the page, in order', () => {
  it('with teeth: progress card, your mouth, situation, found, step by step, next visit, question, private, made with', () => {
    const html = render(content({ nextVisit: 'Tuesday 14 October 2026' }));
    const order = ['id="h-progress"', 'id="h-teeth"', 'id="h-situation"', 'id="h-found"', 'id="h-steps"', 'id="h-visit"', 'I have a question', 'This page is private', 'Made with CaseCapture'];
    const at = order.map((s) => html.indexOf(s));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((x, y) => x - y)).toEqual(at);
    expect(html).toContain('<h2 id="h-teeth" class="pad">Your mouth</h2>');
    expect(html).toContain('<h2 id="h-steps">Step by step</h2>');
  });

  it('without teeth: progress card, situation, found, step by step; no map, no radios, no sheets, no <base>', () => {
    const html = render(content({}, null));
    const at = ['id="h-progress"', 'id="h-situation"', 'id="h-found"', 'id="h-steps"'].map((s) => html.indexOf(s));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((x, y) => x - y)).toEqual(at);
    for (const gone of ['id="teeth"', 'name="mv"', 'class="mouth"', 'class="tp"', 'class="tb"', 'tchip', '<base', '.tp:target', '#mv-start', 'html:has(']) expect(html, gone).not.toContain(gone);
  });
});

describe('the mouth map and its three views', () => {
  it('draws every listed tooth as a link to its sheet, with the name, the number and the state in words', () => {
    const html = render(content());
    expect([...html.matchAll(/<a href="#t(\d\d)" aria-label="([^"]*)">/g)].map((m) => [m[1], m[2]])).toEqual([
      ['16', 'Tooth 16, upper right first molar: Done'],
      ['26', 'Tooth 26, upper right first molar: In progress'],
      ['36', 'Tooth 36, upper right first molar: Still to do'],
    ]);
    expect(html).toContain('<svg class="mouth"');
    expect(html).toContain('>Your right</text>');
    expect(html).toContain('>Your left</text>');
  });

  it('has exactly three radio buttons with matching labels, Today checked, hidden by a clip and never by display:none, and no form', () => {
    const html = render(content());
    expect(count(html, 'name="mv"')).toBe(3);
    const radios = [...html.matchAll(/<input class="sr mv" type="radio" name="mv" id="mv-(\w+)" autocomplete="off" aria-describedby="mv-d"( checked)?>/g)];
    expect(radios.map((m) => [m[1], !!m[2]])).toEqual([['start', false], ['today', true], ['plan', false]]);
    for (const v of ['start', 'today', 'plan']) expect(html).toMatch(new RegExp(`<label for="mv-${v}">[^<]+</label>`));
    expect(html).toContain('<label for="mv-start">At the start</label><label for="mv-today">Today</label><label for="mv-plan">The plan</label>');
    expect(html).toContain('<span id="mv-d" class="sr">Choose what the picture shows</span>');
    expect(html).not.toMatch(/<form/i);
    expect(cssOf(html)).toMatch(/\.sr\{position:absolute;width:1px;height:1px;[^}]*clip:rect\(0,0,0,0\)/);
    expect(cssOf(html)).not.toMatch(/\.(?:mv|sr)[^{]*\{[^}]*display:none/);
    // the radios come before the map, the tabs and the captions: the views are switched by sibling rules
    const at = (s: string) => html.indexOf(s);
    expect(at('id="mv-plan"')).toBeLessThan(at('class="mtabs'));
    expect(at('class="mtabs')).toBeLessThan(at('class="mwrap"'));
    expect(at('class="mwrap"')).toBeLessThan(at('class="mcap'));
  });

  it('switches the views by sibling rules only; today is what shows when nothing is chosen; the only :has( is the scroll lock', () => {
    const css = cssOf(render(content()));
    expect(css).toContain('#mv-start:checked~.mwrap .mouth');
    expect(css).toContain('#mv-plan:checked~.mwrap .mouth');
    expect(css).toContain('.mcap,.mleg{display:none}');
    for (const v of ['start', 'today', 'plan']) {
      expect(css).toContain(`#mv-${v}:checked~p.v-${v}`);
      expect(css).toContain(`#mv-${v}:checked~ul.v-${v}`);
    }
    expect(css.match(/:has\(/g)).toHaveLength(1);
    expect(css).toContain('html:has(.tp:target){overflow:hidden}');
    const html = render(content());
    expect(count(html, 'class="mcap pad v-')).toBe(3);
    expect(count(html, 'class="mleg pad v-')).toBe(3);
    expect(html).toContain('This is where each tooth stands today.');
    expect(html).toContain('These are the teeth your treatment is about.');
    expect(html).toContain('This is the picture when every step is done.');
    expect(html).toContain('Part of your treatment');
    expect(html).toContain('Treatment finished');
  });

  it('makes the selected tab a raised, bordered, bold pill and rings the focused one; tabs, chips, badges, Close and stage summaries are 44 px tall', () => {
    const css = cssOf(render(content()));
    expect(css).toContain('#mv-today:checked~.mtabs [for=mv-today]');
    expect(css).toMatch(/\[for=mv-plan\]\{[^}]*border-color:var\(--accent\)[^}]*font-weight:700[^}]*box-shadow/);
    expect(css).toMatch(/#mv-today:focus-visible~\.mtabs \[for=mv-today\][^{]*\{outline:3px solid var\(--accent\)/);
    expect(css).toMatch(/\.mtabs label\{[^}]*min-height:44px/);
    // badges, chips, Close and the "12 teeth" button share one rule
    expect(css).toMatch(/\.tb,\.tchip,\.close,\.tmore>summary\{[^}]*min-width:44px;min-height:44px/);
    expect(css).toMatch(/\.stage>details>summary\{[^}]*min-height:44px/);
  });

  it('gives the map the width of a phone: 6 px of side padding on the section on small screens, a 420 px map, nothing wider than the screen', () => {
    const css = cssOf(render(content()));
    expect(css).toMatch(/@media \(max-width:640px\)\{#teeth\{padding-inline:6px\}#teeth \.pad\{margin-inline:12px\}\}/);
    expect(css).toContain('.mwrap{max-width:420px;margin-inline:auto}');
    expect(css).toMatch(/\.mouth\{[^}]*width:100%;height:auto;max-width:420px/);
    expect(css).toContain('.mwrap{direction:ltr}');
  });

  it('shows a hint, by a plain paragraph, that never goes away by a style rule', () => {
    const html = render(content());
    expect(html).toContain('<p class="thint pad">Tap a coloured tooth to read its story.</p>');
    expect(cssOf(html)).not.toMatch(/\.thint[^{]*\{[^}]*display:none/);
  });

  it('puts every tooth link in the srcdoc frame on its own document: <base href="about:srcdoc">, and only with the section', () => {
    expect(render(content())).toContain('<base href="about:srcdoc">');
    expect(render(content({}, null))).not.toContain('<base');
  });
});

describe('the chips, the counts and the next step', () => {
  const chips = (html: string) => [...html.matchAll(/<a class="tchip" href="#t(\d\d)" aria-label="([^"]*)"><span class="lgm (\w+)"><\/span><bdi dir="ltr">([^<]*)<\/bdi><\/a>/g)].map((m) => ({ fdi: m[1], aria: m[2], cue: m[3], label: m[4] }));

  it('has one linked, labelled chip per listed tooth, the state also as a mark, and each points at a sheet that exists', () => {
    const html = render(content());
    expect(chips(html)).toEqual([
      { fdi: '16', aria: 'Tooth 16, upper right first molar: Done', cue: 'done', label: '16' },
      { fdi: '26', aria: 'Tooth 26, upper right first molar: In progress', cue: 'now', label: '26' },
      { fdi: '36', aria: 'Tooth 36, upper right first molar: Still to do', cue: 'plan', label: '36' },
    ]);
    expect(html).toContain('<p class="chipsT pad">Teeth in your treatment</p>');
    for (const c of chips(html)) expect(html).toContain(`<div id="t${c.fdi}" class="tp"`);
    expect(cssOf(html)).toContain('.lgm.plan{border-style:dashed}');
  });

  it('writes the number in the dentist’s numbering, left to right', () => {
    const html = render(content({}, [tooth({ fdi: '16', label: 'UR6', state: 'done' })]));
    expect(chips(html)[0]).toMatchObject({ fdi: '16', label: 'UR6' });
    expect(html).toContain('aria-label="Tooth UR6, upper right first molar: Done"');
  });

  it('says what is done so far and what is still to do, one encouraging line, and the next step with its teeth', () => {
    const html = render(content());
    expect(html).toContain('<h3>Done so far</h3><dl><div class="srow"><dt>Teeth finished</dt><dd>1</dd></div><div class="srow"><dt>Steps done</dt><dd>1</dd></div></dl>');
    expect(html).toContain('<h3>Still to do</h3><dl><div class="srow"><dt>Teeth still to treat</dt><dd>2</dd></div><div class="srow"><dt>Steps left</dt><dd>1</dd></div></dl>');
    expect(html).toContain('<p class="cheer pad">Each visit you keep brings the end closer.</p>');
    const next = html.slice(html.indexOf('class="nextb pad"'), html.indexOf('<div id="t16"'));
    expect(next).toContain('<p class="nextl">Next: Crown</p>');
    expect(next).toMatch(/href="#t16"[^>]*>.*href="#t26"/);
    expect(next).not.toContain('href="#t36"');
  });

  it('has one line for every milestone, in both languages, and none without a milestone', () => {
    const lines = { ready: 'Your first visit starts it all.', started: 'Each visit you keep brings the end closer.', half: 'Each visit you keep brings the end closer.', almost: 'Only a little is left. Please keep your next visits.', complete: 'Nothing is left to do. Regular check-ups help you look after your teeth.' } as const;
    for (const [m, text] of Object.entries(lines)) expect(render(content({ milestone: m as keyof typeof lines }))).toContain(`<p class="cheer pad">${text}</p>`);
    expect(render(content({ milestone: 'complete', lang: 'ar' }))).toContain('<p class="cheer pad">لم يبقَ شيء. الفحوص الدورية تساعدك على العناية بأسنانك.</p>');
    expect(render(content({ milestone: null }))).not.toContain('class="cheer');
  });

  it('has no "Next:" line when no step is happening now', () => {
    const c = content();
    c.stages[0]!.steps[1]!.status = 'next';
    expect(render(c)).not.toContain('class="nextb');
  });
});

describe('a tooth’s sheet', () => {
  it('is a dialog with a dimmed backdrop link and a sticky header with Close, hidden until its link is the target', () => {
    const html = render(content());
    for (const f of ['16', '26', '36']) {
      expect(html).toContain(`<div id="t${f}" class="tp" role="dialog" aria-labelledby="th${f}" tabindex="-1"><a class="scrim" href="#close" tabindex="-1" aria-hidden="true"></a><div class="sheet"><div class="shead"><h3 id="th${f}">`);
      expect(html).toContain('<a class="close" href="#close">Close</a>');
    }
    const css = cssOf(html);
    expect(css).toContain('.tp{display:none;position:fixed;inset:0;z-index:20;flex-direction:column;justify-content:flex-end}');
    expect(css).toContain('.tp:target{display:flex}');
    expect(css).toMatch(/\.sheet\{position:relative;max-height:86%;overflow-y:auto;overscroll-behavior:contain/);
    expect(css).toMatch(/\.shead\{position:sticky;inset-block-start:0/);
    expect(css).toContain('@media (min-width:700px){.tp{justify-content:center;align-items:center}.sheet{width:min(520px,calc(100% - 32px))');
    expect(html).not.toContain('aria-modal');
    expect(html).toContain('<h3 id="th16"><bdi>Tooth 16 · upper right first molar</bdi></h3>');
  });

  it('closes by links to #close, and nothing on the page has that id (an unmatched fragment scrolls nowhere)', () => {
    const html = render(content());
    expect(html).not.toMatch(/id="close"/);
    expect(html).not.toMatch(/name="close"/);
    expect(count(html, 'href="#close"')).toBe(6);
  });

  it('answers every link to a tooth with a sheet', () => {
    const html = render(content());
    const ids = new Set([...html.matchAll(/ id="([^"]*)"/g)].map((m) => m[1]));
    const links = [...html.matchAll(/ href="#([^"]*)"/g)].map((m) => m[1]!).filter((id) => id !== 'close');
    expect(links.length).toBeGreaterThan(9);
    for (const id of links) expect(ids.has(id), id).toBe(true);
  });

  it('is a div inside the section, after the chips, and none of the page’s boxes can trap a fixed element', () => {
    const html = render(content());
    expect(html.indexOf('<ul class="tchips')).toBeLessThan(html.indexOf('<div id="t16"'));
    expect(html.indexOf('<div id="t36"')).toBeLessThan(html.indexOf('</section>', html.indexOf('<div id="t36"')));
    expect(html).not.toMatch(/<section id="t\d\d"/);
    // no rule of an ancestor of a sheet (html, body, main, section, the map) says transform, filter, contain or will-change
    const rules = [...cssOf(html).matchAll(/(?:^|\})\s*([^{}@]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1]!.trim(), body: m[2]! }));
    for (const r of rules) {
      if (!/^(?:html|body|\.page|section|#teeth|\.mm)(?:[ ,:.].*)?$/.test(r.sel) || /^(?:section|#teeth|\.mm)\s*[.>]/.test(r.sel)) continue;
      if (/::?(?:before|after)/.test(r.sel)) continue;
      expect(r.body, r.sel).not.toMatch(/(?:^|;)\s*(?:transform|filter|contain|will-change|perspective|backdrop-filter)\s*:/);
    }
  });

  it('tells the story in order: found, the plan for this tooth, done so far, still to do (with the current step flagged), photos', () => {
    const p16 = sheetOf(render(content()), '16');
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
    const html = render(content());
    const p36 = sheetOf(html, '36');
    for (const h of ['What we found', 'The plan for this tooth', 'Done so far', 'Still to do']) expect(p36, h).not.toContain(`<h4>${h}</h4>`);
    expect(p36).toContain('<span class="tag st-planned">Still to do</span>');
    const p26 = sheetOf(html, '26');
    expect(p26).not.toContain('<h4>Done so far</h4>');
    expect(p26).toContain('<h4>Still to do</h4>');
    const only = sheetOf(render(content({}, [tooth({ fdi: '47', state: 'planned', plan: [line('k', 'Removing the tooth')] })])), '47');
    expect(only).toContain('Removing the tooth');
    expect(only).not.toContain('<h4>Still to do</h4>');
  });
});

describe('the timeline', () => {
  const stagesOf = (html: string) => [...html.matchAll(/<li class="stage is-(\w+)"><span class="mark" aria-hidden="true"><\/span><details( open)?><summary>/g)].map((m) => [m[1], !!m[2]]);

  it('closes the finished stages and opens the current and the future ones', () => {
    const c = content({}, null);
    c.stages = [stage('p:0', 'Check-up', 'done', ['a']), stage('p:1', 'Fillings', 'current', ['b', 'c']), stage('p:2', 'Crowns', 'todo', ['d'])];
    const html = render(c);
    expect(stagesOf(html)).toEqual([['done', false], ['current', true], ['todo', true]]);
    expect(html).toContain('<summary><h3>Check-up</h3><span class="tag">Done</span><span class="cnt">1 step</span></summary>');
    expect(html).toContain('<span class="cnt">2 steps</span>');
  });

  it('opens the last stage when every stage is finished', () => {
    const c = content({}, null);
    c.stages = [stage('p:0', 'Check-up', 'done', ['a']), stage('p:1', 'Fillings', 'done', ['b'])];
    c.progress = { done: 2, total: 2, percent: 100 };
    expect(stagesOf(render(c))).toEqual([['done', false], ['done', true]]);
  });

  it('has a chevron that turns when the stage opens, by a style rule only, and a fade of 0.15 s', () => {
    const css = cssOf(render(content({}, null)));
    expect(css).toContain('details[open]>summary::after{transform:rotate(180deg)}');
    expect(css).toContain('details[open]>:not(summary){animation:fadein .15s ease-out}');
    expect(css).toMatch(/summary:focus-visible\{outline:3px solid/);
  });

  it('puts a badge under each step that some tooth lists, linked to that tooth, and none under the others', () => {
    const html = render(content());
    const timeline = html.slice(html.indexOf('id="h-steps"'));
    const step = (text: string) => timeline.slice(timeline.indexOf(`<span class="txt">${text}`), timeline.indexOf('</li>', timeline.indexOf(`<span class="txt">${text}`)));
    expect(step('Root canal')).toContain('<div class="tbw"><div class="tbs"><a class="tb" href="#t16" aria-label="Tooth 16"><bdi dir="ltr">16</bdi></a></div></div>');
    const crown = step('Crown');
    expect([...crown.matchAll(/<a class="tb" href="#t(\d\d)" aria-label="([^"]*)">/g)].map((m) => [m[1], m[2]])).toEqual([['16', 'Tooth 16'], ['26', 'Tooth 26']]);
    // a step no tooth lists has no badge; a tooth with no step is on no badge
    const c = content();
    c.stages[0]!.steps.push({ ...line('s:p:0|polish', 'Polish'), status: 'next' });
    const html2 = render(c);
    const polish = html2.slice(html2.indexOf('<span class="txt">Polish'), html2.indexOf('</li>', html2.indexOf('<span class="txt">Polish')));
    expect(polish).not.toContain('class="tb"');
    expect(count(html2, 'href="#t36"')).toBe(2); // the map and the chip, no badge
  });

  it('gives a badge the number of the dentist’s system and a name that says "Tooth", in Arabic too', () => {
    const c = content({}, [tooth({ fdi: '16', label: 'UR6', steps: [{ key: ROOT, text: 'Root canal', status: 'done' }] })]);
    expect(render(c)).toContain('<a class="tb" href="#t16" aria-label="Tooth UR6"><bdi dir="ltr">UR6</bdi></a>');
    expect(render({ ...c, lang: 'ar' })).toContain('aria-label="السن UR6"');
  });

  it('holds more than six badges in a small nested details, six or fewer in the open', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => tooth({ fdi: String(11 + i), steps: [{ key: ROOT, text: 'Root canal', status: 'done' }] }));
    const six = render(content({}, many(6)));
    expect(six).not.toContain('class="tmore"');
    expect(count(six, 'class="tb"')).toBe(6);
    const twelve = render(content({}, many(8).concat(many(12).slice(8).map((t, i) => ({ ...t, fdi: String(21 + i) })))));
    expect(twelve).toContain('<details class="tmore"><summary>12 teeth</summary><div class="tbs">');
    expect(count(twelve, 'class="tb"')).toBe(12);
    expect(render(content({ lang: 'ar' }, many(7)))).toContain('<summary>الأسنان: 7</summary>');
  });

  it('has no badges when the dentist switched the teeth off', () => {
    const html = render(content({}, null));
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

  it('switches every animation off for people who asked for less motion, and animates only transform and opacity (plus the ring’s own dash)', () => {
    const css = cssOf(render(content()));
    expect(css).toContain('@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}');
    expect(css).toContain('.tp:target .sheet{animation:sheetin .22s ease-out}');
    expect(css).toContain('@keyframes sheetin{from{opacity:0;transform:translateY(28px)}}');
    expect(css).toContain('@keyframes fadein{from{opacity:0}}');
    // the ring starts from empty and its base state is the final value
    expect(css).toContain('@keyframes ringfill{from{stroke-dasharray:0 327}}');
    expect(css).not.toMatch(/transition:(?!none)/);
  });
});

describe('the page is plain HTML and CSS', () => {
  it('has no script, no event handler, no javascript: link, nothing loaded from the network, no form, in both languages', () => {
    for (const lang of ['en', 'ar'] as const) {
      const html = render(content({ lang }));
      expect(html).not.toMatch(/<script/i);
      expect(html).not.toMatch(/\son[a-z]+\s*=/i);
      expect(html).not.toMatch(/javascript:/i);
      expect(html).not.toMatch(/<(iframe|object|embed|link|form)\b/i);
      expect(html).not.toMatch(/(?:src|srcset|poster)="(?!data:image)/i);
      expect(html).not.toMatch(/url\((?!["']?data:)/i);
      expect(html).not.toMatch(/@import/i);
      // every link is the patient's own fragment, the WhatsApp line or the "Made with" link
      for (const h of html.matchAll(/ href="([^"]*)"/g)) expect(h[1], h[1]).toMatch(/^(#|about:srcdoc$|data:image\/|https:\/\/wa\.me\/|https:\/\/app\.test\/)/);
    }
  });

  it('uses logical properties only, in both languages', () => {
    for (const lang of ['en', 'ar'] as const) {
      const css = cssOf(render(content({ lang })));
      expect(css).not.toMatch(/(?:margin|padding|border)-(?:left|right)\b|(?:^|[;{\s])(?:left|right):|text-align:(?:left|right)|-(?:top|bottom)-(?:left|right)-radius/);
    }
  });

  it('escapes the dentist’s words and the clinic’s in the teeth section too', () => {
    const evil = '<img src=x onerror=alert(1)> & "q"';
    const html = render(content({}, [tooth({ fdi: '16', state: 'now', found: [line('k', evil)], plan: [line('k2', evil)], steps: [{ key: ROOT, text: evil, status: 'next' }], name: evil, label: evil })]));
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt; &amp; &quot;q&quot;');
  });

  it('works right to left: the page is rtl, the map stays left to right, the words are Arabic with western digits', () => {
    const html = render(content({ lang: 'ar' }, [tooth({ fdi: '16', state: 'done', name: 'الرحى الأولى — أعلى اليمين', steps: [{ key: ROOT, text: 'علاج العصب', status: 'done' }] })]));
    expect(html).toContain('dir="rtl"');
    expect(html).toContain('<h2 id="h-teeth" class="pad">فمك</h2>');
    expect(html).toContain('اضغط على أي سنّ ملوَّن لقراءة قصته.');
    expect(html).toContain('<label for="mv-start">في البداية</label><label for="mv-today">اليوم</label><label for="mv-plan">الخطة</label>');
    expect(html).toContain('<span id="mv-d" class="sr">اختر ما تعرضه الصورة</span>');
    expect(html).toContain('السن 16 · الرحى الأولى — أعلى اليمين');
    expect(html).toContain('aria-label="السن 16، الرحى الأولى — أعلى اليمين: تمّ"');
    expect(html).toContain('>إغلاق</a>');
    expect(html).toContain('>يمينك</text>');
    expect(html).toContain('>يسارك</text>');
    expect(html).toContain('<p class="chipsT pad">الأسنان في علاجك</p>');
    expect(html).toContain('<h3>ما تمّ حتى الآن</h3>');
    expect(html).toContain('<dt>أسنان اكتمل علاجها</dt>');
    expect(html).toContain('<h2 id="h-steps">خطوة بخطوة</h2>');
    expect(html).toContain('.mwrap{direction:ltr}');
    expect(html).not.toMatch(/[٠-٩]/);
  });
});

describe('each picture is written once, wherever it is shown', () => {
  it('a picture shown under its step AND in a tooth’s sheet is one symbol shown through <use>', () => {
    const html = render(content());
    for (const n of [2, 3]) expect(count(html, IMAGES[`a${n}` as 'a2']), `photo ${n}`).toBe(1);
    expect(count(html, '<symbol id=')).toBe(2);
    expect(count(html, '<use href="#ph1"/>')).toBe(2); // under the step and in the sheet
    expect(count(html, '<use href="#ph2"/>')).toBe(2);
    expect(html).toContain('viewBox="0 0 4 3"');
    expect(html).toContain('aria-hidden="true"><use');
    // the pictures are inside the sheet, after the steps
    const p16 = sheetOf(html, '16');
    expect(p16.indexOf('class="pics"')).toBeGreaterThan(p16.indexOf('<h4>Still to do</h4>'));
    expect(p16).toContain('<use href="#ph1"/>');
  });

  it('a picture shown once stays a plain <img>, exactly as before', () => {
    const html = render(content());
    expect(count(html, IMAGES.a1)).toBe(1);
    expect(html).toContain(`<img src="${IMAGES.a1}" alt="" loading="lazy">`);
  });

  it('a page without teeth has no symbols and no picture rules', () => {
    const html = render(content({}, null));
    expect(html).not.toContain('<symbol');
    expect(html).not.toContain('svg.ph');
    expect(count(html, IMAGES.a2)).toBe(1);
  });

  it('counts a photo once for every sheet it is shown in, and still writes the bytes once', () => {
    const photos = [{ id: 'a2', role: 'before' as const }];
    const html = render(content({}, [tooth({ fdi: '16', photos }), tooth({ fdi: '26', photos }), tooth({ fdi: '36', photos })]));
    expect(count(html, IMAGES.a2)).toBe(1);
    expect(count(html, '<use href="#ph1"/>')).toBe(4); // step + three sheets
  });

  it('a picture that is not a data address is never used', () => {
    const html = renderPatientPage(content(), { ...IMAGES, a2: 'https://evil.test/x.png' });
    expect(html).not.toContain('evil.test');
  });
});

describe('the size of the page', () => {
  it('stays small with 32 listed teeth: the HTML without photos is under 60 KB, and every tooth has a map link, a chip and a sheet', () => {
    const fdis = ['1', '2', '3', '4'].flatMap((q) => [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `${q}${n}`));
    const all = fdis.map((fdi, i) => tooth({ fdi, state: (['done', 'now', 'planned'] as const)[i % 3], plan: [line(`p${fdi}`, 'A filling to close the cavity')] }));
    const html = renderPatientPage(content({ photos: [] }, all), {}, { origin: 'https://app.test' });
    expect(html.length).toBeLessThan(60_000);
    for (const f of fdis) {
      expect(html, f).toContain(`<a href="#t${f}" aria-label=`);
      expect(html, f).toContain(`<a class="tchip" href="#t${f}"`);
      expect(html, f).toContain(`<div id="t${f}" class="tp"`);
    }
    
  });
});
