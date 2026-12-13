import { act } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { $, $$, mount, setupDom, unmount } from '../ui.testkit';
import { MouthChart, type MouthChartProps } from './MouthChart';
import { ARCH_ORDER, type Dentition } from './numbering';
import { FADED_OPACITY } from './planArt';

const COUNT: Record<Dentition, number> = { permanent: 32, primary: 20, mixed: 52 };

function chart(props: Partial<MouthChartProps> = {}) {
  const onPick = vi.fn();
  const onExtend = vi.fn();
  const onRange = vi.fn();
  const onSelect = vi.fn();
  const base: MouthChartProps = {
    dentition: 'permanent',
    system: 'FDI',
    label: (f) => `Tooth ${f}`,
    onPick,
    onExtend,
    onRange,
    ...props,
  };
  const host = mount(<MouthChart {...base} />);
  return { host, onPick, onExtend, onRange, onSelect };
}
const rerender = (props: MouthChartProps) => {
  // mount() keeps the root private: unmount and mount again is enough for these tests
  unmount();
  return mount(<MouthChart {...props} />);
};

const tooth = (fdi: string) => $<SVGGElement>(`[data-fdi="${fdi}"]`)!;
const teeth = () => $$<SVGGElement>('[data-fdi]');
const focused = () => (document.activeElement as Element | null)?.getAttribute('data-fdi') ?? null;
const quad = (q: string) => $<HTMLButtonElement>(`[data-quadrant="${q}"]`)!;

const press = (el: Element, init: KeyboardEventInit) => act(() => void el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })));
const click = (el: Element, init: MouseEventInit = {}) => act(() => void el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...init })));
/** A pointer event of a kind jsdom may not have: a mouse event with the pointer's extra fields on it. */
function pointer(type: string, el: Element | Document, init: { pointerType?: string; x?: number; y?: number; button?: number } = {}) {
  const ev = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: init.x ?? 0, clientY: init.y ?? 0, button: init.button ?? 0 });
  Object.defineProperty(ev, 'pointerType', { value: init.pointerType ?? 'mouse' });
  act(() => void el.dispatchEvent(ev));
  return ev;
}

beforeAll(() => setupDom());
beforeEach(async () => {
  await i18n.changeLanguage('en');
});
afterEach(() => {
  unmount();
  vi.useRealTimers();
});

