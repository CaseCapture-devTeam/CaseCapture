import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setPrefChangeHandler } from '@/features/prefs/changes';
import {
  GENTLE_MAX_SLIDE_PX,
  GENTLE_MAX_ZOOM,
  MOTION_AT_KEY,
  MOTION_KEY,
  applyMotion,
  getMotionMode,
  getMotionSetting,
  initMotion,
  motionChosenAt,
  motionRules,
  resolveMotion,
  scrollBehavior,
  setMotionAccountActive,
  setMotionSetting,
  useMotionMode,
  useMotionSetting,
} from './motion';
import { chooseMotion, osReducedMotionMedia } from './testkit';

const SRC = resolve(__dirname, '../..');
const read = (file: string) => readFileSync(join(SRC, file), 'utf8').replace(/\r\n/g, '\n');
const realMatchMedia = window.matchMedia;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  localStorage.clear();
  setMotionAccountActive(true);
  chooseMotion('auto');
  window.matchMedia = osReducedMotionMedia(false);
});
afterEach(() => {
  window.matchMedia = realMatchMedia;
  setPrefChangeHandler(null);
  setMotionAccountActive(true);
  chooseMotion('auto');
});

describe('which mode a setting gives', () => {
  it('Auto is gentle when the phone asks for less motion, else full', () => {
    expect(resolveMotion('auto', true)).toBe('gentle');
    expect(resolveMotion('auto', false)).toBe('full');
  });

  it('a setting the person chose beats what the phone says, both ways', () => {
    for (const os of [true, false]) {
      expect(resolveMotion('full', os)).toBe('full');
      expect(resolveMotion('gentle', os)).toBe('gentle');
      expect(resolveMotion('off', os)).toBe('off');
    }
  });

  it('the live mode reads the phone fresh each time and the stored setting', () => {
    expect(getMotionMode()).toBe('full');
    window.matchMedia = osReducedMotionMedia(true);
    expect(getMotionMode()).toBe('gentle'); // a phone with battery saver: the app still moves
    chooseMotion('off');
    expect(getMotionMode()).toBe('off');
    chooseMotion('full');
    expect(getMotionMode()).toBe('full'); // the person said Full, the phone does not decide
  });

  it('pages for signed-out visitors ignore a saved choice and run on Auto', () => {
    chooseMotion('off');
    setMotionAccountActive(false);
    expect(getMotionMode()).toBe('full');
    window.matchMedia = osReducedMotionMedia(true);
    applyMotion();
    expect(getMotionMode()).toBe('gentle'); // gentle on a phone that asks for less
    expect(document.documentElement.getAttribute('data-motion')).toBe('gentle');
    setMotionAccountActive(true);
    expect(getMotionMode()).toBe('off');
    expect(document.documentElement.getAttribute('data-motion')).toBe('off');
  });

  it('without matchMedia (old browsers) the phone counts as "no preference"', () => {
    window.matchMedia = undefined as never;
    expect(getMotionMode()).toBe('full');
  });
});

describe('the setting', () => {
  it('is saved on the device, stamped, written on <html>, and announced to the account', () => {
    const changed = vi.fn();
    setPrefChangeHandler(changed);
    setMotionSetting('gentle');
    expect(getMotionSetting()).toBe('gentle');
    expect(localStorage.getItem(MOTION_KEY)).toBe('gentle');
    expect(motionChosenAt()).toBeGreaterThan(0);
    expect(document.documentElement.getAttribute('data-motion')).toBe('gentle');
    expect(changed).toHaveBeenCalledWith('motionMode');
  });

  it('a value from the account is not stamped and not sent back', () => {
    const changed = vi.fn();
    setPrefChangeHandler(changed);
    setMotionSetting('off', { fromAccount: true });
    expect(localStorage.getItem(MOTION_KEY)).toBe('off');
    expect(localStorage.getItem(MOTION_AT_KEY)).toBeNull();
    expect(motionChosenAt()).toBeNull();
    expect(changed).not.toHaveBeenCalled();
  });

  it('refuses anything that is not a setting', () => {
    setMotionSetting('full', { fromAccount: true });
    setMotionSetting('reduced' as never);
    setMotionSetting(undefined as never);
    expect(getMotionSetting()).toBe('full');
  });

  it('starts from what the device saved, and follows another tab', () => {
    localStorage.setItem(MOTION_KEY, 'off');
    initMotion();
    expect(getMotionSetting()).toBe('off');
    expect(document.documentElement.getAttribute('data-motion')).toBe('off');
    localStorage.setItem(MOTION_KEY, 'full');
    window.dispatchEvent(new StorageEvent('storage', { key: MOTION_KEY, newValue: 'full' }));
    expect(getMotionSetting()).toBe('full');
    expect(document.documentElement.getAttribute('data-motion')).toBe('full');
    localStorage.setItem(MOTION_KEY, 'nonsense');
    window.dispatchEvent(new StorageEvent('storage', { key: MOTION_KEY, newValue: 'nonsense' }));
    expect(getMotionSetting()).toBe('auto');
  });

  it('a blocked storage does not break choosing (the choice counts until the page closes)', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => setMotionSetting('gentle')).not.toThrow();
    expect(getMotionSetting()).toBe('gentle');
    spy.mockRestore();
  });

  it('the data-motion attribute follows the phone while the setting is Auto', () => {
    applyMotion();
    expect(document.documentElement.getAttribute('data-motion')).toBe('full');
    window.matchMedia = osReducedMotionMedia(true);
    applyMotion();
    expect(document.documentElement.getAttribute('data-motion')).toBe('gentle');
  });
});

