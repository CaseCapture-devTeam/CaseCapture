import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { anchorFor, lineBaselines, renderSlideSvg } from './renderSvg';
import type { Measure } from './measure';
import type { PreviewOp } from './types';

/** Every character is half an em wide: easy to reason about line breaks. */
const half: Measure = (text, size) => text.length * size * 0.5;

function draw(ops: PreviewOp[], background = 'FFFFFF'): HTMLElement {
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(renderSlideSvg({ background, ops }, { measure: half, label: 'Slide' }));
  return host;
}
const q = (host: HTMLElement, sel: string) => [...host.querySelectorAll(sel)];
const attr = (el: Element | null | undefined, name: string) => el?.getAttribute(name);
const near = (v: string | null | undefined, n: number) => expect(Number(v)).toBeCloseTo(n, 3);

describe('renderSlideSvg', () => {
  it('is a 13.333 × 7.5 inch SVG with the slide background first', () => {
    const host = draw([], '0F172A');
    const svg = host.querySelector('svg')!;
    expect(svg.getAttribute('viewBox')).toBe('0 0 13.333 7.5');
    expect(svg.getAttribute('aria-label')).toBe('Slide');
    const bg = host.querySelector('[data-part="background"]')!;
    expect(attr(bg, 'fill')).toBe('#0F172A');
    expect(attr(bg, 'width')).toBe('13.333');
  });

  it('ignores unknown and malformed ops without throwing', () => {
    const ops: PreviewOp[] = [['sparkle', 1], null as unknown as PreviewOp, [], ['shape'], ['text'], ['table', 5, {}], ['image'], ['image', { data: 'javascript:alert(1)', x: 0, y: 0, w: 1, h: 1 }]];
    const host = draw(ops);
    expect(host.querySelector('svg')).toBeTruthy();
    expect(q(host, 'image')).toHaveLength(0);
    expect(host.innerHTML).not.toContain('NaN');
  });

  describe('text', () => {
    it('places a top-aligned line one ascent below the box top', () => {
      const host = draw([['text', 'Hello', { x: 1, y: 1, w: 4, h: 1, fontSize: 18, valign: 'top', color: '112233', bold: true }]]);
      const t = host.querySelector('text')!;
      expect(attr(t, 'font-size')).toBe(String(Math.round((18 / 72) * 10000) / 10000));
      expect(attr(t, 'font-weight')).toBe('700');
      expect(attr(t, 'fill')).toBe('#112233');
      expect(attr(t, 'text-anchor')).toBe('start');
      const span = host.querySelector('tspan')!;
      near(attr(span, 'x'), 1);
      near(attr(span, 'y'), 1 + (18 * 0.76) / 72);
    });

    it('centres and right-aligns through the anchor and the x position', () => {
      const c = draw([['text', 'x', { x: 2, y: 0, w: 4, h: 1, align: 'center' }]]);
      expect(attr(c.querySelector('text')!, 'text-anchor')).toBe('middle');
      near(attr(c.querySelector('tspan')!, 'x'), 4);
      const r = draw([['text', 'x', { x: 2, y: 0, w: 4, h: 1, align: 'right' }]]);
      expect(attr(r.querySelector('text')!, 'text-anchor')).toBe('end');
      near(attr(r.querySelector('tspan')!, 'x'), 6);
    });

    it('vertically centres by default and bottom-aligns on request', () => {
      const mid = lineBaselines(1, 14, 1.15, undefined, 0, 1)[0];
      const bottom = lineBaselines(1, 14, 1.15, 'bottom', 0, 1)[0];
      const lh = (14 * 1.15) / 72;
      expect(mid).toBeCloseTo((1 - lh) / 2 + (14 * 0.76) / 72, 6);
      expect(bottom).toBeCloseTo(1 - lh + (14 * 0.76) / 72, 6);
    });

    it('wraps to the box width and breaks on newlines', () => {
      // 10 pt text, 5 pt per character; a 1 inch (72 pt) box holds 14 characters.
      const host = draw([['text', 'aaaa bbbb cccc dddd\nlast', { x: 0, y: 0, w: 1, h: 2, fontSize: 10, valign: 'top' }]]);
      expect(q(host, 'tspan').map((s) => s.textContent)).toEqual(['aaaa bbbb cccc', 'dddd', 'last']);
      const ys = q(host, 'tspan').map((s) => Number(attr(s, 'y')));
      expect(ys[1] - ys[0]).toBeCloseTo((10 * 1.15) / 72, 3);
    });

    it('honours lineSpacingMultiple and charSpacing', () => {
      const host = draw([['text', 'a b', { x: 0, y: 0, w: 0.1, h: 2, fontSize: 10, valign: 'top', lineSpacingMultiple: 2, charSpacing: 2 }]]);
      const ys = q(host, 'tspan').map((s) => Number(attr(s, 'y')));
      expect(ys[1] - ys[0]).toBeCloseTo(20 / 72, 3);
      near(attr(host.querySelector('text'), 'letter-spacing'), 2 / 72);
    });

    it('sets direction for right-to-left text and swaps the physical anchors', () => {
      const text = 'تزاحم في الأسنان';
      const left = draw([['text', text, { x: 0.5, y: 0, w: 9, h: 1, align: 'left', rtlMode: true }]]);
      const t = left.querySelector('text')!;
      expect(attr(t, 'direction')).toBe('rtl');
      // In right-to-left text SVG "end" is the left edge, so a left-aligned title uses end.
      expect(attr(t, 'text-anchor')).toBe('end');
      expect(left.querySelector('tspan')!.textContent).toBe(text);
      const right = draw([['text', text, { x: 0.5, y: 0, w: 9, h: 1, align: 'right', rtlMode: true }]]);
      expect(attr(right.querySelector('text')!, 'text-anchor')).toBe('start');
      // Plain left-to-right text carries no direction attribute.
      expect(attr(draw([['text', 'abc', { x: 0, y: 0 }]]).querySelector('text')!, 'direction')).toBeNull();
      expect(anchorFor('center', true)).toBe('middle');
    });

    it('keeps Arabic text and mixed content intact', () => {
      const host = draw([['text', 'مريض 27 y/o', { x: 0, y: 0, w: 5, h: 1 }]]);
      expect(host.querySelector('tspan')!.textContent).toBe('مريض 27 y/o');
    });

    it('draws rich-text runs with their own style, highlights and line breaks', () => {
      const runs = [
        { text: '• first', options: { breakLine: true, color: '4A3B00', highlight: 'FFE873' } },
        { text: '• second ', options: { bold: true } },
        { text: 'part', options: { italic: true, fontSize: 20 } },
      ];
      const host = draw([['text', runs, { x: 1, y: 1, w: 6, h: 2, fontSize: 10, valign: 'top' }]]);
      const spans = q(host, 'tspan');
      expect(spans.map((s) => s.textContent)).toEqual(['• first', '• second ', 'part']);
      expect(attr(spans[0], 'fill')).toBe('#4A3B00');
      expect(attr(spans[1], 'font-weight')).toBe('700');
      expect(attr(spans[2], 'font-style')).toBe('italic');
      expect(attr(spans[0], 'y')).not.toBe(attr(spans[1], 'y'));
      expect(attr(spans[1], 'y')).toBe(attr(spans[2], 'y'));
      const hl = q(host, '[data-part="highlight"]');
      expect(hl).toHaveLength(1);
      expect(attr(hl[0], 'fill')).toBe('#FFE873');
      // second piece starts right after the first on its line
      near(attr(spans[2], 'x'), 1 + (('• second '.length * 10 * 0.5) / 72));
    });

    it('wraps runs that are wider than the box (as PowerPoint does)', () => {
      const runs = [{ text: 'aaaa bbbb cccc dddd', options: {} }];
      const host = draw([['text', runs, { x: 0, y: 0, w: 1, h: 2, fontSize: 10, valign: 'top' }]]);
      expect(q(host, 'tspan').map((s) => s.textContent)).toEqual(['aaaa bbbb cccc', 'dddd']);
    });

    it('centres runs on each line', () => {
      const host = draw([['text', [{ text: 'abcd', options: {} }], { x: 0, y: 0, w: 4, h: 1, fontSize: 10, align: 'center' }]]);
      // width 4 chars * 5pt = 20pt, box 288pt wide: starts at (288-20)/2 pt
      near(attr(host.querySelector('tspan'), 'x'), (4 - 20 / 72) / 2);
    });

    it('applies text rotation and transparency', () => {
      const host = draw([['text', 'x', { x: 1, y: 1, w: 2, h: 1, rotate: 90, transparency: 40 }]]);
      const t = host.querySelector('text')!;
      expect(attr(t, 'transform')).toBe('rotate(90 2 1.5)');
      expect(attr(t, 'fill-opacity')).toBe('0.6');
    });
  });

  describe('shapes', () => {
    it('draws a rectangle with fill and outline (line width in points)', () => {
      const host = draw([['shape', 'rect', { x: 1, y: 2, w: 3, h: 4, fill: { color: 'E7FBF8' }, line: { color: '87E6DE', width: 1.25 } }]]);
      const r = host.querySelector('rect[data-op="shape"]')!;
      expect(attr(r, 'x')).toBe('1');
      expect(attr(r, 'width')).toBe('3');
      expect(attr(r, 'fill')).toBe('#E7FBF8');
      expect(attr(r, 'stroke')).toBe('#87E6DE');
      near(attr(r, 'stroke-width'), 1.25 / 72);
      expect(attr(r, 'rx')).toBeNull();
    });

    it('rounds corners with rectRadius, never more than half the short side', () => {
      const host = draw([
        ['shape', 'roundRect', { x: 0, y: 0, w: 2, h: 1, rectRadius: 0.1, fill: { color: 'FFFFFF' } }],
        ['shape', 'roundRect', { x: 0, y: 0, w: 2, h: 0.4, rectRadius: 9, fill: { color: 'FFFFFF' } }],
      ]);
      const rects = q(host, 'rect[data-op="shape"]');
      expect(attr(rects[0], 'rx')).toBe('0.1');
      expect(attr(rects[1], 'rx')).toBe('0.2');
    });

    it('supports dashes, transparency, rotation, ellipses and lines', () => {
      const host = draw([
        ['shape', 'roundRect', { x: 0, y: 0, w: 2, h: 1, fill: { color: '123456', transparency: 50 }, line: { color: '9FB3C8', width: 1.5, dashType: 'dash' }, rotate: 45 }],
        ['shape', 'ellipse', { x: 0, y: 0, w: 2, h: 1, fill: { color: 'FF0000' } }],
        ['shape', 'line', { x: 1, y: 1, w: 2, h: 0, line: { color: '000000', width: 2 } }],
      ]);
      const r = host.querySelector('rect[data-op="shape"]')!;
      expect(attr(r, 'fill-opacity')).toBe('0.5');
      expect(attr(r, 'stroke-dasharray')).toBeTruthy();
      expect(attr(r, 'transform')).toBe('rotate(45 1 0.5)');
      expect(host.querySelector('ellipse')).toBeTruthy();
      expect(attr(host.querySelector('line'), 'x2')).toBe('3');
    });

    it('draws nothing for a shape with neither fill nor outline, or without a box', () => {
      expect(q(draw([['shape', 'rect', { x: 0, y: 0, w: 1, h: 1 }]]), '[data-op="shape"]')).toHaveLength(0);
      expect(q(draw([['shape', 'rect', { fill: { color: 'FFFFFF' } }]]), '[data-op="shape"]')).toHaveLength(0);
    });
  });

  describe('tables', () => {
    const head = ['A', 'B'].map((text) => ({ text, options: { bold: true, color: 'FFFFFF', fill: { color: '0F766E' }, align: 'center', fontSize: 12 } }));
    const body = [
      [
        { text: 'row one', options: { fontSize: 12, fill: { color: 'FFFF00' } } },
        { text: [{ text: '• x', options: { breakLine: true } }, { text: '• y', options: {} }], options: { fontSize: 12 } },
      ],
    ];

    it('draws fills, borders and per-cell text with its own options', () => {
      const host = draw([['table', [head, ...body], { x: 1, y: 1, w: 6, colW: [2, 4], rowH: 0.5, border: { type: 'solid', color: 'E2E8F0', pt: 1 }, margin: 6 }]]);
      const t = host.querySelector('[data-op="table"]')!;
      expect(q(t as HTMLElement, '[data-part="cell-fill"]').map((e) => attr(e, 'fill'))).toEqual(['#0F766E', '#0F766E', '#FFFF00']);
      const borders = q(t as HTMLElement, '[data-part="cell-border"]');
      expect(borders).toHaveLength(4);
      expect(attr(borders[0], 'stroke')).toBe('#E2E8F0');
      near(attr(borders[0], 'width'), 2);
      near(attr(borders[1], 'x'), 3);
      const texts = q(t as HTMLElement, 'text');
      // header cell: bold, centred, white
      expect(attr(texts[0], 'font-weight')).toBe('700');
      expect(attr(texts[0], 'text-anchor')).toBe('middle');
      expect(attr(texts[0], 'fill')).toBe('#FFFFFF');
      // the runs cell breaks onto two lines
      const runSpans = q(texts[3] as HTMLElement, 'tspan');
      expect(runSpans.map((s) => s.textContent)).toEqual(['• x', '• y']);
    });

    it('grows a row when the text needs more lines than the minimum height allows', () => {
      const long = { text: 'word '.repeat(40).trim(), options: { fontSize: 12 } };
      const host = draw([['table', [[long], [{ text: 'next', options: {} }]], { x: 0, y: 0, w: 3, colW: [3], rowH: 0.3, border: { color: '000000', pt: 1 }, margin: 6 }]]);
      const rects = q(host, '[data-part="cell-border"]');
      const h0 = Number(attr(rects[0], 'height'));
      expect(h0).toBeGreaterThan(0.6);
      // the next row starts where the grown one ends
      near(attr(rects[1], 'y'), h0);
    });

    it('uses fixed heights when rowH is an array', () => {
      const host = draw([['table', [[{ text: 'a', options: {} }], [{ text: 'b', options: {} }]], { x: 0, y: 0, w: 2, colW: [2], rowH: [0.7, 1.1], border: { color: '000000' } }]]);
      const rects = q(host, '[data-part="cell-border"]');
      near(attr(rects[0], 'height'), 0.7);
      near(attr(rects[1], 'y'), 0.7);
      near(attr(rects[1], 'height'), 1.1);
    });

    it('splits equal columns when colW is missing and reads margins below 1 as inches', () => {
      const host = draw([['table', [[{ text: 'a', options: {} }, { text: 'b', options: {} }]], { x: 0, y: 0, w: 4, rowH: 1, border: { color: '000000' }, margin: 0.2, valign: 'top' }]]);
      const borders = q(host, '[data-part="cell-border"]');
      near(attr(borders[1], 'x'), 2);
      near(attr(host.querySelector('tspan'), 'x'), 0.2);
    });
  });

  describe('images', () => {
    const base = { x: 1, y: 1, w: 2, h: 1 };
    it('keeps the picture whole for contain, fills the box for cover, stretches to the box when no sizing is given', () => {
      const host = draw([
        ['image', { ...base, data: 'blob:one', sizing: { type: 'contain', w: 2, h: 1 } }],
        ['image', { ...base, data: 'blob:two', sizing: { type: 'cover', w: 2, h: 1 } }],
        ['image', { ...base, data: 'data:image/png;base64,AAAA' }],
        ['image', { ...base, data: '/brand/wordmark-color.png' }],
      ]);
      const imgs = q(host, 'image');
      expect(imgs.map((i) => attr(i, 'preserveAspectRatio'))).toEqual(['xMidYMid meet', 'xMidYMid slice', 'none', 'none']);
      expect(imgs.map((i) => attr(i, 'href'))).toEqual(['blob:one', 'blob:two', 'data:image/png;base64,AAAA', '/brand/wordmark-color.png']);
      expect(attr(imgs[0], 'width')).toBe('2');
    });

    it('supports rotation and transparency, and skips pictures with no usable source or box', () => {
      const host = draw([
        ['image', { ...base, data: 'blob:x', rotate: 10, transparency: 25 }],
        ['image', { ...base, data: '' }],
        ['image', { ...base, data: '//evil.example/x.png' }],
        ['image', { data: 'blob:y' }],
      ]);
      const imgs = q(host, 'image');
      expect(imgs).toHaveLength(1);
      expect(attr(imgs[0], 'transform')).toBe('rotate(10 2 1.5)');
      expect(attr(imgs[0], 'opacity')).toBe('0.75');
    });
  });

  it('draws ops in order (later ops on top)', () => {
    const host = draw([
      ['shape', 'rect', { x: 0, y: 0, w: 1, h: 1, fill: { color: '111111' } }],
      ['text', 'on top', { x: 0, y: 0 }],
      ['shape', 'rect', { x: 0, y: 0, w: 1, h: 1, fill: { color: '222222' } }],
    ]);
    const kinds = [...host.querySelector('svg')!.children].map((e) => e.getAttribute('data-op') ?? e.getAttribute('data-part'));
    expect(kinds).toEqual(['background', 'shape', 'text', 'shape']);
  });
});

