import { describe, expect, it } from 'vitest';
import { startWheelScrollX, wheelStep, wheelTarget } from './wheelScrollX';

const box = (over: Partial<{ scrollLeft: number; scrollWidth: number; clientWidth: number }> = {}) => ({ scrollLeft: 0, scrollWidth: 1000, clientWidth: 400, ...over });

describe('wheelStep', () => {
  it('turns an up-and-down wheel into a sideways move', () => {
    expect(wheelStep(box(), { deltaX: 0, deltaY: 100, deltaMode: 0 })).toBe(100);
    expect(wheelStep(box({ scrollLeft: 300 }), { deltaX: 0, deltaY: -60, deltaMode: 0 })).toBe(-60);
  });
  it('lets the page have the wheel at the ends and for sideways turns', () => {
    expect(wheelStep(box({ scrollLeft: 600 }), { deltaX: 0, deltaY: 100, deltaMode: 0 })).toBe(0);
    expect(wheelStep(box(), { deltaX: 0, deltaY: -100, deltaMode: 0 })).toBe(0);
    expect(wheelStep(box(), { deltaX: 80, deltaY: 10, deltaMode: 0 })).toBe(0);
  });
  it('reads a right-to-left row (negative positions) from its start', () => {
    expect(wheelStep(box({ scrollLeft: -200 }), { deltaX: 0, deltaY: 50, deltaMode: 0 })).toBe(50);
    expect(wheelStep(box({ scrollLeft: -600 }), { deltaX: 0, deltaY: 50, deltaMode: 0 })).toBe(0);
  });
  it('counts a line-mode wheel in lines', () => {
    expect(wheelStep(box(), { deltaX: 0, deltaY: 3, deltaMode: 1 })).toBe(96);
  });
});

describe('the page listener', () => {
  it('moves a hidden-scrollbar row sideways and leaves other places alone', () => {
    const row = document.createElement('div');
    row.className = 'no-scrollbar';
    const kid = document.createElement('button');
    row.appendChild(kid);
    document.body.appendChild(row);
    Object.defineProperty(row, 'scrollWidth', { value: 1000 });
    Object.defineProperty(row, 'clientWidth', { value: 400 });
    Object.defineProperty(row, 'scrollHeight', { value: 50 });
    Object.defineProperty(row, 'clientHeight', { value: 50 });
    let moved = 0;
    row.scrollBy = ((o: ScrollToOptions) => { moved += o.left ?? 0; }) as never;
    expect(wheelTarget(kid)).toBe(row);
    const stop = startWheelScrollX();
    const ev = new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true });
    kid.dispatchEvent(ev);
    expect(moved).toBe(120);
    expect(ev.defaultPrevented).toBe(true);
    const plain = document.createElement('div');
    document.body.appendChild(plain);
    const ev2 = new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true });
    plain.dispatchEvent(ev2);
    expect(ev2.defaultPrevented).toBe(false);
    stop();
    row.remove();
    plain.remove();
  });
});
