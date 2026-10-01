import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyScrollDelta, findScrollParent, scrollDelta, stableOrder } from './scrollStable';

describe('scrollDelta', () => {
  it('is how far the anchor moved', () => {
    expect(scrollDelta(300, 372)).toBe(72);
    expect(scrollDelta(300, 250)).toBe(-50);
  });
  it('ignores sub-pixel noise, missing measurements and page-sized jumps', () => {
    expect(scrollDelta(300, 300.4)).toBe(0);
    expect(scrollDelta(null, 300)).toBe(0);
    expect(scrollDelta(undefined, 300)).toBe(0);
    expect(scrollDelta(Number.NaN, 300)).toBe(0);
    expect(scrollDelta(0, 5000)).toBe(0);
  });
  it('rounds to whole pixels', () => {
    expect(scrollDelta(10, 52.6)).toBe(43);
  });
});

describe('findScrollParent / applyScrollDelta', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });
  it('finds the nearest ancestor that scrolls vertically', () => {
    document.body.innerHTML =
      '<div id="outer" style="overflow-y:auto"><div id="mid"><div id="inner"><span id="x"></span></div></div></div>';
    const outer = document.getElementById('outer')!;
    // jsdom has no layout: pretend the outer box overflows.
    Object.defineProperty(outer, 'scrollHeight', { value: 900, configurable: true });
    Object.defineProperty(outer, 'clientHeight', { value: 400, configurable: true });
    expect(findScrollParent(document.getElementById('x'))).toBe(outer);
  });
  it('falls back to the document scroller', () => {
    document.body.innerHTML = '<div><span id="x"></span></div>';
    expect(findScrollParent(document.getElementById('x'))).toBe(document.scrollingElement ?? document.documentElement);
  });
  it('scrolls by the delta and does nothing for zero', () => {
    const el = document.createElement('div');
    const scrollBy = vi.fn();
    el.scrollBy = scrollBy as unknown as typeof el.scrollBy;
    expect(applyScrollDelta(el, 0)).toBe(false);
    expect(applyScrollDelta(el, 40)).toBe(true);
    expect(scrollBy).toHaveBeenCalledWith({ top: 40, behavior: 'instant' });
    expect(applyScrollDelta(null, 40)).toBe(false);
  });
});

describe('stableOrder', () => {
  const s = (...v: string[]) => v.map((value) => ({ value }));
  it('keeps placed items in their slots, appends new ones, drops vanished ones', () => {
    const order = ['a', 'b', 'c'];
    expect(stableOrder(s('c', 'new', 'a', 'b'), order).map((x) => x.value)).toEqual(['a', 'b', 'c', 'new']);
    expect(stableOrder(s('a', 'c'), order).map((x) => x.value)).toEqual(['a', 'c']);
  });
  it('returns the ranking untouched before an order exists', () => {
    expect(stableOrder(s('x', 'y'), null).map((v) => v.value)).toEqual(['x', 'y']);
  });
});
