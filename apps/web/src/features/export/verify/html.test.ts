import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildInteractiveHtml } from '../html';
import { deckLabels } from '../labels';
import { deckFixture, type FixtureOptions } from './fixtures';

vi.setConfig({ testTimeout: 60000 });

async function page(o: FixtureOptions & { style?: string; motion?: string; arrange?: string }) {
  const f = deckFixture(o);
  if (o.style) f.c.output = { ...f.c.output, style: o.style } as typeof f.c.output;
  if (o.motion) f.c.output.motion = o.motion;
  if (o.arrange) f.c.output.arrange = o.arrange;
  // the style/motion options are read when the context is built, so build it from the changed case
  const { buildPreviewContext } = await import('../context');
  const ctx = buildPreviewContext(f.c, f.sp, f.photos);
  ctx.photos = f.ctx.photos;
  ctx.brand = f.ctx.brand;
  ctx.assets = f.ctx.assets;
  ctx.watermark = f.ctx.watermark;
  return { f, ctx, html: await buildInteractiveHtml(ctx) };
}

const styleBlock = (html: string) => (/<style>([\s\S]*?)<\/style>/.exec(html) ?? [])[1] ?? '';
const scripts = (html: string) => [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
/** Every piece of CSS in the page: the style sheet and the style="" attributes. */
const allCss = (html: string) => styleBlock(html) + '\n' + [...html.matchAll(/ style="([^"]*)"/g)].map((m) => m[1]).join(';\n');
const count = (hay: string, needle: string) => hay.split(needle).length - 1;
/** `expect(page).toContain(...)` would print the whole page on a failure: say what was looked for instead. */
const has = (hay: string, what: RegExp | string, label = String(what)) => expect(typeof what === 'string' ? hay.includes(what) : what.test(hay), `the page has ${label}`).toBe(true);

describe.each(['en', 'ar'] as const)('web page (%s)', (lang) => {
  it('is readable without JavaScript: html starts as no-js, and the first script is what switches it', async () => {
    const { html } = await page({ lang });
    has(html, /<html [^>]*class="no-js"/);
    const first = html.indexOf('<script>');
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(html.indexOf('<style>'));
    expect(scripts(html)[0]).toBe("document.documentElement.className='js';");
    has(html, '.no-js .nav');
    has(html, '.no-js .lb');
  });

  it('hides nothing until revealed except under .js', async () => {
    for (const motion of ['flow', 'slides', 'cinematic', 'kinetic', 'parallax', 'reveal', 'rise', 'tilt']) {
      const { html } = await page({ lang, motion });
      const css = styleBlock(html)
        .replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '') // keyframes may start at opacity 0
        .replace(/@media print\{[\s\S]*$/, ''); // print shows everything anyway
      const rules = [...css.matchAll(/(^|\})\s*([^{}@]+)\{([^{}]*)\}/g)];
      const hiding = rules.filter(([, , , body]) => /opacity:0(?![.\d])|clip-path:inset\(0 100%|clip-path:inset\(0 0 0 100%|filter:blur\(16px\)|visibility:hidden/.test(body));
      expect(hiding.length).toBeGreaterThan(3);
      for (const [, , sel, body] of hiding) {
        // img[data-ref]:not([src]) is a picture that has not received its data yet: not content
        if (/^\s*img\[data-ref\]/.test(sel) || /@media/.test(sel)) continue;
        if (/\.glow|\.lb\b|\.sec::|\.m-cinematic \.sec\b/.test(sel) && !/\.reveal|\.card/.test(sel) && !/opacity:0(?![.\d])/.test(body)) continue;
        expect(sel, `"${sel}{${body}}" hides content without .js`).toMatch(/\.js\b/);
      }
    }
  });

  it('writes each photo exactly once', async () => {
    const { html, ctx } = await page({ lang });
    const urls = ctx.photos.map((p) => p.dataUrl);
    expect(new Set(urls).size).toBe(urls.length);
    let shown = 0;
    for (const u of urls) {
      const n = count(html, u);
      expect(n, 'a photo is in the page more than once').toBeLessThanOrEqual(1);
      shown += n;
    }
    expect(shown).toBeGreaterThan(2);
    // the pictures with no data of their own refer to one that has it
    has(html, 'data-ref="');
    for (const m of html.matchAll(/data-ref="(\d+)"/g)) expect(html, `owner of picture ${m[1]}`).toContain(`data-own="${m[1]}"`);
  });

  it('uses logical CSS only: nothing is positioned, aligned or spaced to a physical side', async () => {
    for (const arrange of ['cards', 'editorial', 'panel', 'minimal', 'compact', 'spotlight', 'stack', 'wide']) {
      const { html } = await page({ lang, arrange });
      const css = allCss(html);
      const bad = [
        /(^|[;{\s,])(left|right)\s*:/g,
        /margin-(left|right)\s*:/g,
        /padding-(left|right)\s*:/g,
        /border-(left|right)(-[a-z]+)?\s*:/g,
        /border-(top|bottom)-(left|right)-radius/g,
        /text-align\s*:\s*(left|right)/g,
        /float\s*:\s*(left|right)/g,
      ].flatMap((re) => [...css.matchAll(re)].map((m) => m[0].trim()));
      expect(bad, `physical properties left in the ${arrange} arrangement`).toEqual([]);
    }
  });

  it('has print and reduced-motion rules, and the old viewers get a plain value first', async () => {
    const { html } = await page({ lang });
    const css = styleBlock(html);
    has(css, '@media print{');
    has(css, '@media (prefers-reduced-motion:reduce){');
    has(css, /@media print\{[\s\S]*\.nav[\s\S]*display:none/);
    has(html, 'viewport-fit=cover');
    // 100vh comes before 100dvh/100svh; safe centring has the plain value before it
    has(css, /height:100vh;height:100dvh/);
    has(css, /min-height:100vh;min-height:100svh/);
    has(css, 'justify-content:center;justify-content:safe center');
    has(css, 'env(safe-area-inset-top)');
    // vendor prefix before the plain backdrop-filter, a box fallback before aspect-ratio, no color-mix without a plain colour
    has(css, /-webkit-backdrop-filter:blur\(6px\);backdrop-filter:blur\(6px\)/);
    has(css, /padding-top:56\.25%/);
    has(css, /@supports \(aspect-ratio:16\/9\)/);
    expect(css.includes('color-mix('), 'no color-mix').toBe(false);
    has(css, /\.ba-slider\{[^}]*touch-action:pan-y/);
    has(html, /class="ba-slider[^"]*"[^>]*dir="ltr"/);
  });

  it('has a script that parses and is plain old JavaScript', async () => {
    const { html } = await page({ lang });
    for (const s of scripts(html)) expect(() => new Function(s)).not.toThrow();
    const main = scripts(html)[1];
    expect(main).not.toMatch(/=>|\blet\b|\bconst\b|`/);
    expect(main).not.toMatch(/scrollLeft/); // slides mode moves by section, not by scroll maths
  });
});

describe('web page (ar): no English word of the interface', () => {
  it('has the Arabic words, in the text and in the attributes', async () => {
    const { html } = await page({ lang: 'ar' });
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('script,style').forEach((e) => e.remove());
    const en = deckLabels('en');
    const banned = new Set(
      [
        'Age',
        'DOB',
        'scroll',
        'Drag to reveal',
        'Presented by',
        'Generated by',
        'Case Documentation',
        'Overview',
        'End',
        'Transformation',
        'During Treatment',
        'Final Result',
        'Thank you',
        'Clinical records',
        'Clinical',
        'The',
        'Treatment',
        'Case',
        'During',
        'before',
        'after',
        'Pen — draw & write',
        'Highlighter',
        'Laser pointer',
        'Undo',
        'Clear all',
        'Close',
        'Sections',
        en.web.lightbox.hint,
        'Patient',
        'years',
        'Problem List',
        'Problem list',
        'Treatment plan',
        'Treatment steps',
        'BEFORE',
        'AFTER',
      ].map((s) => s.trim()),
    );
    const seen: string[] = [];
    const walk = (el: Element) => {
      for (const a of ['title', 'alt', 'aria-label']) {
        const v = el.getAttribute(a);
        if (v) seen.push(v.trim());
      }
      for (const n of Array.from(el.childNodes)) {
        if (n.nodeType === 3) {
          const t = (n.textContent ?? '').trim();
          if (t) seen.push(t);
        } else if (n.nodeType === 1) walk(n as Element);
      }
    };
    walk(doc.documentElement);
    expect(seen.filter((s) => banned.has(s))).toEqual([]);
    // and the page says so itself
    const ar = deckLabels('ar').web;
    for (const w of [ar.scroll, ar.dragToReveal, ar.caseDocumentation, ar.overview, ar.end, ar.transformation]) expect(seen, w).toContain(w);
    has(html, '<html lang="ar" dir="rtl" class="no-js">');
    has(styleBlock(html), "'IBM Plex Sans Arabic'");
    has(styleBlock(html), 'html[dir=rtl] *{letter-spacing:0!important');
  });
});

describe('web page: the script, run in a document', () => {
  type FakeIOInstance = { cb: (e: unknown[]) => void; targets: Element[] };
  const instances: FakeIOInstance[] = [];
  class FakeIO {
    cb: (e: unknown[]) => void;
    targets: Element[] = [];
    constructor(cb: (e: unknown[]) => void) {
      this.cb = cb;
      instances.push(this);
    }
    observe(t: Element) {
      this.targets.push(t);
    }
    unobserve() {}
    disconnect() {}
  }
  const w = window as unknown as Record<string, unknown>;
  const original = w.IntersectionObserver;
  afterEach(() => {
    instances.length = 0;
    if (original) w.IntersectionObserver = original;
    else delete w.IntersectionObserver;
    document.documentElement.className = '';
    document.documentElement.removeAttribute('dir');
  });

  function load(html: string) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const code = [...doc.querySelectorAll('script')].map((s) => s.textContent ?? '');
    doc.querySelectorAll('script').forEach((s) => s.remove());
    document.documentElement.className = 'no-js';
    if (doc.documentElement.getAttribute('dir')) document.documentElement.setAttribute('dir', 'rtl');
    document.body.className = doc.body.className;
    document.body.innerHTML = doc.body.innerHTML;
    HTMLCanvasElement.prototype.getContext = (() => ({})) as never;
    new Function(code[0])();
    return code[1];
  }

  it('reveals the sections that are on screen (any part of them), and not the others', async () => {
    w.IntersectionObserver = FakeIO;
    const { html } = await page({ lang: 'en' });
    const main = load(html);
    expect(document.documentElement.className).toBe('js');
    new Function(main)();
    expect(document.documentElement.className).toBe('js'); // the script did not fall back to the plain page
    const secs = [...document.querySelectorAll('.sec')];
    expect(secs.length).toBeGreaterThan(4);
    const io = instances[0];
    expect(io.targets.length).toBe(secs.length);
    io.cb([{ target: secs[0], isIntersecting: true, intersectionRatio: 0.02 }]);
    io.cb([{ target: secs[3], isIntersecting: false, intersectionRatio: 0 }]);
    expect(secs[0].classList.contains('in')).toBe(true);
    expect(secs[3].classList.contains('in')).toBe(false);
    // a section only a sliver of which is on screen (a very tall one) still opens
    io.cb([{ target: secs[2], isIntersecting: true, intersectionRatio: 0.001 }]);
    expect(secs[2].classList.contains('in')).toBe(true);
  });

  it('reveals everything when the browser has no IntersectionObserver', async () => {
    delete w.IntersectionObserver;
    const { html } = await page({ lang: 'en' });
    const main = load(html);
    new Function(main)();
    const secs = [...document.querySelectorAll('.sec')];
    expect(secs.every((s) => s.classList.contains('in'))).toBe(true);
    expect(document.documentElement.className).toBe('js');
  });

  it('hands every picture without data the string of the one that has it, and falls back to the plain page if something breaks', async () => {
    w.IntersectionObserver = FakeIO;
    const { html } = await page({ lang: 'en' });
    const main = load(html);
    expect(document.querySelectorAll('img[data-ref]:not([src])').length).toBeGreaterThan(0);
    new Function(main)();
    expect(document.querySelectorAll('img[data-ref]:not([src])').length).toBe(0);
    const owners = new Map([...document.querySelectorAll('img[data-own]')].map((i) => [i.getAttribute('data-own'), i.getAttribute('src')]));
    for (const i of document.querySelectorAll('img[data-ref]')) expect(i.getAttribute('src')).toBe(owners.get(i.getAttribute('data-ref')));
    // broken: no scroller at all -> everything is shown as a plain document
    document.body.innerHTML = '<div class="sec"></div>';
    document.documentElement.className = 'js';
    new Function(main)();
    expect(document.documentElement.className).toBe('no-js');
    expect(document.querySelector('.sec')!.classList.contains('in')).toBe(true);
  });
});
