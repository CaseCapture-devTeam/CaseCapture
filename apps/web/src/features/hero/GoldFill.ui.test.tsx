import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ProgressBar } from './ProgressBar';
import { ProgressRing } from './ProgressRing';
import { chooseMotion } from '@/features/motion/testkit';

/** The gold fill of the ring and the bar: reward gold with a glow, a tip, ONE sweep (again on each rise), still under reduced motion. */

const css = readFileSync(join(__dirname, '../../styles/index.css'), 'utf8').replace(/\r\n/g, '\n');
const rule = (selector: string): string => {
  const start = css.indexOf(`${selector} {`);
  expect(start, selector).toBeGreaterThan(-1);
  return css.slice(start, css.indexOf('\n}', start) + 2);
};

const realMatchMedia = window.matchMedia;
const mockMedia = (reduced: boolean) => {
  // "reduced" here means Motion set to Off (a phone that merely asks for less motion gets the gentle mode, which still moves)
  chooseMotion(reduced ? 'off' : 'auto');
  window.matchMedia = ((q: string) => ({
    matches: false,
    media: q,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as never;
};

let root: Root | null = null;
let host: HTMLElement | null = null;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => mockMedia(false));
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = null;
  window.matchMedia = realMatchMedia;
});
async function show(ui: React.ReactNode) {
  if (!root) {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  }
  await act(async () => root!.render(ui));
  await act(async () => new Promise((r) => setTimeout(r, 40)));
}
const $ = (id: string) => host!.querySelector<SVGElement | HTMLElement>(`[data-testid="${id}"]`);

describe('the ring', () => {
  it('has a gold fill (the reward token, not white) with a glow, a brighter tip and one sweep', async () => {
    await show(<ProgressRing value={12} max={25} label="x" />);
    const fill = $('reward-ring-fill')!;
    expect(fill.getAttribute('class')).toContain('stroke-reward');
    expect(fill.getAttribute('class')).toContain('gold-ring'); // the glow
    expect(fill.getAttribute('class')).not.toContain('stroke-white');
    expect($('reward-ring-tip')).not.toBeNull();
    expect($('reward-ring-sweep')).not.toBeNull();
    // The track stays the faint white one.
    expect(host!.querySelector('circle')!.getAttribute('class')).toContain('stroke-white/25');
  });

  it('the tip sits at the leading end: turned by the filled share of the circle', async () => {
    await show(<ProgressRing value={1} max={4} label="x" />);
    expect(($('reward-ring-tip') as unknown as SVGElement).style.transform).toBe('rotate(90deg)');
  });

  it('the sweep plays once on first show and again each time the value goes up, not when it stays or goes down', async () => {
    await show(<ProgressRing value={5} max={25} label="x" />);
    const first = $('reward-ring-sweep');
    expect(first).not.toBeNull();
    await show(<ProgressRing value={5} max={25} label="x" />);
    expect($('reward-ring-sweep')).toBe(first); // same value: the same element, no replay
    await show(<ProgressRing value={6} max={25} label="x" />);
    const second = $('reward-ring-sweep');
    expect(second).not.toBe(first); // a rise: a new element, so its one-shot animation plays again
    await show(<ProgressRing value={4} max={25} label="x" />);
    expect($('reward-ring-sweep')).toBe(second); // a fall does not replay
  });

  it('the sweep runs along the filled arc only (it starts before the arc and stops at its end)', async () => {
    await show(<ProgressRing value={10} max={20} label="x" size={64} stroke={6} />);
    const sweep = $('reward-ring-sweep') as unknown as SVGElement;
    const c = 2 * Math.PI * 29;
    const dash = Number(sweep.style.getPropertyValue('--sweep-from'));
    const to = Number(sweep.style.getPropertyValue('--sweep-to'));
    expect(dash).toBeGreaterThan(0);
    expect(dash).toBeLessThan(c / 2);
    expect(-to + dash).toBeCloseTo(c / 2, 1); // the dash's leading edge ends exactly where the fill ends
  });

  it('almost there (amber) is the same gold and also breathes; the white tone does not', async () => {
    await show(<ProgressRing value={23} max={25} label="x" tone="amber" />);
    expect($('reward-ring-fill')!.getAttribute('class')).toContain('stroke-reward');
    expect($('reward-ring-fill')!.getAttribute('class')).toContain('gold-ring-breathe');
    await show(<ProgressRing value={23} max={25} label="x" tone="white" />);
    expect($('reward-ring-fill')!.getAttribute('class')).not.toContain('gold-ring-breathe');
    expect($('reward-ring')!.getAttribute('data-tone')).toBe('white');
  });

  it('nothing is filled for an empty ring: no fill, no tip, no sweep', async () => {
    await show(<ProgressRing value={0} max={25} label="x" />);
    expect($('reward-ring-tip')).toBeNull();
    expect($('reward-ring-sweep')).toBeNull();
  });

  it('Motion Off: no sweep, drawn at its value at once, and the glow and tip stay', async () => {
    mockMedia(true);
    await show(<ProgressRing value={12} max={25} label="x" />);
    expect($('reward-ring-sweep')).toBeNull();
    const fill = $('reward-ring-fill')!;
    expect(fill.getAttribute('class')).toContain('gold-ring');
    expect(fill.getAttribute('class')).toContain('motion-reduce:transition-none');
    const c = 2 * Math.PI * 29;
    expect(Number(fill.getAttribute('stroke-dashoffset'))).toBeCloseTo(c * (1 - 12 / 25), 1);
    expect($('reward-ring-tip')).not.toBeNull();
  });
});