describe('MouthChart: the teeth', () => {
  it.each(['permanent', 'primary', 'mixed'] as const)('draws the %s dentition as one SVG of focusable buttons', (dentition) => {
    chart({ dentition });
    expect(teeth()).toHaveLength(COUNT[dentition]);
    expect($$('svg')).toHaveLength(1);
    for (const el of teeth()) {
      expect(el.getAttribute('role')).toBe('button');
      expect(el.getAttribute('aria-label')).toBe(`Tooth ${el.dataset.fdi}`);
      expect(el.getAttribute('aria-pressed')).toBe('false');
      expect($('[data-hit]', el)!.getAttribute('fill')).toBe('transparent');
    }
    expect($('svg')!.getAttribute('viewBox')).toMatch(/^0 0 320 \d+/);
  });

  it('keeps the patient’s right on the viewer’s left, in the language of the page and in Arabic', async () => {
    chart();
    expect($('[data-mouth-chart]')!.getAttribute('dir')).toBe('ltr');
    const x = (f: string) => Number(/translate\(([\d.]+)/.exec($('path[transform]', tooth(f))!.getAttribute('transform')!)![1]);
    expect(x('18')).toBeLessThan(x('11'));
    expect(x('11')).toBeLessThan(x('21'));
    unmount();
    await i18n.changeLanguage('ar');
    chart();
    expect($('[data-mouth-chart]')!.getAttribute('dir')).toBe('ltr');
    expect(x('18')).toBeLessThan(x('28'));
  });

  it('marks the selected teeth with aria-pressed and a thicker outline, never by colour alone', () => {
    chart({ selected: new Set(['16', '26']) });
    expect(teeth().filter((t) => t.getAttribute('aria-pressed') === 'true').map((t) => t.dataset.fdi)).toEqual(['16', '26']);
    expect($('[data-halo]', tooth('16'))).not.toBeNull();
    expect($('[data-halo]', tooth('17'))).toBeNull();
    const width = (f: string) => Number($('path[transform]:not([data-halo])', tooth(f))!.getAttribute('stroke-width'));
    expect(width('16')).toBeGreaterThan(width('17'));
  });

  it('writes the numbers in the chosen system, with the Palmer bracket around them', () => {
    chart({ system: 'Palmer' });
    expect($('text', tooth('16'))!.textContent).toBe('6');
    expect($('path.stroke-ink-3', tooth('16'))).not.toBeNull();
    unmount();
    chart({ system: 'Universal' });
    expect($('text', tooth('16'))!.textContent).toBe('3');
    expect($('path.stroke-ink-3', tooth('16'))).toBeNull();
    unmount();
    chart({ system: 'FDI' });
    expect($('text', tooth('16'))!.textContent).toBe('16');
  });

  it('names the two arches for screen readers', () => {
    chart({ groupLabels: { upper: 'Upper teeth', lower: 'Lower teeth' } });
    const groups = $$('[role="group"]');
    expect(groups.map((g) => g.getAttribute('aria-label'))).toEqual(['Upper teeth', 'Lower teeth']);
    expect($$('[data-fdi]', groups[0]!)).toHaveLength(16);
  });
});

describe('MouthChart: marks', () => {
  it('draws the symbols of findings and of the plan, the plan on top with its own dashed halo', () => {
    chart({ statusOf: (f) => (f === '16' ? ['caries'] : f === '11' ? ['missing'] : []), planOf: (f) => (f === '16' ? ['crown'] : f === '12' ? ['extraction'] : []) });
    const t16 = tooth('16');
    const found = $('[data-layer="findings"]', t16)!;
    const plan = $('[data-layer="plan"]', t16)!;
    expect($$('circle', found)).toHaveLength(1);
    expect($$('path', plan).length).toBeGreaterThan(1);
    expect($('[data-plan-halo]', plan)).not.toBeNull();
    // findings come first in the drawing, the plan after them
    expect(found.compareDocumentPosition(plan) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // a planned tooth without findings has no findings layer, and the other way round
    expect($('[data-layer="findings"]', tooth('12'))).toBeNull();
    expect($('[data-layer="plan"]', tooth('12'))).not.toBeNull();
    expect($('[data-layer="plan"]', tooth('11'))).toBeNull();
    expect($('[data-layer]', tooth('17'))).toBeNull();
    // a missing tooth is a ghost: only its dashed outline is drawn, no plain filled one
    const missing = $$('path', tooth('11')).filter((p) => p.getAttribute('transform'));
    expect(missing.some((p) => (p as unknown as SVGElement).style.strokeDasharray)).toBe(true);
    expect(tooth('11').querySelector('path.fill-surface')).toBeNull();
  });

  it('draws the findings at a third of their strength when a plan sits on top', () => {
    chart({ statusOf: (f) => (f === '16' ? ['caries'] : []), faded: true });
    expect($('[data-layer="findings"]', tooth('16'))!.getAttribute('opacity')).toBe(String(FADED_OPACITY));
    unmount();
    chart({ statusOf: (f) => (f === '16' ? ['caries'] : []) });
    expect($('[data-layer="findings"]', tooth('16'))!.getAttribute('opacity')).toBeNull();
  });

  it('shows a tick on a finished tooth and a dot on one in progress, on its outward side', () => {
    chart({ badgeOf: (f) => (f === '16' ? 'done' : f === '26' ? 'now' : undefined) });
    const done = $('[data-tooth-badge="done"]', tooth('16'))!;
    expect(done.querySelector('path')).not.toBeNull();
    expect($('[data-tooth-badge="now"]', tooth('26'))!.querySelectorAll('circle')).toHaveLength(2);
    expect($$('[data-tooth-badge]')).toHaveLength(2);
    // upper teeth: outward is up, so the tick sits above the middle of the tooth
    const y = (el: Element) => Number(/translate\([\d.-]+ ([\d.-]+)\)/.exec(el.getAttribute('transform')!)![1]);
    const crown = Number(/translate\([\d.-]+ ([\d.-]+)/.exec($('path[transform]', tooth('16'))!.getAttribute('transform')!)![1]);
    expect(y(done)).toBeLessThan(crown + 20);
  });

  it('puts the letters of a badge upright, at the page position of the anchor', () => {
    const tree = {
      findings: [{ id: 'zz', label: { en: 'Mine', ar: 'لي' }, mark: { badge: 'ABC', color: 'amber' } }],
      plan: [],
    };
    chart({ statusOf: (f) => (f === '26' ? ['zz'] : []), marks: { tree: tree as never } });
    const text = [...tooth('26').querySelectorAll('text')].find((t) => t.textContent === 'ABC')!;
    expect(text).toBeTruthy();
    expect(text.getAttribute('transform')).toBeNull();
    expect(text.parentElement!.getAttribute('transform')).toMatch(/^translate\(/);
  });
});

describe('MouthChart: picking', () => {
  it('reports a tap with the modifier keys', () => {
    const { onPick } = chart();
    click(tooth('16'));
    expect(onPick).toHaveBeenLastCalledWith('16', tooth('16'), { shift: false, ctrl: false });
    click(tooth('17'), { shiftKey: true });
    expect(onPick).toHaveBeenLastCalledWith('17', tooth('17'), { shift: true, ctrl: false });
    click(tooth('18'), { ctrlKey: true });
    expect(onPick).toHaveBeenLastCalledWith('18', tooth('18'), { shift: false, ctrl: true });
  });

  it('picks with Enter and Space', () => {
    const { onPick } = chart();
    tooth('16').focus();
    press(tooth('16'), { key: 'Enter' });
    press(tooth('16'), { key: ' ' });
    press(tooth('16'), { key: 'Enter', shiftKey: true });
    expect(onPick).toHaveBeenCalledTimes(3);
    expect(onPick).toHaveBeenLastCalledWith('16', tooth('16'), { shift: true, ctrl: false, keyboard: true });
  });
});

describe('MouthChart: the keyboard', () => {
  it('keeps one tooth in the tab order and moves it with the focus', () => {
    chart();
    expect(teeth().filter((t) => t.getAttribute('tabindex') === '0').map((t) => t.dataset.fdi)).toEqual(['18']);
    tooth('18').focus();
    press(tooth('18'), { key: 'ArrowRight' });
    expect(teeth().filter((t) => t.getAttribute('tabindex') === '0').map((t) => t.dataset.fdi)).toEqual(['17']);
  });

  it('walks along the arch in viewer order and stops at its ends', () => {
    chart();
    tooth('18').focus();
    press(tooth('18'), { key: 'ArrowLeft' });
    expect(focused()).toBe('18');
    press(tooth('18'), { key: 'ArrowRight' });
    expect(focused()).toBe('17');
    press(tooth('17'), { key: 'End' });
    expect(focused()).toBe('28');
    press(tooth('28'), { key: 'ArrowRight' });
    expect(focused()).toBe('28');
    press(tooth('28'), { key: 'ArrowLeft' });
    expect(focused()).toBe('27');
    press(tooth('27'), { key: 'Home' });
    expect(focused()).toBe('18');
  });

  it('changes between the arches with Up and Down, to the tooth nearest in position', () => {
    chart();
    tooth('18').focus();
    press(tooth('18'), { key: 'ArrowDown' });
    expect(focused()).toBe('48');
    press(tooth('48'), { key: 'ArrowDown' });
    expect(focused()).toBe('48');
    press(tooth('48'), { key: 'ArrowRight' });
    press(tooth('47'), { key: 'ArrowUp' });
    expect(focused()).toBe('17');
    press(tooth('17'), { key: 'ArrowUp' });
    expect(focused()).toBe('17');
    for (const f of ['11', '21']) {
      tooth(f).focus();
      press(tooth(f), { key: 'ArrowDown' });
      expect(focused()).toBe(f === '11' ? '41' : '31');
    }
  });

  it('goes through the inner ring of a mixed dentition on the way between the arches', () => {
    chart({ dentition: 'mixed' });
    tooth('11').focus();
    const down = ['51', '81', '41'];
    let at = '11';
    for (const next of down) {
      press(tooth(at), { key: 'ArrowDown' });
      expect(focused()).toBe(next);
      at = next;
    }
    const up = ['81', '51', '11'];
    for (const next of up) {
      press(tooth(at), { key: 'ArrowUp' });
      expect(focused()).toBe(next);
      at = next;
    }
    // the primary teeth keep their own order in the inner row
    tooth('55').focus();
    press(tooth('55'), { key: 'ArrowRight' });
    expect(focused()).toBe('54');
    expect(ARCH_ORDER.primary.upper[1]).toBe('54');
  });

  it('reports a Shift + arrow move as a range from the tooth it left to the tooth it reached', () => {
    const { onExtend } = chart();
    tooth('16').focus();
    press(tooth('16'), { key: 'ArrowRight', shiftKey: true });
    expect(onExtend).toHaveBeenLastCalledWith('16', '15');
    press(tooth('15'), { key: 'End', shiftKey: true });
    expect(onExtend).toHaveBeenLastCalledWith('15', '28');
    press(tooth('28'), { key: 'ArrowDown', shiftKey: true });
    expect(onExtend).toHaveBeenCalledTimes(2);
    press(tooth('38'), { key: 'ArrowLeft' });
    expect(onExtend).toHaveBeenCalledTimes(2);
  });

  it('draws a focus ring around the tooth when it is reached with the keyboard, not when it is tapped', () => {
    chart();
    tooth('18').focus();
    expect($('[data-focus-ring]')).toBeNull();
    press(tooth('18'), { key: 'ArrowRight' });
    expect($('[data-focus-ring]', tooth('17'))).not.toBeNull();
    expect($$('[data-focus-ring]')).toHaveLength(1);
    pointer('pointerdown', tooth('16'));
    pointer('pointerup', tooth('16'));
    tooth('16').focus();
    expect($('[data-focus-ring]')).toBeNull();
  });
});

describe('MouthChart: the quadrant buttons', () => {
  it('shows nothing unless it is asked to', () => {
    chart();
    expect($$('[data-quadrant]')).toHaveLength(0);
  });

  it.each([
    ['permanent', 'UR', ['18', '17', '16', '15', '14', '13', '12', '11']],
    ['permanent', 'LL', ['31', '32', '33', '34', '35', '36', '37', '38']],
    ['primary', 'UL', ['61', '62', '63', '64', '65']],
    ['mixed', 'LR', ['48', '47', '46', '45', '44', '43', '42', '41', '85', '84', '83', '82', '81']],
  ] as const)('selects the teeth of a quadrant (%s, %s) and shows it pressed', (dentition, q, expected) => {
    const onSelect = vi.fn();
    const props: MouthChartProps = { dentition, system: 'FDI', label: (f) => f, onPick: vi.fn(), quadrants: { onSelect } };
    mount(<MouthChart {...props} />);
    click(quad(q));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect([...onSelect.mock.calls[0]![0]].sort()).toEqual([...expected].sort());
    unmount();
    mount(<MouthChart {...props} selected={new Set(expected)} />);
    expect(quad(q).getAttribute('aria-pressed')).toBe('true');
    expect($$('[data-quadrant]').filter((b) => b.getAttribute('aria-pressed') === 'true')).toHaveLength(1);
    click(quad(q));
    expect(onSelect).toHaveBeenLastCalledWith([]);
  });

  it('is not pressed when the selection is only part of the quadrant, or more than it', () => {
    const onSelect = vi.fn();
    mount(<MouthChart dentition="permanent" system="FDI" label={(f) => f} onPick={vi.fn()} quadrants={{ onSelect }} selected={new Set(['18', '17'])} />);
    expect($$('[data-quadrant][aria-pressed="true"]')).toHaveLength(0);
    unmount();
    mount(<MouthChart dentition="permanent" system="FDI" label={(f) => f} onPick={vi.fn()} quadrants={{ onSelect }} selected={new Set(['18', '17', '16', '15', '14', '13', '12', '11', '21'])} />);
    expect($$('[data-quadrant][aria-pressed="true"]')).toHaveLength(0);
  });

  it('names the quadrants in the language of the page, and puts the patient’s right on the viewer’s left', async () => {
    const props: MouthChartProps = { dentition: 'permanent', system: 'FDI', label: (f) => f, onPick: vi.fn(), quadrants: { onSelect: vi.fn() } };
    mount(<MouthChart {...props} />);
    expect(['UR', 'UL', 'LR', 'LL'].map((q) => quad(q).textContent)).toEqual(['Upper right', 'Upper left', 'Lower right', 'Lower left']);
    expect(quad('UR').style.right).not.toBe('');
    expect(quad('UL').style.left).not.toBe('');
    expect(quad('LR').style.top).not.toBe('');
    expect(quad('UR').style.bottom).not.toBe('');
    unmount();
    await i18n.changeLanguage('ar');
    mount(<MouthChart {...props} />);
    expect(['UR', 'UL', 'LR', 'LL'].map((q) => quad(q).textContent)).toEqual(['العلوي الأيمن', 'العلوي الأيسر', 'السفلي الأيمن', 'السفلي الأيسر']);
    expect($('[data-mouth-chart]')!.getAttribute('dir')).toBe('ltr');
    expect(quad('UR').className).toContain('min-h-11');
  });
});

describe('MouthChart: dragging and sliding', () => {
  it('selects the teeth a mouse drag passes over, live, and reports them on release', () => {
    const { onRange, onPick } = chart();
    pointer('pointerdown', tooth('16'));
    pointer('pointermove', tooth('15'));
    pointer('pointermove', tooth('14'));
    // highlighted while the button is down, nothing reported yet
    expect($('[data-halo]', tooth('15'))).not.toBeNull();
    expect($('[data-halo]', tooth('13'))).toBeNull();
    expect(tooth('15').getAttribute('aria-pressed')).toBe('false');
    expect(onRange).not.toHaveBeenCalled();
    pointer('pointerup', tooth('14'));
    expect(onRange).toHaveBeenCalledTimes(1);
    expect(onRange).toHaveBeenCalledWith(['16', '15', '14']);
    expect($('[data-halo]', tooth('15'))).toBeNull();
    // the click after a drag does not also pick a tooth
    click(tooth('14'));
    expect(onPick).not.toHaveBeenCalled();
  });

  it('fills the gap when the pointer skips teeth along a row, and follows the pointer across the arch', () => {
    const { onRange } = chart();
    pointer('pointerdown', tooth('16'));
    pointer('pointermove', tooth('13'));
    pointer('pointerup', tooth('13'));
    expect(onRange).toHaveBeenLastCalledWith(['16', '15', '14', '13']);
    pointer('pointerdown', tooth('11'));
    pointer('pointermove', tooth('41'));
    pointer('pointerup', tooth('41'));
    expect(onRange).toHaveBeenLastCalledWith(['11', '41']);
  });

  it('treats a press and release on one tooth as a plain click', () => {
    const { onRange, onPick } = chart();
    pointer('pointerdown', tooth('16'));
    pointer('pointerup', tooth('16'));
    click(tooth('16'));
    expect(onRange).not.toHaveBeenCalled();
    expect(onPick).toHaveBeenCalledTimes(1);
  });

  it('ignores the right mouse button, and stops listening after the release', () => {
    const { onRange } = chart();
    pointer('pointerdown', tooth('16'), { button: 2 });
    pointer('pointermove', tooth('15'));
    pointer('pointerup', tooth('15'));
    expect(onRange).not.toHaveBeenCalled();
    pointer('pointerdown', tooth('16'));
    pointer('pointermove', tooth('15'));
    pointer('pointerup', tooth('15'));
    pointer('pointermove', tooth('14'));
    pointer('pointerup', tooth('14'));
    expect(onRange).toHaveBeenCalledTimes(1);
  });

  it('only sees teeth of its own chart', () => {
    const { onRange } = chart();
    const outside = document.createElement('div');
    outside.setAttribute('data-fdi', '99');
    document.body.appendChild(outside);
    pointer('pointerdown', tooth('16'));
    pointer('pointermove', outside);
    pointer('pointerup', outside);
    outside.remove();
    expect(onRange).not.toHaveBeenCalled();
  });

  describe('on a touch screen', () => {
    const vibrate = vi.fn();
    beforeEach(() => {
      vi.useFakeTimers();
      vibrate.mockClear();
      Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true });
    });
    afterEach(() => {
      Reflect.deleteProperty(navigator, 'vibrate');
    });
    const hold = (ms = 400) => act(() => void vi.advanceTimersByTime(ms));
    const touchmove = () => {
      const ev = new Event('touchmove', { bubbles: true, cancelable: true });
      act(() => void tooth('15').dispatchEvent(ev));
      return ev;
    };

    it('starts slide select after a press and hold without moving, then selects what the finger slides over', () => {
      const { onRange } = chart();
      pointer('pointerdown', tooth('16'), { pointerType: 'touch', x: 100, y: 100 });
      expect(touchmove().defaultPrevented).toBe(false);
      hold();
      expect(vibrate).toHaveBeenCalledWith(10);
      expect($('[data-halo]', tooth('16'))).not.toBeNull();
      // the page must not scroll under the finger any more
      expect(touchmove().defaultPrevented).toBe(true);
      pointer('pointermove', tooth('15'), { pointerType: 'touch', x: 103, y: 101 });
      pointer('pointermove', tooth('14'), { pointerType: 'touch', x: 106, y: 101 });
      pointer('pointerup', tooth('14'), { pointerType: 'touch' });
      expect(onRange).toHaveBeenCalledWith(['16', '15', '14']);
      expect(touchmove().defaultPrevented).toBe(false);
    });

    it('lets a plain swipe scroll: moving before the hold ends cancels it', () => {
      const { onRange } = chart();
      pointer('pointerdown', tooth('16'), { pointerType: 'touch', x: 100, y: 100 });
      pointer('pointermove', tooth('16'), { pointerType: 'touch', x: 100, y: 120 });
      hold();
      expect(vibrate).not.toHaveBeenCalled();
      expect(touchmove().defaultPrevented).toBe(false);
      pointer('pointermove', tooth('15'), { pointerType: 'touch', x: 100, y: 140 });
      pointer('pointerup', tooth('15'), { pointerType: 'touch' });
      expect(onRange).not.toHaveBeenCalled();
    });

    it('forgives a finger that wobbles a few pixels while it holds', () => {
      const { onRange } = chart();
      pointer('pointerdown', tooth('16'), { pointerType: 'touch', x: 100, y: 100 });
      pointer('pointermove', tooth('16'), { pointerType: 'touch', x: 104, y: 103 });
      hold();
      expect(vibrate).toHaveBeenCalledTimes(1);
      pointer('pointermove', tooth('15'), { pointerType: 'touch', x: 110, y: 100 });
      pointer('pointerup', tooth('15'), { pointerType: 'touch' });
      expect(onRange).toHaveBeenCalledWith(['16', '15']);
    });

    it('does not start sliding when the finger lifts before the hold ends, and a tap still picks', () => {
      const { onRange, onPick } = chart();
      pointer('pointerdown', tooth('16'), { pointerType: 'touch', x: 100, y: 100 });
      hold(200);
      pointer('pointerup', tooth('16'), { pointerType: 'touch' });
      hold(400);
      click(tooth('16'));
      expect(vibrate).not.toHaveBeenCalled();
      expect(onRange).not.toHaveBeenCalled();
      expect(onPick).toHaveBeenCalledTimes(1);
    });

    it('does nothing for a hold that never slides onto another tooth', () => {
      const { onRange } = chart();
      pointer('pointerdown', tooth('16'), { pointerType: 'touch', x: 100, y: 100 });
      hold();
      pointer('pointerup', tooth('16'), { pointerType: 'touch' });
      expect(onRange).not.toHaveBeenCalled();
      expect($('[data-halo]')).toBeNull();
    });
  });
});

describe('MouthChart: a re-render', () => {
  it('follows a new selection and a new dentition', () => {
    const props: MouthChartProps = { dentition: 'permanent', system: 'FDI', label: (f) => f, onPick: vi.fn(), selected: new Set(['16']) };
    rerender(props);
    expect(tooth('16').getAttribute('aria-pressed')).toBe('true');
    rerender({ ...props, dentition: 'mixed', selected: new Set(['55']) });
    expect(teeth()).toHaveLength(52);
    expect(tooth('55').getAttribute('aria-pressed')).toBe('true');
    expect(tooth('16').getAttribute('aria-pressed')).toBe('false');
  });
});