describe('what each mode allows', () => {
  it('full is as designed', () => {
    const m = motionRules('full');
    expect([m.d(0.2), m.ms(160), m.y(24), m.s(0.85), m.factor]).toEqual([0.2, 160, 24, 0.85, 1]);
  });

  it('gentle is 1.6 times slower, never slides more than 12 px, never zooms more than 4 percent', () => {
    const m = motionRules('gentle');
    expect(m.d(0.2)).toBeCloseTo(0.32);
    expect(m.ms(160)).toBeCloseTo(256);
    expect(m.y(24)).toBe(GENTLE_MAX_SLIDE_PX);
    expect(m.y(-50)).toBe(-GENTLE_MAX_SLIDE_PX);
    expect(m.y(6)).toBe(6);
    expect(m.s(0.85)).toBeCloseTo(1 - GENTLE_MAX_ZOOM);
    expect(m.s(1.4)).toBeCloseTo(1 + GENTLE_MAX_ZOOM);
    expect(m.s(0.98)).toBe(0.98);
    expect(m.gentle && !m.off && !m.full).toBe(true);
  });

  it('off stands still: no time, no distance, no zoom', () => {
    const m = motionRules('off');
    expect([m.d(0.2), m.ms(160), m.y(24), m.s(0.85)]).toEqual([0, 0, 0, 1]);
    expect(m.off).toBe(true);
  });

  it('a glide of the page is plain only when Off', () => {
    expect(scrollBehavior()).toBe('smooth');
    window.matchMedia = osReducedMotionMedia(true);
    expect(scrollBehavior()).toBe('smooth');
    chooseMotion('off');
    expect(scrollBehavior()).toBe('auto');
  });
});

describe('the hooks', () => {
  let root: Root | null = null;
  let host: HTMLElement | null = null;
  afterEach(() => {
    act(() => root?.unmount());
    host?.remove();
    root = host = null;
  });

  function Probe() {
    const m = useMotionMode();
    const [setting] = useMotionSetting();
    return <output data-testid="probe">{`${m.mode}/${setting}`}</output>;
  }
  const text = () => host!.querySelector('[data-testid="probe"]')!.textContent;
  const mount = () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(<Probe />));
  };

  it('re-renders when the setting changes', () => {
    mount();
    expect(text()).toBe('full/auto');
    act(() => setMotionSetting('gentle'));
    expect(text()).toBe('gentle/gentle');
    act(() => setMotionSetting('off'));
    expect(text()).toBe('off/off');
  });

  it('re-renders when the phone changes its answer (battery saver switched on while the app is open)', () => {
    let on: (() => void) | null = null;
    let reduce = false;
    window.matchMedia = ((q: string) => ({
      matches: reduce && /prefers-reduced-motion/.test(q),
      media: q,
      addEventListener: (_: string, fn: () => void) => void (on = fn),
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    })) as never;
    mount();
    expect(text()).toBe('full/auto');
    reduce = true;
    act(() => on?.());
    expect(text()).toBe('gentle/auto');
  });
});

/* ------------------------------ the style sheet ------------------------------ */