describe('the bar', () => {
  it('has a gold fill with a glow, a brighter tip at its end and one sweep', async () => {
    await show(<ProgressBar value={12} max={25} />);
    const fill = $('reward-bar-fill')!;
    expect(fill.className).toContain('gold-fill');
    expect(fill.className).toContain('start-0');
    expect($('reward-bar-tip')!.className).toContain('gold-tip');
    expect($('reward-bar-sweep')!.className).toContain('gold-sweep');
  });

  it('the sweep replays on a rise only', async () => {
    await show(<ProgressBar value={12} max={25} />);
    const first = $('reward-bar-sweep');
    await show(<ProgressBar value={12} max={25} />);
    expect($('reward-bar-sweep')).toBe(first);
    await show(<ProgressBar value={13} max={25} />);
    expect($('reward-bar-sweep')).not.toBe(first);
    expect($('reward-bar-count')!.textContent).toBe('13/25');
  });

  it('almost there breathes; the white tone does not; an empty bar has no fill at all', async () => {
    await show(<ProgressBar value={24} max={25} tone="amber" />);
    expect($('reward-bar-fill')!.className).toContain('gold-fill-breathe');
    await show(<ProgressBar value={24} max={25} />);
    expect($('reward-bar-fill')!.className).not.toContain('gold-fill-breathe');
    await show(<ProgressBar value={0} max={25} />);
    expect($('reward-bar-fill')).toBeNull();
  });

  it('Motion Off: no sweep and no breathing from the component, the fill is at its width at once and the glow stays', async () => {
    mockMedia(true);
    await show(<ProgressBar value={12} max={25} tone="amber" />);
    expect($('reward-bar-sweep')).toBeNull();
    expect(($('reward-bar-fill') as HTMLElement).style.width).toBe('48%');
    expect($('reward-bar-fill')!.className).toContain('gold-fill');
    expect($('reward-bar-fill')!.className).toContain('motion-reduce:transition-none');
  });
});

describe('the stylesheet', () => {
  it('draws the fill only from tokens: the reward amber, its glow and its brighter tip (no colour written out)', () => {
    for (const sel of ['.gold-fill', '.gold-tip', '.gold-ring', '.gold-ring-tip', '.gold-ring-sweep']) {
      const block = rule(sel);
      expect(block, sel).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(block, sel).not.toMatch(/\brgb\(/);
    }
    expect(rule('.gold-fill')).toContain('var(--reward)');
    expect(rule('.gold-fill')).toContain('var(--reward-glow)');
    expect(rule('.gold-tip')).toContain('var(--reward-tip)');
    // The tokens exist, and the tip follows the (light or dark) amber.
    expect(css).toMatch(/--reward-tip:\s*color-mix\(in srgb, var\(--reward\)/);
  });

  it('with Motion Off the sweep and the breathing are gone and nothing is animated; gentle motion keeps them, slower', () => {
    const start = css.indexOf("html[data-motion='off'] .gold-fill-breathe");
    expect(start).toBeGreaterThan(-1);
    const block = css.slice(start, css.indexOf("html[data-motion='off'] .hero-glow::before", start));
    expect(block).toMatch(/\.gold-fill-breathe,\s*html\[data-motion='off'\] \.gold-ring-breathe\s*{\s*animation:\s*none/);
    expect(block).toMatch(/\.gold-sweep,\s*html\[data-motion='off'\] \.gold-ring-sweep\s*{\s*display:\s*none/);
    expect(css).not.toMatch(/@media \(prefers-reduced-motion/);
  });

  it('a phone that asks for less motion (Auto = gentle) still plays the sweep', async () => {
    chooseMotion('auto');
    window.matchMedia = ((q: string) => ({ matches: /prefers-reduced-motion/.test(q), media: q, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false })) as never;
    await show(<ProgressRing value={12} max={25} label="x" />);
    expect($('reward-ring-sweep')).not.toBeNull();
  });

  it('the sweep plays once (not forever), the breathing a few times only', () => {
    expect(rule('.gold-sweep::after')).toMatch(/animation:\s*gold-sweep calc\(0\.9s \* var\(--mk, 1\)\) ease-out 0\.55s 1 both/);
    expect(rule('.gold-ring-sweep')).toMatch(/animation:\s*gold-ring-sweep calc\(0\.9s \* var\(--mk, 1\)\) ease-out 0\.55s 1 both/);
    expect(rule('.gold-fill-breathe')).toMatch(/animation:\s*gold-breathe calc\(2\.4s \* var\(--mk, 1\)\) ease-in-out 4;/);
    expect(css).not.toMatch(/gold-[a-z-]+[^;{]*infinite/);
  });

  it('mirrors in right-to-left: the tip and the sweep use logical positions and the sweep runs the other way', () => {
    expect(rule('.gold-tip')).toContain('inset-inline-end: 0');
    expect(rule('.gold-sweep::after')).toContain('inset-inline-start: 0');
    expect(css).toContain("[dir='rtl'] .gold-sweep::after");
    expect(css).toContain('@keyframes gold-sweep-rtl');
  });
});