describe('rich text in a right-to-left paragraph', () => {
  const runs = [
    { text: 'AAAA', options: { fontSize: 10 } }, // 4 chars × 5 pt = 20 pt
    { text: ' – BB', options: { fontSize: 10, highlight: 'FFFF00' } }, // 5 chars = 25 pt
    { text: 'CC', options: { fontSize: 10 } }, // 10 pt
  ];
  const box = { x: 1, y: 1, w: 4, h: 1, fontSize: 10, valign: 'top', align: 'right' };

  it('puts the first piece at the right end of the line and the highlight under its own piece', () => {
    const host = draw([['text', runs, { ...box, rtlMode: true }]]);
    const xs = q(host, 'tspan').map((t) => Number(attr(t, 'x')));
    // the line is 55 pt wide and right-aligned in a box that ends at 5 in: it spans 5 - 55/72 .. 5
    const left = 5 - 55 / 72;
    near(String(xs[0]), left + 35 / 72); // AAAA: the rightmost piece
    near(String(xs[1]), left + 10 / 72); // – BB
    near(String(xs[2]), left); // CC: the leftmost piece
    const hl = q(host, '[data-part="highlight"]')[0]!;
    near(attr(hl, 'x'), left + 10 / 72 - 1 / 72);
    near(attr(hl, 'width'), 25 / 72 + 2 / 72);
  });

  it('keeps left-to-right paragraphs as they were (first piece at the left)', () => {
    const host = draw([['text', runs, { ...box, align: 'left' }]]);
    const xs = q(host, 'tspan').map((t) => Number(attr(t, 'x')));
    near(String(xs[0]), 1);
    near(String(xs[1]), 1 + 20 / 72);
    near(String(xs[2]), 1 + 45 / 72);
  });

  it('is drawn left to right whatever the direction of the page around it (the layout is already physical), so a right-to-left app cannot flip the anchors', () => {
    const host = draw([['text', 'Hello', { x: 1, y: 1, w: 4, h: 1, fontSize: 10 }]]);
    expect(host.querySelector('svg')!.getAttribute('style')).toContain('direction:ltr');
  });
});