describe('the style sheet follows data-motion, never the phone', () => {
  const css = read('styles/index.css') + '\n' + read('styles/forms.css');

  it('has no rule that reads the phone\'s own "reduce motion" answer', () => {
    expect(css).not.toMatch(/@media[^{]*prefers-reduced-motion/);
  });

  it('only Off kills animations and transitions (1 ms), and only Off stops scroll gliding', () => {
    const at = css.indexOf("html[data-motion='off'] *,");
    expect(at).toBeGreaterThan(-1);
    const rule = css.slice(at, css.indexOf('}', at) + 1);
    expect(rule).toMatch(/animation-duration: 1ms !important/);
    expect(rule).toMatch(/transition-duration: 1ms !important/);
    expect(rule).toMatch(/scroll-behavior: auto !important/);
    // no other rule of the sheet sets a 1 ms duration
    expect(css.match(/1ms !important/g)!.length).toBe(2);
    expect(css).not.toMatch(/html\[data-motion='gentle'\] \*/);
  });

  it('gentle slows keyframe animations 1.6 times through --mk, and nothing else changes in full', () => {
    expect(css).toMatch(/html \{\s*--mk: 1;\s*\}/);
    expect(css).toMatch(/html\[data-motion='gentle'\] \{\s*--mk: 1\.6;\s*\}/);
    // every animation shorthand with a plain duration is multiplied by --mk
    const plain = [...css.matchAll(/animation:\s*[\w-]+\s+(\d*\.?\d+m?s)\b/g)].map((m) => m[0]);
    const off = css.slice(css.indexOf("html[data-motion='off']"));
    for (const decl of plain) {
      // the only plain ones are in the Off rules (a still version or "none")
      expect(off.includes(decl), decl).toBe(true);
    }
    expect(css.match(/\* var\(--mk, 1\)/g)!.length).toBeGreaterThanOrEqual(20);
  });

  it('gentle slows Tailwind\'s transitions too', () => {
    expect(css).toMatch(/html\[data-motion='gentle'\] \{\s*--default-transition-duration: 240ms;/);
    for (const [d, ms] of [[150, 240], [200, 320], [300, 480], [500, 800]]) {
      expect(css).toContain(`html[data-motion='gentle'] .duration-${d} { transition-duration: ${ms}ms; }`);
    }
  });

  it('gentle replaces the big movements: reveal rises 8 px, the nudge 10 px, the spark and pulse barely scale, the tick pops 4 percent', () => {
    const gentle = css.slice(css.indexOf('GENTLE MOTION (html[data-motion'));
    expect(gentle).toMatch(/\.reveal \{ transform: translateY\(8px\); \}/);
    // every translate and scale in the gentle keyframes is inside the limits
    const frames = [...gentle.matchAll(/@keyframes ([\w-]+) \{([\s\S]*?)\n\}/g)];
    expect(frames.length).toBeGreaterThanOrEqual(4);
    for (const [, name, body] of frames) {
      for (const m of body!.matchAll(/translate[XY]?\((-?[\d.]+)px/g)) expect(Math.abs(Number(m[1])), `${name} slide`).toBeLessThanOrEqual(GENTLE_MAX_SLIDE_PX);
      for (const m of body!.matchAll(/scale\(([\d.]+)\)/g)) expect(Math.abs(Number(m[1]) - 1), `${name} zoom`).toBeLessThanOrEqual(GENTLE_MAX_ZOOM + 1e-9);
    }
    for (const sel of ['.share-nudge', '.hero-spark', '.hero-pulse', '.fold-pop']) expect(gentle).toContain(`html[data-motion='gentle'] ${sel} { animation-name:`);
  });

  it('the "move gently" class (cue-gentle) keeps working: gentle gives it 1.6 times its own duration', () => {
    expect(css).toMatch(/html\[data-motion='gentle'\] \.cue-gentle,[\s\S]*?animation-duration: calc\(var\(--cue-d, 2\.5s\) \* 1\.6\) !important/);
  });

  it('Tailwind motion-reduce: means Off and motion-safe: means not Off', () => {
    expect(css).toContain("@custom-variant motion-reduce (&:where(html[data-motion='off'] *));");
    expect(css).toContain("@custom-variant motion-safe (&:where(html:not([data-motion='off']) *));");
  });
});

/* ------------------------------ the guard that keeps it from coming back ------------------------------ */

describe('nothing in the app asks the phone for "reduce motion" on its own', () => {
  /** Files that may say it: the policy itself, and the static documents that cannot read the app's setting (they use the media query, gentle by default). */
  const ALLOWED = new Set([
    'features/motion/motion.ts',
    'features/export/html/buildCaseHtml.ts',
    'features/patientPage/template.ts',
    'features/share/howGlyph.ts',
    'features/specialties/widgets/teeth/mouthMap.ts',
    // the move screen of a test address: drawn before the app (and its setting) exists, so it uses the media query and keeps turning, only slower
    'app/moveView.ts',
    // removed by the branch that takes the update banner out
  ]);
  const files: string[] = [];
  (function walk(dir: string) {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(name) && !/\.test\.|\.testkit\.|testkit\.tsx?$/.test(name)) files.push(full);
    }
  })(SRC);

  it('no source file but the policy and the static documents reads prefers-reduced-motion, useReducedMotion or reducedMotion', () => {
    const offenders = files
      .map((f) => relative(SRC, f).split(sep).join('/'))
      .filter((f) => !ALLOWED.has(f))
      .filter((f) => /prefers-reduced-motion|useReducedMotion|reducedMotion=["'{](?!never)/.test(readFileSync(join(SRC, f), 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('the old helper of the home page is gone', () => {
    expect(files.some((f) => f.endsWith(`home${sep}useReducedMotion.ts`))).toBe(false);
  });
});

describe('the development-only address switch', () => {
  afterEach(() => {
    window.history.replaceState(null, '', '/');
    initMotion();
  });

  it('?motion=off forces a mode for the page load (dev builds only), even for a signed-out visitor, and a wrong value does nothing', () => {
    setMotionAccountActive(false);
    window.history.replaceState(null, '', '/?motion=off');
    initMotion();
    expect(getMotionMode()).toBe('off');
    expect(document.documentElement.getAttribute('data-motion')).toBe('off');
    window.history.replaceState(null, '', '/?motion=gentle');
    initMotion();
    expect(getMotionMode()).toBe('gentle');
    window.history.replaceState(null, '', '/?motion=wild');
    initMotion();
    expect(getMotionMode()).toBe('full');
  });
});
