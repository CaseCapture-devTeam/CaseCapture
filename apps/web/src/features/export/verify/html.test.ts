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
  ctx.team = f.ctx.team;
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

describe.each(['en', 'ar'] as const)('web page with a started treatment journey (%s)', (lang) => {
  const words = deckLabels(lang);
  const withJourney = (o: Partial<Parameters<typeof page>[0]> = {}) => page({ lang, journey: { stages: 4, steps: 3 }, ...o });

  it('shows the stages with a mark, the status in words, the progress, the owner, and the steps with their dates', async () => {
    const { html } = await withJourney();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const sec = doc.querySelector('section.journey')!;
    expect(sec).toBeTruthy();
    expect(sec.querySelector('h2')!.textContent).toBe(words.journeyTitle);
    const stages = [...sec.querySelectorAll('.tstep.jr')];
    expect(stages.map((s) => [...s.classList].find((c) => /^jr-(done|now|next|skipped)$/.test(c)))).toEqual(['jr-done', 'jr-now', 'jr-next', 'jr-next']);
    // every stage has a picture mark (hidden from screen readers) AND the status word
    for (const s of stages) expect(s.querySelector('svg.jr-mark')!.getAttribute('aria-hidden')).toBe('true');
    expect(stages.map((s) => s.querySelector('.jr-meta b')!.textContent)).toEqual([words.done, words.now, words.next, words.next]);
    expect(stages[1]!.querySelector('.jr-meta')!.textContent).toContain(lang === 'ar' ? 'مع د. منى' : 'with Dr. Mona');
    expect(stages[1]!.querySelector('.jr-meta')!.textContent).toContain(lang === 'ar' ? '2 من 3' : '2/3');
    const chips = [...stages[1]!.querySelectorAll('.tchips span')].map((c) => [c.className, c.querySelector('em')?.textContent ?? '']);
    expect(chips[0]![0]).toContain('st-done');
    expect(chips[0]![1]).toMatch(/^12 /);
    expect(chips[1]).toEqual(['st-skipped', words.skipped]);
    expect(chips[2]).toEqual(['st-planned', '']);
    expect(stages[1]!.querySelector('s')).toBeTruthy();
    // the added stage from another specialty is there, with its owner
    expect(stages[3]!.textContent).toContain(lang === 'ar' ? 'مرحلة جذور 1' : 'Root canal stage 1');
    expect(stages[3]!.textContent).toContain(lang === 'ar' ? 'مع د. سارة' : 'with Dr. Sara');
    // it replaces the plain steps timeline
    expect(doc.querySelectorAll('section.steps').length).toBe(1);
  });

  it('is a page without a journey exactly as before when nothing is started (no journey markup or rules)', async () => {
    const { html } = await page({ lang });
    expect(html).not.toMatch(/class="[^"]*\bjr-|\bjr-mark|treatment journey/i);
    expect(html).toContain('<div class="tnum">1</div>');
  });

  it('keeps the compact list on the shared highlights page, and the journey in the full shared page, hidden patient or not', async () => {
    const { ctx } = await withJourney();
    const hl = await buildInteractiveHtml(ctx, { compact: true, highlights: true });
    expect(hl).not.toContain('jr-mark');
    expect(hl).toContain('simple-list');
    for (const hidePatient of [true, false]) {
      const full = await buildInteractiveHtml(ctx, { compact: true, hidePatient });
      expect(full).toContain('class="tstep jr jr-now"');
      expect(full).toContain(lang === 'ar' ? 'مع د. منى' : 'with Dr. Mona');
    }
  });

  it('follows the tick of the journey slide: hidden, it is the steps timeline again; renamed, it takes the new title', async () => {
    const hidden = await withJourney({ mutate: (f) => (f.c.slides.hidden = ['journey']) });
    expect(hidden.html).not.toContain('jr-mark');
    expect(hidden.html).toContain('<div class="tnum">1</div>');
    const renamed = await withJourney({ mutate: (f) => (f.c.slides.titles = { journey: 'My journey' }) });
    expect(renamed.html).toContain('<h2 class="stitle reveal">My journey</h2>');
    const noSteps = await withJourney({ mutate: (f) => (f.c.slides.hidden = ['steps']) });
    expect(noSteps.html).toContain('jr-mark');
  });

  it('uses logical CSS only, in every arrangement', async () => {
    for (const arrange of ['cards', 'editorial', 'panel', 'minimal', 'compact', 'spotlight', 'stack', 'wide']) {
      const { html } = await withJourney({ arrange });
      const css = allCss(html);
      expect(css).toContain('.jr-mark');
      const bad = [/(^|[;{\s,])(left|right)\s*:/g, /margin-(left|right)\s*:/g, /padding-(left|right)\s*:/g, /border-(left|right)(-[a-z]+)?\s*:/g, /text-align\s*:\s*(left|right)/g].flatMap((re) => [...css.matchAll(re)].map((m) => m[0].trim()));
      expect(bad, arrange).toEqual([]);
    }
  });

  it('draws the marks the same in both directions (an inline picture, nothing mirrored by CSS)', async () => {
    const { html } = await withJourney();
    expect(html).toContain('<path class="jr-tick" d="M19 33l9 9 17-19"/>');
    expect(styleBlock(html)).not.toMatch(/\.jr-[a-z-]*\{[^}]*(scaleX|rotate)/);
  });
});

