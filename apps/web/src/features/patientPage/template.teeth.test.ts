import { describe, expect, it } from 'vitest';
import type { PageContent, PageLine, PageTooth } from './content';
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

function content(over: Partial<PageContent> = {}, teeth: PageTooth[] | null = [tooth({ fdi: '16', state: 'done', found: [line('tooth:16:f:caries', 'A cavity in the tooth')], plan: [line('tooth:16:p:rct', 'Root canal treatment to save the tooth')], steps: [{ text: 'Root canal', status: 'done' }, { text: 'Crown', status: 'now' }], photos: [{ id: 'a2', role: 'before' }, { id: 'a3', role: 'after' }] }), tooth({ fdi: '26', state: 'now' }), tooth({ fdi: '36', state: 'planned' })]): PageContent {
  return {
    v: 1,
    lang: 'en',
    clinic: { name: 'Noor Dental', doctor: 'Dr Sara', logo: null },
    firstName: null,
    photos: [{ id: 'a1', role: 'before' }],
    found: [line('f:x', 'A cavity')],
    plan: [{ key: 'pg:x', title: line('pg:x', 'Plan'), lines: [line('p:x|y', 'Crown')] }],
    ...(teeth ? { teeth: { system: 'FDI' as const, dentition: 'permanent' as const, items: teeth } } : {}),
    stages: [
      {
        id: 'p:0',
        title: line('t:p:0', 'Treatment'),
        owner: null,
        state: 'current',
        steps: [
          { ...line('s:p:0|root canal', 'Root canal'), status: 'done', photos: [{ id: 'a2', role: 'before' }, { id: 'a3', role: 'after' }] },
          { ...line('s:p:0|crown', 'Crown'), status: 'now' },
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

describe('the "Your teeth" section of the page', () => {
  it('comes after "Your plan" and before the progress, with a chart whose coloured teeth are links', () => {
    const html = render(content());
    const at = (s: string) => html.indexOf(s);
    expect(at('id="h-plan"')).toBeLessThan(at('id="h-teeth"'));
    expect(at('id="h-teeth"')).toBeLessThan(at('id="h-progress"'));
    expect([...html.matchAll(/<a href="#t(\d\d)" aria-label="([^"]*)">/g)].map((m) => [m[1], m[2]])).toEqual([
      ['16', 'Tooth 16, upper right first molar: Done'],
      ['26', 'Tooth 26, upper right first molar: In progress'],
      ['36', 'Tooth 36, upper right first molar: Planned'],
    ]);
  });

  it('has one hidden panel per listed tooth that a style rule shows when its link is tapped', () => {
    const html = render(content());
    expect(html).toMatch(/\.tp\{display:none/);
    expect(html).toContain('.tp:target{display:block}');
    expect(html).toMatch(/\.tp\{[^}]*scroll-margin-top/);
    for (const f of ['16', '26', '36']) expect(html).toContain(`<div id="t${f}" class="tp" tabindex="-1" role="region" aria-labelledby="th${f}">`);
    const p16 = html.slice(html.indexOf('id="t16"'), html.indexOf('id="t26"'));
    expect(p16).toContain('Tooth 16 · upper right first molar');
    expect(p16).toContain('What we found');
    expect(p16).toContain('A cavity in the tooth');
    expect(p16).toContain('The plan for this tooth');
    expect(p16).toContain('Steps for this tooth');
    expect(p16).toContain('<li class="step is-done">');
    expect(p16).toContain('<li class="step is-now">');
    expect(p16).toContain('<a class="back" href="#teeth">Back to the teeth</a>');
    expect(html).toContain('<section id="teeth"');
  });

  it('shows a hint until a tooth is tapped, by a style rule only, and the hint simply stays where :has is not supported', () => {
    const html = render(content());
    expect(html).toContain('<p class="thint">Tap a tooth below or on the chart to see what was done</p>');
    expect(html).toContain('.tpanels:has(.tp:target) .thint{display:none}');
    expect(html).not.toMatch(/\n\.thint\{[^}]*display:none/);
  });

  it('puts every tooth link in the srcdoc frame on its own document: the page says <base href="about:srcdoc">, and only when it has the section', () => {
    expect(render(content())).toContain('<base href="about:srcdoc">');
    const without = render(content({}, null));
    expect(without).not.toContain('<base');
    expect(without).not.toContain('id="teeth"');
    expect(without).not.toContain('.tp:target');
    expect(without).not.toContain('class="arches"');
  });

  it('is plain HTML and CSS: no script, no event handler, no javascript: link, nothing loaded from the network', () => {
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

  it('escapes the dentist’s words and the clinic’s in the teeth section too', () => {
    const evil = '<img src=x onerror=alert(1)> & "q"';
    const html = render(content({}, [tooth({ fdi: '16', state: 'now', found: [line('k', evil)], plan: [line('k2', evil)], steps: [{ text: evil, status: 'next' }], name: evil, label: evil })]));
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt; &amp; &quot;q&quot;');
  });

  it('works right to left: the page is rtl, the chart stays left to right, the words are Arabic with western digits', () => {
    const html = render(content({ lang: 'ar' }, [tooth({ fdi: '16', state: 'done', name: 'الرحى الأولى — أعلى اليمين', steps: [{ text: 'علاج العصب', status: 'done' }] })]));
    expect(html).toContain('dir="rtl"');
    expect(html).toContain('<h2 id="h-teeth">أسنانك</h2>');
    expect(html).toContain('السن 16 · الرحى الأولى — أعلى اليمين');
    expect(html).toContain('aria-label="السن 16، الرحى الأولى — أعلى اليمين: تمّ"');
    expect(html).toContain('العودة إلى الأسنان');
    expect(html).toMatch(/\.tchart\{[^}]*direction:ltr/);
    expect(html).not.toMatch(/[٠-٩]/);
    expect(html).toContain('>R</text>');
  });

  it('uses the page’s own variables, light and dark, and logical properties only', () => {
    const html = render(content());
    expect(html).toContain('@media (prefers-color-scheme:dark)');
    expect(html).toContain('fill:var(--ok)');
    expect(html).toContain('fill:var(--accent-fill)');
    expect(html).toContain('stroke:var(--accent)');
    const css = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
    expect(css).not.toMatch(/(?:margin|padding|border)-(?:left|right)\b|(?:^|[;{\s])(?:left|right):|text-align:(?:left|right)/);
    expect(css).toMatch(/:focus-visible/);
  });

  it('keeps a tooth that was listed without steps or photos working (a plan item only)', () => {
    const html = render(content({}, [tooth({ fdi: '47', state: 'planned', plan: [line('k', 'Removing the tooth')] })]));
    const p = html.slice(html.indexOf('id="t47"'));
    expect(p).toContain('Removing the tooth');
    expect(p.slice(0, p.indexOf('class="back"'))).not.toContain('Steps for this tooth');
  });
});

describe('each picture is written once, wherever it is shown', () => {
  it('a picture shown under its step AND in a tooth’s panel is one symbol shown through <use>', () => {
    const html = render(content());
    for (const n of [2, 3]) expect(count(html, IMAGES[`a${n}` as 'a2']), `photo ${n}`).toBe(1);
    expect(count(html, '<symbol id=')).toBe(2);
    expect(count(html, '<use href="#ph1"/>')).toBe(2); // under the step and in the panel
    expect(count(html, '<use href="#ph2"/>')).toBe(2);
    expect(html).toContain('viewBox="0 0 4 3"');
    expect(html).toContain('aria-hidden="true"><use');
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

  it('counts a photo once for every tooth panel it is shown in, and still writes the bytes once', () => {
    const photos = [{ id: 'a2', role: 'before' as const }];
    const html = render(content({}, [tooth({ fdi: '16', photos }), tooth({ fdi: '26', photos }), tooth({ fdi: '36', photos })]));
    expect(count(html, IMAGES.a2)).toBe(1);
    expect(count(html, '<use href="#ph1"/>')).toBe(4); // step + three panels
  });

  it('a picture that is not a data address is never used', () => {
    const html = renderPatientPage(content(), { ...IMAGES, a2: 'https://evil.test/x.png' });
    expect(html).not.toContain('evil.test');
  });
});

describe('the row of tooth chips under the chart', () => {
  const chips = (html: string) => [...html.matchAll(/<a class="tchip st-(\w+)" href="#t(\d\d)" aria-label="([^"]*)"><span class="lgm (\w+)" aria-hidden="true"><\/span><bdi dir="ltr">([^<]*)<\/bdi><\/a>/g)].map((m) => ({ state: m[1], fdi: m[2], aria: m[3], cue: m[4], label: m[5] }));

  it('has one linked, labelled chip per listed tooth, in chart order, between the chart and the legend', () => {
    const html = render(content({}, [tooth({ fdi: '36', state: 'planned' }), tooth({ fdi: '16', state: 'done' }), tooth({ fdi: '26', state: 'now' })]));
    expect(chips(html).map((c) => c.fdi)).toEqual(['36', '16', '26']); // the order the content gives (chart order is the content's job)
    const sorted = render(content({}, [tooth({ fdi: '16', state: 'done' }), tooth({ fdi: '26', state: 'now' }), tooth({ fdi: '36', state: 'planned' })]));
    expect(chips(sorted)).toEqual([
      { state: 'done', fdi: '16', aria: 'Tooth 16, upper right first molar: Done', cue: 'done', label: '16' },
      { state: 'now', fdi: '26', aria: 'Tooth 26, upper right first molar: In progress', cue: 'now', label: '26' },
      { state: 'planned', fdi: '36', aria: 'Tooth 36, upper right first molar: Planned', cue: 'plan', label: '36' },
    ]);
    const at = (s: string) => sorted.indexOf(s);
    expect(at('</svg></div>')).toBeLessThan(at('class="chipsT"'));
    expect(at('class="tchips"')).toBeLessThan(at('class="legend"'));
    expect(sorted).toContain('<p class="chipsT">Teeth in your treatment</p>');
    // every chip points at a panel that exists
    for (const c of chips(sorted)) expect(sorted).toContain(`<div id="t${c.fdi}" class="tp"`);
  });

  it('says the state without colour (tick, dot, dashed ring) and is at least 44 px tall', () => {
    const html = render(content());
    expect(html).toMatch(/\.tchip\{[^}]*min-height:44px/);
    expect(html).toContain('.lgm.done::after');
    expect(html).toContain('.lgm.now::after');
    expect(html).toContain('.lgm.plan{border-style:dashed}');
  });

  it('writes the number in the dentist’s numbering, left to right, and is plain HTML and CSS', () => {
    const html = render(content({}, [tooth({ fdi: '16', label: 'UR6', state: 'done' })]));
    expect(chips(html)[0]).toMatchObject({ fdi: '16', label: 'UR6' });
    expect(html).not.toMatch(/<script|\son[a-z]+\s*=|javascript:/i);
    expect(html).not.toMatch(/\.tchip\{[^}]*(?:margin|padding|border)-(?:left|right)/);
  });

  it('reads right to left in Arabic: the row follows the page, the words are Arabic, the numbers stay left to right', () => {
    const html = render(content({ lang: 'ar' }, [tooth({ fdi: '16', state: 'done', name: 'الرحى الأولى — أعلى اليمين' })]));
    expect(html).toContain('<p class="chipsT">الأسنان في علاجك</p>');
    expect(chips(html)[0]).toMatchObject({ aria: 'السن 16، الرحى الأولى — أعلى اليمين: تمّ', label: '16' });
    expect(html).toContain('dir="rtl"');
    expect(html).toContain('اضغط على سنٍّ أدناه أو على المخطط لترى ما تم عمله');
    expect(html.slice(html.indexOf('class="tchips"'), html.indexOf('class="legend"'))).not.toMatch(/[٠-٩]/);
  });

  it('is shown at every width, and a page without teeth has none of it', () => {
    expect(render(content())).not.toMatch(/@media[^{]*\{\.tchips/);
    const without = render(content({}, null));
    expect(without).not.toContain('tchip');
    expect(without).not.toContain('chipsT');
  });
});
