import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildPreviewContext } from '../context';
import { deckLabels } from '../labels';
import { deckFixture } from '../verify/fixtures';
import { buildInteractiveHtml } from './index';

vi.setConfig({ testTimeout: 60000 });

async function pageHtml(lang: 'en' | 'ar') {
  const f = deckFixture({ lang });
  const ctx = buildPreviewContext(f.c, f.sp, f.photos);
  ctx.photos = f.ctx.photos;
  ctx.brand = f.ctx.brand;
  ctx.assets = f.ctx.assets;
  ctx.watermark = f.ctx.watermark;
  return buildInteractiveHtml(ctx);
}

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html');
const attrs = (el: Element) => [el.getAttribute('title'), el.getAttribute('aria-label')];

describe.each(['en', 'ar'] as const)('the photo viewer of the web page (%s)', (lang) => {
  const words = deckLabels(lang).web.lightbox;
  let html = '';
  beforeAll(async () => {
    html = await pageHtml(lang);
  });

  it('has the pen as the first tool and selected by default, then Move and zoom, highlighter and laser', () => {
    const doc = parse(html);
    const tools = [...doc.querySelectorAll('#lbTools [data-tool]')];
    expect(tools.map((t) => t.getAttribute('data-tool'))).toEqual(['pen', 'move', 'hi', 'laser']);
    expect(tools.filter((t) => t.classList.contains('on')).map((t) => t.getAttribute('data-tool'))).toEqual(['pen']);
    expect(tools.map((t) => t.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false', 'false']);
    expect(doc.getElementById('lb')!.getAttribute('data-tool')).toBe('pen');
    // every tool button has its words, as a tooltip and for screen readers
    expect(tools.map(attrs)).toEqual([words.pen, words.move, words.highlighter, words.laser].map((w) => [w, w]));
  });

  it('says in its own language: draw with one finger, pinch with two, scroll on a computer', () => {
    if (lang === 'en') expect(words.hint).toBe('Draw with one finger · pinch with two to zoom and move · scroll to zoom on a computer');
    else expect(words.hint).toBe('ارسم بإصبع واحد · اقرص بإصبعين للتكبير والتحريك · مرّر العجلة للتكبير على الكمبيوتر');
  });

  it('has the zoom in, zoom out and fit buttons, and says how to zoom, in its own language', () => {
    const doc = parse(html);
    for (const [id, word] of [
      ['lbZoomIn', words.zoomIn],
      ['lbZoomOut', words.zoomOut],
      ['lbFit', words.fit],
    ] as const) {
      const b = doc.getElementById(id)!;
      expect(b, id).toBeTruthy();
      expect(attrs(b), id).toEqual([word, word]);
    }
    expect(doc.querySelector('.lb-hint2')!.textContent).toBe(words.hint);
    // the picture and both canvases sit in ONE zoom layer, so a mark moves with the picture
    const layer = doc.getElementById('lbZoom')!;
    expect([...layer.children].map((c) => c.id)).toEqual(['lbimg', 'lbInk', 'lbLaser']);
    expect(doc.getElementById('lbStage')!.getAttribute('dir')).toBe('ltr');
    if (lang === 'en') {
      expect([words.move, words.zoomIn, words.zoomOut, words.fit]).toEqual(['Move and zoom', 'Zoom in', 'Zoom out', 'Fit to screen']);
    } else {
      expect([words.move, words.zoomIn, words.zoomOut, words.fit]).toEqual(['تحريك وتكبير', 'تكبير', 'تصغير', 'ملء الشاشة']);
    }
  });

  it('lets the reader zoom the page itself, and owns the touch gestures only inside the viewer', () => {
    const meta = /<meta name="viewport" content="([^"]*)"/.exec(html)![1]!;
    expect(meta).toContain('width=device-width');
    expect(meta).not.toMatch(/user-scalable|maximum-scale|minimum-scale/i);
    const css = /<style>([\s\S]*?)<\/style>/.exec(html)![1]!;
    expect(css).toMatch(/\.lb\{[^}]*touch-action:none/);
    expect(css).toMatch(/\.lb-stage\{[^}]*touch-action:none/);
    expect(css).toMatch(/\.lb-zoom\{[^}]*transform-origin:0 0/);
    expect(css).toMatch(/@media \(prefers-reduced-motion:reduce\)\{[\s\S]*\.lb-zoom\{transition:none!important\}/);
  });
});

/* ---- the page's own script, run in a document with fake pointers ---- */
describe('the photo viewer: gestures run by the page script', () => {
  const w = window as unknown as Record<string, unknown>;
  const ctx2d = {
    clearRect: vi.fn(),
    getImageData: vi.fn(() => ({ marker: 'undo' })),
    putImageData: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    drawImage: vi.fn(),
    createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    lineWidth: 1,
  };
  const realGetContext = HTMLCanvasElement.prototype.getContext;
  const realRaf = window.requestAnimationFrame;
  let lb: HTMLElement;
  let layer: HTMLElement;
  let ink: HTMLElement;
  /** every listener the page script put on the document or the window, so one test's page cannot answer in the next */
  const added: Array<[EventTarget, string, EventListenerOrEventListenerObject, unknown]> = [];
  const track = (target: EventTarget) => {
    const original = target.addEventListener;
    target.addEventListener = ((type: string, fn: EventListenerOrEventListenerObject, opts?: unknown) => {
      added.push([target, type, fn, opts]);
      original.call(target, type, fn, opts as never);
    }) as never;
    return () => {
      target.addEventListener = original;
    };
  };

  const rect = (left: number, top: number, width: number, height: number) =>
    ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;

  async function open(o: { noPointerEvents?: boolean } = {}) {
    const html = await pageHtml('en');
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const code = [...doc.querySelectorAll('script')].map((s) => s.textContent ?? '');
    doc.querySelectorAll('script').forEach((s) => s.remove());
    document.documentElement.className = 'no-js';
    document.body.className = doc.body.className;
    document.body.innerHTML = doc.body.innerHTML;
    HTMLCanvasElement.prototype.getContext = (() => ctx2d) as never;
    window.requestAnimationFrame = (() => 0) as never;
    const realPE = w.PointerEvent;
    if (o.noPointerEvents) w.PointerEvent = undefined;
    const untrack = [track(document), track(window)];
    new Function(code[0]!)();
    new Function(code[1]!)();
    untrack.forEach((u) => u());
    w.PointerEvent = realPE;
    expect(document.documentElement.className).toBe('js'); // the script did not fall back to the plain page
    lb = document.getElementById('lb')!;
    layer = document.getElementById('lbZoom')!;
    ink = document.getElementById('lbInk')!;
    // an 800 x 500 picture, centred in a 1000 x 800 screen
    document.getElementById('lbStage')!.getBoundingClientRect = () => rect(100, 150, 800, 500);
    lb.getBoundingClientRect = () => rect(0, 0, 1000, 800);
    (document.querySelector('.card, .hs, .hero-img img') as HTMLElement).click();
    expect(lb.classList.contains('on')).toBe(true);
  }

  beforeAll(() => {
    expect(typeof w.PointerEvent).toBe('function');
  });
  afterEach(() => {
    HTMLCanvasElement.prototype.getContext = realGetContext;
    window.requestAnimationFrame = realRaf;
    Object.values(ctx2d).forEach((f) => typeof f === 'function' && 'mockClear' in f && (f as ReturnType<typeof vi.fn>).mockClear());
    added.splice(0).forEach(([t, type, fn, opts]) => t.removeEventListener(type, fn, opts as never));
    document.documentElement.className = '';
    document.body.innerHTML = '';
  });

  const ptr = (type: string, id: number, x: number, y: number, kind = 'touch', extra: PointerEventInit = {}) =>
    new PointerEvent(type, { pointerId: id, pointerType: kind, clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0, ...extra });
  const fire = (el: Element | Window, e: Event) => el.dispatchEvent(e);
  /** translate(x px, y px) scale(s) of the zoom layer. */
  const tf = () => {
    const m = /translate\((-?[\d.e-]+)px,\s*(-?[\d.e-]+)px\) scale\(([\d.e-]+)\)/.exec(layer.style.transform);
    expect(m, `a transform, got "${layer.style.transform}"`).toBeTruthy();
    return { x: +m![1]!, y: +m![2]!, s: +m![3]! };
  };
  const toolOn = () => [...document.querySelectorAll('#lbTools [data-tool].on')].map((b) => b.getAttribute('data-tool'));
  const key = (k: string, extra: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...extra });
    document.dispatchEvent(e);
    return e;
  };
  const click = (id: string) => (document.getElementById(id) as HTMLElement).click();
  const pick = (t: string) => (document.querySelector(`#lbTools [data-tool="${t}"]`) as HTMLElement).click();

  it('opens fit, with the pen selected and the zoom-out and fit buttons off', async () => {
    await open();
    expect(toolOn()).toEqual(['pen']);
    expect(lb.getAttribute('data-tool')).toBe('pen');
    expect(tf()).toEqual({ x: 0, y: 0, s: 1 });
    expect((document.getElementById('lbZoomOut') as HTMLButtonElement).disabled).toBe(true);
    expect((document.getElementById('lbFit') as HTMLButtonElement).disabled).toBe(true);
    expect((document.getElementById('lbZoomIn') as HTMLButtonElement).disabled).toBe(false);
  });

  it('two fingers pinch the picture around their midpoint', async () => {
    await open();
    fire(ink, ptr('pointerdown', 1, 400, 400));
    fire(ink, ptr('pointerdown', 2, 600, 400));
    fire(ink, ptr('pointermove', 1, 300, 400));
    fire(ink, ptr('pointermove', 2, 700, 400)); // twice as far apart, same midpoint (500, 400)
    const t = tf();
    expect(t.s).toBe(2);
    // the point of the picture that was under the midpoint (picture 400, 250 at fit) is still under it
    expect((500 - 100 - t.x) / t.s).toBeCloseTo(400, 6);
    expect((400 - 150 - t.y) / t.s).toBeCloseTo(250, 6);
    expect(lb.getAttribute('data-z')).toBe('1');
    fire(window, ptr('pointerup', 1, 300, 400));
    fire(window, ptr('pointerup', 2, 700, 400));
    expect(tf().s).toBe(2);
    expect((document.getElementById('lbFit') as HTMLButtonElement).disabled).toBe(false);
  });

  it('one finger moves the zoomed picture in the Move tool, and cannot drag it out of view', async () => {
    await open();
    pick('move');
    fire(ink, ptr('pointerdown', 1, 400, 400));
    fire(ink, ptr('pointerdown', 2, 600, 400));
    fire(ink, ptr('pointermove', 1, 300, 400));
    fire(ink, ptr('pointermove', 2, 700, 400));
    fire(window, ptr('pointerup', 1, 300, 400));
    fire(window, ptr('pointerup', 2, 700, 400));
    const z = tf();
    fire(ink, ptr('pointerdown', 3, 500, 400));
    fire(ink, ptr('pointermove', 3, 530, 380));
    expect(tf()).toEqual({ s: 2, x: z.x + 30, y: z.y - 20 });
    fire(ink, ptr('pointermove', 3, 5000, 5000)); // dragged far away: stops at the edge
    expect(tf().x).toBe(-100);
    expect(tf().y).toBe(-150);
    fire(window, ptr('pointerup', 3, 5000, 5000));
    expect(toolOn()).toEqual(['move']);
    expect(ctx2d.stroke).not.toHaveBeenCalled(); // the Move tool never draws
  });

  it('with the pen on a zoomed picture, one finger draws and does not move the picture', async () => {
    await open();
    key('+');
    key('+');
    const before = tf();
    expect(before.s).toBe(2.25);
    (ink as HTMLCanvasElement).width = 800;
    (ink as HTMLCanvasElement).height = 500;
    ctx2d.stroke.mockClear();
    fire(ink, ptr('pointerdown', 1, 500, 400));
    fire(ink, ptr('pointermove', 1, 560, 380));
    fire(ink, ptr('pointermove', 1, 620, 360));
    expect(tf()).toEqual(before);
    expect(ctx2d.stroke.mock.calls.length).toBe(3); // the dot and two line pieces
    fire(window, ptr('pointerup', 1, 620, 360));
    expect(tf()).toEqual(before);
    expect(toolOn()).toEqual(['pen']);
  });

  it('a pinch that starts with the pen on leaves no dot and no stroke, and a two-finger drag moves the picture', async () => {
    await open();
    expect(toolOn()).toEqual(['pen']);
    fire(ink, ptr('pointerdown', 1, 400, 400)); // the first finger lands: a dot is drawn ...
    expect(ctx2d.getImageData).toHaveBeenCalledTimes(1);
    fire(ink, ptr('pointerdown', 2, 600, 400)); // ... and taken back when the second lands
    expect(ctx2d.putImageData).toHaveBeenCalledTimes(1);
    fire(ink, ptr('pointermove', 1, 300, 400));
    fire(ink, ptr('pointermove', 2, 700, 400));
    expect(tf().s).toBe(2);
    const strokes = ctx2d.stroke.mock.calls.length;
    const z = tf();
    // both fingers together: the picture follows, still no ink
    fire(ink, ptr('pointermove', 1, 320, 410));
    fire(ink, ptr('pointermove', 2, 720, 410));
    expect(tf().s).toBe(2);
    expect(tf().x).not.toBe(z.x);
    expect(ctx2d.stroke.mock.calls.length).toBe(strokes);
    // one finger lifts, the other stays down: it neither draws nor moves the picture
    fire(window, ptr('pointerup', 1, 320, 410));
    const kept = tf();
    fire(ink, ptr('pointermove', 2, 760, 430));
    expect(tf()).toEqual(kept);
    expect(ctx2d.stroke.mock.calls.length).toBe(strokes);
    fire(window, ptr('pointerup', 2, 760, 430));
    expect(toolOn()).toEqual(['pen']);
  });

  it('a double-tap with the pen draws and does not zoom', async () => {
    await open();
    const tap = (x: number, y: number, id: number) => {
      fire(ink, ptr('pointerdown', id, x, y));
      fire(window, ptr('pointerup', id, x, y));
    };
    tap(600, 300, 1);
    tap(600, 300, 2);
    expect(tf().s).toBe(1);
    expect(ctx2d.stroke.mock.calls.length).toBe(2); // one dot per tap
    expect(lb.classList.contains('on')).toBe(true);
  });

  it('a second finger takes back the stroke the first one had started, in the pen tool', async () => {
    await open();
    click('lbUndo'); // nothing to undo yet: harmless
    (document.querySelector('#lbTools [data-tool="pen"]') as HTMLElement).click();
    expect(toolOn()).toEqual(['pen']);
    fire(ink, ptr('pointerdown', 1, 400, 400));
    expect(ctx2d.getImageData).toHaveBeenCalledTimes(1); // a stroke started (its "before" picture was kept)
    expect(ctx2d.stroke).toHaveBeenCalled();
    fire(ink, ptr('pointerdown', 2, 600, 400));
    expect(ctx2d.putImageData).toHaveBeenCalledTimes(1); // ... and was undone
    fire(ink, ptr('pointermove', 1, 350, 400));
    fire(ink, ptr('pointermove', 2, 650, 400));
    expect(tf().s).toBe(1.5);
    // no ink was added while pinching
    const strokes = ctx2d.stroke.mock.calls.length;
    fire(ink, ptr('pointermove', 2, 700, 400));
    expect(ctx2d.stroke.mock.calls.length).toBe(strokes);
    fire(window, ptr('pointerup', 1, 350, 400));
    fire(window, ptr('pointerup', 2, 700, 400));
  });

  it('draws under the finger at any zoom, with a line thinner by the zoom so it looks the same size on screen', async () => {
    await open();
    const canvas = ink as HTMLCanvasElement;
    canvas.width = 800;
    canvas.height = 500;
    (document.querySelector('#lbTools [data-tool="pen"]') as HTMLElement).click();
    fire(ink, ptr('pointerdown', 1, 500, 400, 'mouse'));
    const atFit = ctx2d.moveTo.mock.calls.at(-1)!;
    expect(atFit[0]).toBeCloseTo(400, 6);
    expect(atFit[1]).toBeCloseTo(250, 6);
    const widthAtFit = ctx2d.lineWidth;
    fire(window, ptr('pointerup', 1, 500, 400, 'mouse'));
    // zoom with the + key, then draw at the same screen spot
    key('+');
    const t = tf();
    fire(ink, ptr('pointerdown', 2, 500, 400, 'mouse'));
    const p = ctx2d.moveTo.mock.calls.at(-1)!;
    expect(p[0]).toBeCloseTo((500 - 100 - t.x) / t.s, 6);
    expect(p[1]).toBeCloseTo((400 - 150 - t.y) / t.s, 6);
    expect(ctx2d.lineWidth).toBeCloseTo(widthAtFit / t.s, 6);
    fire(window, ptr('pointerup', 2, 500, 400, 'mouse'));
  });

  it('the mouse wheel zooms around the pointer and stops the page behind from scrolling', async () => {
    await open();
    const wheel = (dy: number, x: number, y: number, extra: WheelEventInit = {}) => {
      const e = new WheelEvent('wheel', { deltaY: dy, clientX: x, clientY: y, bubbles: true, cancelable: true, ...extra });
      fire(ink, e);
      return e;
    };
    expect(toolOn()).toEqual(['pen']); // the wheel zooms with the pen, no tool to choose
    const e = wheel(-120, 700, 300);
    expect(e.defaultPrevented).toBe(true);
    expect(tf().s).toBeCloseTo(Math.exp(0.18), 6); // a flick of 120 is the most one event counts
    wheel(-120, 700, 300);
    wheel(-120, 700, 300);
    // zoomed far enough to be bigger than the screen both ways: now the point under the pointer stays under it
    const before = tf();
    const pic = { x: (700 - 100 - before.x) / before.s, y: (300 - 150 - before.y) / before.s };
    wheel(-120, 700, 300);
    const t = tf();
    expect(t.s).toBeGreaterThan(before.s);
    expect((700 - 100 - t.x) / t.s).toBeCloseTo(pic.x, 6);
    expect((300 - 150 - t.y) / t.s).toBeCloseTo(pic.y, 6);
    for (let i = 0; i < 60; i++) wheel(5000, 700, 300); // way out: back to fit, not smaller
    expect(tf().s).toBe(1);
    for (let i = 0; i < 60; i++) wheel(-100, 700, 300);
    expect(tf().s).toBe(6);
    // a trackpad pinch (wheel with Ctrl) is taken too, so the browser does not zoom the page
    expect(wheel(3, 500, 400, { ctrlKey: true }).defaultPrevented).toBe(true);
  });

  it('+ - 0 and the buttons zoom in, out and back to fit; Ctrl+key is left to the browser', async () => {
    await open();
    key('+');
    expect(tf().s).toBe(1.5);
    key('=');
    expect(tf().s).toBe(2.25);
    key('-');
    expect(tf().s).toBe(1.5);
    expect(key('+', { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(tf().s).toBe(1.5);
    key('0');
    expect(tf().s).toBe(1);
    click('lbZoomIn');
    click('lbZoomIn');
    expect(tf().s).toBe(2.25);
    click('lbZoomOut');
    expect(tf().s).toBe(1.5);
    click('lbFit');
    expect(tf().s).toBe(1);
    expect(toolOn()).toEqual(['pen']); // none of this changed the tool
    // the same in every other tool
    for (const t of ['move', 'hi', 'laser']) {
      pick(t);
      key('+');
      expect(tf().s, t).toBe(1.5);
      click('lbZoomOut');
      expect(tf().s, t).toBe(1);
      key('+');
      key('0');
      expect(tf().s, t).toBe(1);
    }
    pick('pen');
    // the zoom buttons stop at the limits
    for (let i = 0; i < 9; i++) click('lbZoomIn');
    expect(tf().s).toBe(6);
    expect((document.getElementById('lbZoomIn') as HTMLButtonElement).disabled).toBe(true);
  });

  it('the arrow keys move a zoomed picture (pen on) and do nothing at fit', async () => {
    await open();
    key('ArrowLeft');
    expect(tf()).toEqual({ x: 0, y: 0, s: 1 });
    key('+');
    key('+');
    const z = tf();
    expect(key('ArrowRight').defaultPrevented).toBe(true);
    expect(tf().x).toBeLessThan(z.x);
    key('ArrowDown');
    expect(tf().y).toBeLessThan(z.y);
    expect(toolOn()).toEqual(['pen']);
  });

  it('a double-tap in the Move tool goes to 2.5x at the tapped point and back to fit; closing resets the zoom', async () => {
    await open();
    pick('move');
    const tap = (x: number, y: number, id: number) => {
      fire(ink, ptr('pointerdown', id, x, y));
      fire(window, ptr('pointerup', id, x, y));
    };
    tap(600, 300, 1);
    expect(tf().s).toBe(1);
    tap(600, 300, 2);
    const t = tf();
    expect(t.s).toBe(2.5);
    expect((600 - 100 - t.x) / t.s).toBeCloseTo(500, 6); // the tapped point stayed under the finger
    expect((300 - 150 - t.y) / t.s).toBeCloseTo(150, 6);
    tap(500, 400, 3);
    tap(500, 400, 4);
    expect(tf().s).toBe(1);
    tap(600, 300, 5);
    tap(600, 300, 6);
    expect(tf().s).toBe(2.5);
    click('lbClose');
    expect(lb.classList.contains('on')).toBe(false);
    expect(tf()).toEqual({ x: 0, y: 0, s: 1 });
    // the next photo opens with the pen again
    (document.querySelector('.card, .hs, .hero-img img') as HTMLElement).click();
    expect(toolOn()).toEqual(['pen']);
  });

  it('a drag on the dark edge pans (Move tool) and does not close the viewer; a plain tap on it, at fit, does', async () => {
    await open();
    pick('move');
    key('+');
    key('+');
    fire(lb, ptr('pointerdown', 7, 20, 20, 'mouse'));
    fire(lb, ptr('pointermove', 7, 60, 60, 'mouse'));
    fire(window, ptr('pointerup', 7, 60, 60, 'mouse'));
    lb.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(lb.classList.contains('on')).toBe(true);
    key('0');
    fire(lb, ptr('pointerdown', 8, 20, 20, 'mouse'));
    fire(window, ptr('pointerup', 8, 20, 20, 'mouse'));
    lb.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(lb.classList.contains('on')).toBe(false);
  });

  it('in an old browser without pointer events, the touch events do the same pinch', async () => {
    await open({ noPointerEvents: true });
    const touch = (type: string, list: Array<[number, number, number]>) => {
      const e = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(e, 'changedTouches', { value: list.map(([identifier, clientX, clientY]) => ({ identifier, clientX, clientY })) });
      fire(ink, e);
    };
    touch('touchstart', [[1, 400, 400]]);
    touch('touchstart', [[2, 600, 400]]);
    touch('touchmove', [[1, 300, 400]]);
    touch('touchmove', [[2, 700, 400]]);
    expect(tf().s).toBe(2);
    touch('touchend', [[1, 300, 400]]);
    touch('touchend', [[2, 700, 400]]);
  });
});