describe.each(['en', 'ar'] as const)('web page with a Treatment team (%s)', (lang) => {
  const words = deckLabels(lang);
  const withTeam = (o: Partial<Parameters<typeof page>[0]> = {}) => page({ lang, journey: { stages: 4, steps: 3 }, team: 4, ...o });

  it('adds a section after the journey timeline: one card per dentist, the lead first, role in words, stages as chips, the viewer last', async () => {
    const { html } = await withTeam();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const sections = [...doc.querySelectorAll('section.sec')].map((s) => s.className);
    const at = sections.findIndex((c) => /\bteam\b/.test(c));
    expect(at).toBeGreaterThan(0);
    expect(sections[at - 1]).toContain('journey');
    const sec = doc.querySelector('section.team')!;
    expect(sec.querySelector('h2')!.textContent).toBe(words.teamTitle);
    const cards = [...sec.querySelectorAll('.tstep.tm')];
    expect(cards).toHaveLength(4);
    expect(cards.map((c) => c.querySelector('h3')!.textContent)).toEqual(lang === 'ar' ? ['د. سارة عادل', 'د. منى حسن', 'د. عمر خالد', 'د. ليلى نور'] : ['Dr Sara Adel', 'Dr Mona Hassan', 'Dr Omar Khaled', 'Dr Laila Nour']);
    expect(cards[0]!.querySelector('.jr-meta')!.textContent).toBe(lang === 'ar' ? `تقويم الأسنان · ${words.teamLead}` : `Orthodontics · ${words.teamLead}`);
    expect(cards[1]!.querySelector('.jr-meta')!.textContent).toContain(words.teamColleague);
    // the viewer is named, nothing more
    expect(cards[3]!.querySelector('.jr-meta')).toBeNull();
    expect(cards[3]!.querySelector('.tchips')).toBeNull();
    expect(cards[3]!.textContent).not.toContain(words.teamColleague);
    // a colleague's stage is a chip, and the initials are a picture-only avatar
    expect([...cards[1]!.querySelectorAll('.tchips span')].map((c) => c.textContent)).toEqual([lang === 'ar' ? 'مرحلة 2' : 'Phase 2']);
    expect(cards[0]!.querySelector('.tav')!.getAttribute('aria-hidden')).toBe('true');
    expect(cards[0]!.querySelector('.tav')!.textContent).toBe(lang === 'ar' ? 'سع' : 'SA');
    expect(styleBlock(html)).toContain('.tav{');
  });

  it('is a page without the section (and without its rules) for a case that is not shared', async () => {
    const { html } = await page({ lang, journey: { stages: 4, steps: 3 } });
    expect(html).not.toMatch(/class="[^"]*\btm\b|\.tav\{|section[^>]*\bteam\b/);
    const lone = await withTeam({ team: 1 });
    expect(lone.html).not.toContain('class="sec steps team"');
  });

  it('follows the tick of the slide: hidden, it is gone; renamed, it takes the new title; no team on the shared highlights page or the patient look', async () => {
    const hidden = await withTeam({ mutate: (f) => (f.c.slides.hidden = ['team']) });
    expect(hidden.html).not.toContain('class="sec steps team"');
    const renamed = await withTeam({ mutate: (f) => (f.c.slides.titles = { team: 'Our team' }) });
    expect(renamed.html).toContain('<h2 class="stitle reveal">Our team</h2>');
    const { ctx } = await withTeam();
    expect(await buildInteractiveHtml(ctx, { compact: true, highlights: true })).not.toContain('class="sec steps team"');
    const patient = await withTeam({ style: 'patient' });
    expect(patient.html).not.toContain('class="sec steps team"');
  });

  it('reads on the accent in the avatar and keeps the phone layout', async () => {
    const { html } = await withTeam();
    const css = styleBlock(html);
    expect(css).toMatch(/\.tav\{[^}]*color:#[0-9A-Fa-f]{6};background:var\(--a\)/);
    expect(css).toContain('.tav{width:48px;height:48px;font-size:16px}');
  });
});
