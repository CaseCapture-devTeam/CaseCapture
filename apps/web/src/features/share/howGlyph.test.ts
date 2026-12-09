import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { CUE_GENTLE_STYLE, HOW_GLYPH_KEYFRAMES, HOW_GLYPH_STYLE, HOW_GLYPH_SVG, HOW_RING_HTML, HOW_RING_KEYFRAMES, HOW_RING_STYLE } from './howGlyph';
import { HowItWorksGlyph } from './HowItWorksGlyph';

/** Everything between a "{" and its "}" without spaces and without the last ";" of a block: the same text whichever way it was written. */
const squeeze = (t: string): string => t.replace(/\s+/g, '').replace(/;\}/g, '}');

describe('the "How it works" glyph', () => {
  it('the app\'s keyframes and the card\'s keyframes are the same text', () => {
    const css = readFileSync(join(__dirname, '../../styles/index.css'), 'utf8');
    const at = css.indexOf('@keyframes hm-o');
    const end = css.indexOf('.hm-g { flex');
    expect(at).toBeGreaterThan(0);
    expect(squeeze(css.slice(at, end))).toBe(squeeze(HOW_GLYPH_KEYFRAMES));
  });

  it('the app\'s picture and the card\'s picture have the same shapes', () => {
    const app = new DOMParser().parseFromString(renderToStaticMarkup(createElement(HowItWorksGlyph)), 'text/html').querySelector('svg')!;
    const card = new DOMParser().parseFromString(HOW_GLYPH_SVG, 'text/html').querySelector('svg')!;
    const shape = (e: Element) => [...e.querySelectorAll('rect, path')].map((n) => `${n.tagName}|${n.getAttribute('class')}|${n.getAttribute('d') ?? ''}|${n.getAttribute('x') ?? ''},${n.getAttribute('width') ?? ''},${n.getAttribute('rx') ?? ''}`);
    expect(shape(app)).toEqual(shape(card));
    expect(app.getAttribute('viewBox')).toBe(card.getAttribute('viewBox'));
    expect(app.getAttribute('aria-hidden')).toBe('true');
    // the tick sits outside the mirrored group, so Arabic mirrors the frame and lines but not the tick's shape
    expect(app.querySelector('.hm-fl .hm-t')).toBeNull();
    expect(app.querySelector('.hm-tk .hm-t')).not.toBeNull();
  });

  it('the style of the card moves the picture by default and never switches it off: no media block, no "animation: none"', () => {
    expect(HOW_GLYPH_STYLE).toContain('.hm-g{flex:none;display:block;--cue-d:3.6s;animation:hm-o var(--cue-d) linear infinite}');
    expect(HOW_GLYPH_STYLE).toContain('.hm-d{stroke-dasharray:1;stroke-dashoffset:0;animation-duration:var(--cue-d);animation-iteration-count:infinite;');
    for (const n of ['hm-f', 'hm-1', 'hm-2', 'hm-3', 'hm-t']) expect(HOW_GLYPH_STYLE).toContain(`{animation-name:${n}}`);
    expect(HOW_GLYPH_STYLE).not.toContain('@media');
    expect(HOW_GLYPH_STYLE).not.toMatch(/animation:\s*none|animation-name:\s*none|display:\s*none/);
    // the picture wears the "move gently" class in both places
    expect(HOW_GLYPH_SVG).toContain('class="hm-g cue-gentle"');
    expect(renderToStaticMarkup(createElement(HowItWorksGlyph))).toContain('class="hm-g cue-gentle"');
  });

  it('gentle motion: the class keeps the animation and makes it 1.6 times slower, the same declaration in the app (data-motion gentle) and in the card (the phone asks for less motion)', () => {
    const css = readFileSync(join(__dirname, '../../styles/index.css'), 'utf8').replace(/\r\n/g, '\n');
    const at = css.indexOf("html[data-motion='gentle'] .cue-gentle,");
    expect(at).toBeGreaterThan(0);
    const block = css.slice(at, css.indexOf('\n}\n', at) + 3);
    const declaration = 'animation-duration:calc(var(--cue-d,2.5s)*1.6)!important';
    expect(squeeze(block)).toContain(declaration);
    expect(squeeze(CUE_GENTLE_STYLE)).toContain(declaration);
    expect(CUE_GENTLE_STYLE).toContain('@media (prefers-reduced-motion:reduce)');
    expect(block).toMatch(/animation-duration: calc\(var\(--cue-d, 2\.5s\) \* 1\.6\) !important/);
    expect(block).not.toMatch(/animation:\s*none|animation-name|transform|scale|translate|display:\s*none/);
    // it does not name a duration of 1 ms (that is the global rule it overrides)
    expect(block).not.toMatch(/1ms/);
  });

  it('the golden ring: the turn table of the card is the one of the app, and the rules of the card say the same', () => {
    const css = readFileSync(join(__dirname, '../../styles/index.css'), 'utf8').replace(/\r\n/g, '\n');
    const at = css.indexOf('@keyframes hm-ring');
    const end = css.indexOf('.hm-ring {');
    expect(at).toBeGreaterThan(0);
    expect(squeeze(css.slice(at, end))).toBe(squeeze(HOW_RING_KEYFRAMES));
    // 24 steps, the lap starts at 0 and ends at a full turn, and only the transform is animated
    const stops = [...HOW_RING_KEYFRAMES.matchAll(/([\d.]+)%\{transform:rotate\(([\d.]+)deg\)\}/g)].map((m) => [Number(m[1]), Number(m[2])] as const);
    expect(stops).toHaveLength(25);
    expect(stops[0]).toEqual([0, 0]);
    expect(stops[24]).toEqual([100, 360]);
    for (let i = 1; i < stops.length; i++) expect(stops[i]![1]).toBeGreaterThan(stops[i - 1]![1]);
    expect(HOW_RING_KEYFRAMES.replace(/@keyframes hm-ring\{|[\d.]+%\{transform:rotate\([\d.]+deg\)\}|\}$/g, '')).toBe('');
    // the same construction, piece by piece
    const app = squeeze(css.slice(css.indexOf('.hm-ring {'), css.indexOf("[dir='rtl'] .hm-ring")) + "[dir='rtl'] .hm-ring { transform: scaleX(-1); }");
    const card = squeeze(HOW_RING_STYLE.slice(HOW_RING_KEYFRAMES.length));
    for (const piece of ['--cue-d:3.4s', 'position:absolute', 'inset:-1px', 'border-radius:inherit', 'pointer-events:none', 'border:0', 'padding:1.5px', 'overflow:hidden', '-webkit-mask-composite:xor', 'mask-composite:exclude', 'inset-inline-start:-20%', 'top:50%', 'width:140%', 'aspect-ratio:1', 'margin-top:-70%', 'will-change:transform', 'animation:hm-ringvar(--cue-d)linearinfinite', "[dir=rtl].hm-ring{transform:scaleX(-1)}"]) {
      const want = squeeze(piece).replace(/'/g, '');
      expect(app.replace(/'/g, ''), `app: ${piece}`).toContain(want);
      expect(card.replace(/'/g, ''), `card: ${piece}`).toContain(want);
    }
    expect(squeeze(HOW_RING_STYLE)).toContain('conic-gradient(transparent065%');
    expect(app).toContain('conic-gradient(transparent065%');
    // without masks: a steady thin gold edge (the span has a border) and no moving layer
    expect(card).toMatch(/^\.hm-ring\{[^}]*border:1pxsolid/);
    expect(card.indexOf('::before')).toBeGreaterThan(card.indexOf('@supports'));
    expect(HOW_RING_HTML).toBe('<span class="hm-ring cue-gentle" aria-hidden="true"></span>');
    // the card has no media block for the ring, no hiding and no @property
    expect(HOW_RING_STYLE).not.toMatch(/@media|@property|display:\s*none|animation:\s*none/);
    // size of what is injected into every shared page stays modest
    expect(HOW_GLYPH_STYLE.length + CUE_GENTLE_STYLE.length + HOW_RING_STYLE.length).toBeLessThan(3600);
  });
});
