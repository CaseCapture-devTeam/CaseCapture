import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { HOW_GLYPH_KEYFRAMES, HOW_GLYPH_STYLE, HOW_GLYPH_SVG } from './howGlyph';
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

  it('the card\'s style moves the picture only when motion is allowed and switches it off for reduced motion', () => {
    expect(HOW_GLYPH_STYLE).toContain('@media (prefers-reduced-motion:no-preference){.hm-g{animation:hm-o 3.6s linear infinite}');
    expect(HOW_GLYPH_STYLE).toContain('@media (prefers-reduced-motion:reduce){.hm-g,.hm-d{animation:none!important}}');
    const before = HOW_GLYPH_STYLE.slice(0, HOW_GLYPH_STYLE.indexOf('@media'));
    expect(before.replace(/@keyframes[^{]+\{(?:[^{}]*\{[^{}]*\})+\}/g, '')).not.toContain('animation');
    expect(HOW_GLYPH_STYLE).toContain('.hm-d{stroke-dasharray:1;stroke-dashoffset:0}');
  });
});
