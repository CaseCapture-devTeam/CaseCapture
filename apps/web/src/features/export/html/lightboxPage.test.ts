import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildPreviewContext } from '../context';
import { deckLabels } from '../labels';
import { deckFixture, type FixtureOptions } from '../verify/fixtures';
import { buildInteractiveHtml } from './index';

vi.setConfig({ testTimeout: 60000 });

async function pageHtml(lang: 'en' | 'ar', more: Partial<FixtureOptions> = {}) {
  const f = deckFixture({ lang, ...more });
  const ctx = buildPreviewContext(f.c, f.sp, f.photos);
  ctx.photos = f.ctx.photos;
  ctx.stepBucket = f.ctx.stepBucket;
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

  it('has the finger (Move and zoom) as the first tool and selected by default, then the pen, highlighter and laser', () => {
    const doc = parse(html);
    const tools = [...doc.querySelectorAll('#lbTools [data-tool]')];
    expect(tools.map((t) => t.getAttribute('data-tool'))).toEqual(['move', 'pen', 'hi', 'laser']);
    expect(tools.filter((t) => t.classList.contains('on')).map((t) => t.getAttribute('data-tool'))).toEqual(['move']);
    expect(tools.map((t) => t.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false', 'false']);
    expect(doc.getElementById('lb')!.getAttribute('data-tool')).toBe('move');
    // every tool button has its words, as a tooltip and for screen readers
    expect(tools.map(attrs)).toEqual([words.move, words.pen, words.highlighter, words.laser].map((w) => [w, w]));
  });

  it('says in its own language: swipe for the next photo, swipe up to close, pinch to zoom, pen to draw', () => {
    if (lang === 'en') expect(words.hint).toBe('Swipe for the next photo · swipe up to close · pinch to zoom · pen to draw');
    else expect(words.hint).toBe('اسحب للصورة التالية · اسحب لأعلى للإغلاق · اقرص للتكبير · القلم للرسم');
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
    expect(css).toMatch(/\.lb\{[^}]*overscroll-behavior:contain/);
    expect(css).toMatch(/\.lb-stage\{[^}]*touch-action:none/);
    expect(css).toMatch(/\.lb-zoom\{[^}]*transform-origin:0 0/);
    // gentle where the device asks for less motion: the zoom still glides (slower), nothing is switched off
    expect(css).toMatch(/@media \(prefers-reduced-motion:reduce\)\{[\s\S]*\.lb-zoom\.anim\{transition-duration:\.24s!important\}/);
    const start = css.indexOf('@media (prefers-reduced-motion:reduce){');
    const reduce = css.slice(start, css.indexOf('@media print', start));
    expect(reduce).not.toMatch(/transition:none|animation:none/);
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

  let lastHtml = '';
  const META = 'width=device-width,initial-scale=1,viewport-fit=cover';
  async function open(o: { noPointerEvents?: boolean; fixture?: Partial<FixtureOptions>; lang?: 'en' | 'ar'; strip?: (doc: Document) => void; laidOut?: { toolsBottom: number; hintTop: number; innerHeight?: number } } = {}) {
    const html = await pageHtml(o.lang ?? 'en', o.fixture);
    lastHtml = html;
    const doc = new DOMParser().parseFromString(html, 'text/html');
    o.strip?.(doc);
    const vm = document.createElement('meta');
    vm.name = 'viewport';
    vm.content = doc.querySelector('meta[name="viewport"]')!.getAttribute('content')!;
    document.head.appendChild(vm);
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
    if (o.laidOut) {
      // a real layout: the tools end at toolsBottom, the hint starts at hintTop; the picture sits in what is left (centred between them)
      document.getElementById('lbTools')!.getBoundingClientRect = () => rect(300, 14, 400, o.laidOut!.toolsBottom - 14);
      (document.querySelector('.lb-hint2') as HTMLElement).getBoundingClientRect = () => rect(0, o.laidOut!.hintTop, 1000, 800 - o.laidOut!.hintTop - 16);
      if (o.laidOut.innerHeight) Object.defineProperty(window, 'innerHeight', { value: o.laidOut.innerHeight, configurable: true });
    }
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
    document.head.querySelectorAll('meta[name="viewport"]').forEach((m) => m.remove());
    Object.defineProperty(window, 'innerHeight', { value: 768, configurable: true });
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

  it('opens fit, with the finger (Move) selected and the zoom-out and fit buttons off', async () => {
    await open();
    expect(toolOn()).toEqual(['move']);
    expect(lb.getAttribute('data-tool')).toBe('move');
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
    fire(ink, ptr('pointermove', 3, 5000, 5000)); // dragged far away: it follows a third of the pull past the edge ...
    expect(tf().x).toBeGreaterThan(-100);
    expect(tf().x).toBeLessThan(-100 + 0.3 * 5000);
    fire(window, ptr('pointerup', 3, 5000, 5000)); // ... and springs back to the edge on release (a diagonal pull neither turns nor closes)
    expect(tf().x).toBe(-100);
    expect(tf().y).toBe(-150);
    expect(lb.classList.contains('on')).toBe(true);
    expect(toolOn()).toEqual(['move']);
    expect(ctx2d.stroke).not.toHaveBeenCalled(); // the Move tool never draws
  });

  it('with the pen on a zoomed picture, one finger draws and does not move the picture', async () => {
    await open();
    pick('pen');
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
    pick('pen');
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
    pick('pen');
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
    pick('pen');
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
    pick('pen');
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
    expect(toolOn()).toEqual(['move']); // the wheel zooms whatever the tool, nothing to choose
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
    expect(toolOn()).toEqual(['move']); // none of this changed the tool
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

  it('the arrow keys move a zoomed picture (pen on); at fit they turn to another picture instead', async () => {
    await open();
    pick('pen');
    key('ArrowLeft');
    expect(tf()).toEqual({ x: 0, y: 0, s: 1 });
    expect(toolOn()).toEqual(['move']); // another picture opened, with the finger again
    pick('pen');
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
    // the next photo opens with the finger (Move) again
    pick('pen');
    click('lbClose');
    (document.querySelector('.card, .hs, .hero-img img') as HTMLElement).click();
    expect(toolOn()).toEqual(['move']);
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

  /** The pictures the page opens in the viewer, in order and each once (what a swipe walks through): by data-lb, those without one after, in page order. */
  const items = () => {
    const out: { src: string; n: number | null; label: string }[] = [];
    for (const el of document.querySelectorAll('.card,.hs,.hero-img img')) {
      const img = el.tagName === 'IMG' ? (el as HTMLImageElement) : el.querySelector('img');
      const s = img?.getAttribute('src');
      if (s && !out.some((x) => x.src === s)) out.push({ src: s, n: el.hasAttribute('data-lb') ? Number(el.getAttribute('data-lb')) : null, label: el.getAttribute('data-lbc') ?? '' });
    }
    return out
      .map((x, i) => ({ ...x, i }))
      .sort((a, b) => (a.n === null ? 1 : 0) - (b.n === null ? 1 : 0) || (a.n ?? 0) - (b.n ?? 0) || a.i - b.i);
  };
  const srcs = () => items().map((x) => x.src);
  const list = () => (w.__lbList as () => { at: number; srcs: string[]; labels: string[]; openers: number })();
  const shown = () => (document.getElementById('lbimg') as HTMLImageElement).getAttribute('src');
  const swipe = (id: number, from: [number, number], to: [number, number], kind = 'touch') => {
    fire(lb, ptr('pointerdown', id, from[0], from[1], kind));
    fire(lb, ptr('pointermove', id, (from[0] + to[0]) / 2, (from[1] + to[1]) / 2, kind));
    fire(lb, ptr('pointermove', id, to[0], to[1], kind));
    fire(window, ptr('pointerup', id, to[0], to[1], kind));
  };

  it('at fit, a swipe to the left shows the next picture and a swipe to the right the previous one, round and round; the arrow keys do the same', async () => {
    await open();
    const all = srcs();
    expect(all.length).toBeGreaterThan(1);
    expect(shown()).toBe(all[0]);
    swipe(1, [600, 400], [380, 410]);
    expect(shown()).toBe(all[1]);
    expect(lb.classList.contains('on')).toBe(true);
    expect(toolOn()).toEqual(['move']);
    swipe(2, [300, 400], [520, 395]);
    expect(shown()).toBe(all[0]);
    swipe(3, [300, 400], [520, 395]); // before the first: the last
    expect(shown()).toBe(all[all.length - 1]);
    key('ArrowRight');
    expect(shown()).toBe(all[0]);
    key('ArrowLeft');
    expect(shown()).toBe(all[all.length - 1]);
    // a swipe with the mouse (a drag) does the same on a computer
    swipe(4, [600, 400], [380, 410], 'mouse');
    expect(shown()).toBe(all[0]);
  });

  it('while the finger is down the picture follows it, and a short move springs back to its place', async () => {
    await open();
    const first = shown();
    fire(lb, ptr('pointerdown', 1, 500, 400));
    fire(lb, ptr('pointermove', 1, 530, 405));
    expect(tf()).toEqual({ x: 30, y: 5, s: 1 });
    fire(window, ptr('pointerup', 1, 530, 405));
    expect(tf()).toEqual({ x: 0, y: 0, s: 1 });
    expect(shown()).toBe(first);
    expect(lb.classList.contains('on')).toBe(true);
  });

  it('a swipe up at fit closes the viewer; a swipe down does not', async () => {
    await open();
    swipe(1, [500, 300], [510, 500]); // down: nothing
    expect(lb.classList.contains('on')).toBe(true);
    swipe(2, [500, 400], [490, 250]);
    expect(lb.classList.contains('on')).toBe(false);
    expect(layer.style.opacity).toBe('');
  });

  /** One finger down at `from`, moved in steps to each point of `via` (the last is where it lifts; `lift: false` keeps it down). */
  const drag = (id: number, from: [number, number], via: Array<[number, number]>, kind = 'touch', lift = true) => {
    fire(lb, ptr('pointerdown', id, from[0], from[1], kind));
    for (const p of via) fire(lb, ptr('pointermove', id, p[0], p[1], kind));
    const last = via.at(-1) ?? from;
    if (lift) fire(window, ptr('pointerup', id, last[0], last[1], kind));
  };
  /** Zoomed to 2.25x around the middle of the 1000 x 800 screen of these tests: x may run from -900 to -100, y from -475 to -150; now at x -500, y -312.5. */
  const zoomed = () => {
    key('+');
    key('+');
    return tf();
  };
  const at = () => list().at;

  it('zoomed in, a one-finger move pans inside the limits and never turns the page or closes, not even right on a limit', async () => {
    await open();
    const first = shown();
    const z = zoomed();
    expect(z).toEqual({ s: 2.25, x: -500, y: -312.5 });
    drag(1, [600, 400], [[560, 380], [400, 300]]); // 200 left and 100 up: inside the limits
    expect(tf()).toEqual({ s: 2.25, x: -700, y: -412.5 });
    drag(2, [600, 400], [[400, 337.5]]); // exactly onto the left and bottom limits
    expect(tf()).toEqual({ s: 2.25, x: -900, y: -475 });
    drag(3, [600, 400], [[600, 400]]); // a plain tap there does nothing either
    expect(shown()).toBe(first);
    expect(lb.classList.contains('on')).toBe(true);
    key('0');
    pick('pen');
    swipe(4, [600, 400], [380, 410]);
    expect(shown()).toBe(first);
    expect(lb.classList.contains('on')).toBe(true);
    expect(ctx2d.stroke).toHaveBeenCalled();
  });

  it('zoomed in and already at the bottom limit, pulling up follows a third of the pull; 80 px past the limit closes, less springs back', async () => {
    await open();
    zoomed();
    drag(1, [500, 600], [[500, 437.5]]); // up 162.5: onto the bottom limit (-475)
    expect(tf().y).toBe(-475);
    // a pull of 60 beyond: the picture shows 30 % of it (18 px past the limit), the viewer stays open, and on release it springs back
    fire(lb, ptr('pointerdown', 2, 500, 600));
    fire(lb, ptr('pointermove', 2, 500, 540));
    expect(tf().y).toBeCloseTo(-475 - 18, 6);
    expect(tf().s).toBe(2.25);
    expect(layer.style.opacity).not.toBe('');
    fire(window, ptr('pointerup', 2, 500, 540));
    expect(lb.classList.contains('on')).toBe(true);
    expect(tf()).toEqual({ s: 2.25, x: -500, y: -475 });
    expect(layer.style.opacity).toBe('');
    // 79: still springs back
    drag(3, [500, 600], [[500, 560], [500, 521]]);
    expect(lb.classList.contains('on')).toBe(true);
    expect(tf().y).toBe(-475);
    // 80 (and a bit more): closes, and the next picture opens fit
    drag(4, [500, 600], [[500, 560], [500, 519]]);
    expect(lb.classList.contains('on')).toBe(false);
    expect(layer.style.opacity).toBe('');
    expect(tf()).toEqual({ x: 0, y: 0, s: 1 });
  });

  it('a pull up that starts inside the limits only counts from the moment the picture is at the limit', async () => {
    await open();
    zoomed(); // y = -312.5: 162.5 from the bottom limit
    drag(1, [500, 600], [[500, 500], [500, 380]]); // 220 up = 57.5 past the limit
    expect(lb.classList.contains('on')).toBe(true);
    expect(tf().y).toBe(-475);
    drag(2, [500, 600], [[500, 500], [500, 380], [500, 300]]); // 300 up = 137.5 past
    expect(lb.classList.contains('on')).toBe(false);
  });

  it('pulled sideways 70 px past a side limit turns the page, the way a swipe does at fit (left = next, right = previous); less springs back', async () => {
    await open();
    zoomed(); // x = -500: 400 from the left limit (-900) and 400 from the right one (-100)
    const here = at();
    const n = srcs().length;
    drag(1, [800, 400], [[600, 400], [400, 400], [331, 400]]); // 469 left = 69 past the limit
    expect(at()).toBe(here);
    expect(tf()).toEqual({ s: 2.25, x: -900, y: -312.5 });
    expect(lb.classList.contains('on')).toBe(true);
    drag(2, [800, 400], [[600, 400], [400, 400], [320, 400]]); // 480 left = 80 past
    expect(at()).toBe((here + 1) % n);
    expect(tf()).toEqual({ x: 0, y: 0, s: 1 }); // the next picture opens fit
    expect(toolOn()).toEqual(['move']);
    zoomed();
    drag(3, [300, 400], [[500, 400], [700, 400], [790, 400]]); // 490 right = 90 past the right limit
    expect(at()).toBe(here);
    // a mouse drag does the same
    zoomed();
    drag(4, [800, 400], [[600, 400], [400, 400], [300, 400]], 'mouse');
    expect(at()).toBe((here + 1) % n);
  });

  it('a pull that goes mostly one way decides: a diagonal pull neither turns nor closes', async () => {
    await open();
    zoomed();
    const here = at();
    drag(1, [800, 600], [[500, 450], [300, 300], [0, 150]]); // 800 left and 450 up: both past a limit by about the same
    expect(lb.classList.contains('on')).toBe(true);
    expect(at()).toBe(here);
    expect(tf()).toEqual({ s: 2.25, x: -900, y: -475 });
  });

  it('a pinch in the same gesture cancels the pull, and a finger left down after a pinch only pans', async () => {
    await open();
    zoomed();
    fire(lb, ptr('pointerdown', 1, 500, 600));
    fire(lb, ptr('pointermove', 1, 500, 300)); // 300 up: 137.5 past the bottom limit
    expect(tf().y).toBeLessThan(-475);
    fire(lb, ptr('pointerdown', 2, 700, 600)); // a second finger: it is a pinch now
    expect(layer.style.opacity).toBe('');
    fire(lb, ptr('pointermove', 2, 760, 600));
    fire(window, ptr('pointerup', 1, 500, 300));
    fire(window, ptr('pointerup', 2, 760, 600));
    expect(lb.classList.contains('on')).toBe(true);
    // the other order: the pinch ends with one finger down, which then pulls far past the limit: nothing closes, nothing turns
    const here = at();
    key('0');
    zoomed();
    fire(lb, ptr('pointerdown', 3, 500, 600));
    fire(lb, ptr('pointerdown', 4, 700, 600));
    fire(window, ptr('pointerup', 4, 700, 600));
    fire(lb, ptr('pointermove', 3, 500, 100));
    fire(lb, ptr('pointermove', 3, 100, 100));
    fire(window, ptr('pointerup', 3, 100, 100));
    expect(lb.classList.contains('on')).toBe(true);
    expect(at()).toBe(here);
    expect(tf().x).toBeGreaterThanOrEqual(-900);
    expect(tf().y).toBeGreaterThanOrEqual(-475);
  });

  it('the pull belongs to the Move tool only: with the pen, the highlighter or the laser a long drag never closes or turns', async () => {
    await open();
    for (const t of ['pen', 'hi', 'laser']) {
      pick(t);
      zoomed();
      const before = tf();
      const here = at();
      drag(1, [500, 600], [[500, 400], [500, 100]]);
      drag(2, [800, 400], [[400, 400], [100, 400]]);
      expect(lb.classList.contains('on'), t).toBe(true);
      expect(at(), t).toBe(here);
      expect(tf(), t).toEqual(before);
      key('0');
    }
  });

  it('the pull and the swipe at fit size stay as they were: up closes, sideways turns, short springs back', async () => {
    await open();
    const here = at();
    swipe(1, [500, 400], [490, 250]);
    expect(lb.classList.contains('on')).toBe(false);
    (document.querySelector('.card, .hs, .hero-img img') as HTMLElement).click();
    swipe(2, [600, 400], [380, 410]);
    expect(at()).toBe((here + 1) % srcs().length);
    swipe(3, [500, 400], [520, 405]);
    expect(tf()).toEqual({ x: 0, y: 0, s: 1 });
  });

  it('asks the browser for a page scale of 1 while a photo is open, and puts the viewport back exactly when it closes', async () => {
    await open();
    const meta = () => document.querySelector('meta[name="viewport"]')!.getAttribute('content');
    expect(meta()).toBe(META + ',maximum-scale=1');
    key('ArrowRight'); // another picture: not added twice
    expect(meta()).toBe(META + ',maximum-scale=1');
    click('lbClose');
    expect(meta()).toBe(META);
    (document.querySelector('.card, .hs, .hero-img img') as HTMLElement).click();
    expect(meta()).toBe(META + ',maximum-scale=1');
    key('Escape');
    expect(meta()).toBe(META);
    (document.querySelector('.card, .hs, .hero-img img') as HTMLElement).click();
    swipe(1, [500, 400], [490, 250]); // closed by a swipe up
    expect(meta()).toBe(META);
  });

  describe.each([
    ['pointer events', false],
    ['the touch fallback', true],
  ])('the page must not zoom while a photo is open (%s)', (_name, noPointerEvents) => {
    const twoFingers = (type: string, n: number) => {
      const e = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(e, 'touches', { value: Array.from({ length: n }, () => ({ clientX: 1, clientY: 1 })) });
      document.body.dispatchEvent(e);
      return e;
    };
    const safari = (type: string) => {
      const e = new Event(type, { bubbles: true, cancelable: true });
      document.body.dispatchEvent(e);
      return e;
    };
    it('stops a two-finger touchmove and Safari pinch gestures anywhere on the page, only while open', async () => {
      await open({ noPointerEvents });
      expect(twoFingers('touchmove', 2).defaultPrevented).toBe(true);
      expect(twoFingers('touchmove', 1).defaultPrevented).toBe(false); // one finger still scrolls what it may
      for (const t of ['gesturestart', 'gesturechange', 'gestureend']) expect(safari(t).defaultPrevented, t).toBe(true);
      click('lbClose');
      expect(twoFingers('touchmove', 2).defaultPrevented).toBe(false);
      for (const t of ['gesturestart', 'gesturechange', 'gestureend']) expect(safari(t).defaultPrevented, t).toBe(false);
      (document.querySelector('.card, .hs, .hero-img img') as HTMLElement).click();
      expect(twoFingers('touchmove', 3).defaultPrevented).toBe(true);
    });
  });

  it('puts the strip of thumbnails under the tools, one real button per picture in the viewer order, a category chip before each category, the current one marked', async () => {
    await open({ fixture: { stepPhotos: { plan: ['ba', 'd'], stages: 3, steps: 3, loose: 2 }, findingPhotos: { plan: [1, 1] } } });
    const strip = document.getElementById('lbStrip')!;
    const all = items();
    const buttons = [...strip.querySelectorAll<HTMLButtonElement>('button')];
    expect(all.length).toBeGreaterThan(8);
    expect(buttons.length).toBe(all.length);
    expect(list().srcs.length).toBe(all.length);
    // the same pictures as the big one (the very same data, no extra bytes), in the viewer order, lazily and quietly
    expect(buttons.map((b) => b.querySelector('img')!.getAttribute('src'))).toEqual(all.map((x) => x.src));
    for (const b of buttons) {
      const im = b.querySelector('img')!;
      expect(im.getAttribute('loading')).toBe('lazy');
      expect(im.getAttribute('decoding')).toBe('async');
      expect(b.type).toBe('button');
    }
    // the labels: the viewer knows them (tests and the strip), one chip before the first thumbnail of each category
    expect(list().labels).toEqual(all.map((x) => x.label));
    const chips = [...strip.querySelectorAll('.lb-chip')].map((c) => c.textContent);
    expect(chips).toEqual([...new Set(all.map((x) => x.label))]);
    expect(all.map((x) => x.label)).toEqual([...all.map((x) => x.label)].sort((a, b) => all.findIndex((q) => q.label === a) - all.findIndex((q) => q.label === b)));
    // the strip's children: a chip, then its thumbnails, in order
    const order = [...strip.children].map((c) => (c.classList.contains('lb-chip') ? 'chip:' + c.textContent : 'thumb'));
    expect(order.filter((x) => x === 'thumb').length).toBe(all.length);
    expect(order[0]).toBe('chip:' + all[0]!.label);
    // words for screen readers: category and the place; the current one is marked
    expect(buttons[0]!.getAttribute('aria-label')).toBe(`${all[0]!.label}, Photo 1 of ${all.length}`);
    expect(buttons.at(-1)!.getAttribute('aria-label')).toBe(`${all.at(-1)!.label}, Photo ${all.length} of ${all.length}`);
    expect(strip.getAttribute('aria-label')).toBe('All photos');
    expect(strip.getAttribute('dir')).toBe('ltr');
    const current = () => buttons.map((b, i) => (b.getAttribute('aria-current') === 'true' ? i : -1)).filter((i) => i >= 0);
    expect(current()).toEqual([list().at]);
    key('ArrowRight');
    expect(current()).toEqual([list().at]);
    expect(list().at).toBe(1);
    key('ArrowLeft');
    key('ArrowLeft');
    expect(current()).toEqual([all.length - 1]);
    swipe(1, [600, 400], [380, 410]);
    expect(current()).toEqual([0]);
  });

  it('tapping a thumbnail shows that photo and resets the tool like turning the page does; Tab reaches it and the arrows still turn the page', async () => {
    await open();
    const buttons = [...document.querySelectorAll<HTMLButtonElement>('#lbStrip button')];
    const all = srcs();
    pick('pen');
    buttons[3]!.click();
    expect(shown()).toBe(all[3]);
    expect(at()).toBe(3);
    expect(toolOn()).toEqual(['move']);
    expect(buttons[3]!.getAttribute('aria-current')).toBe('true');
    expect(buttons[0]!.hasAttribute('aria-current')).toBe(false);
    // real buttons: focusable (no tabindex=-1), and they take Tab
    expect(buttons.every((b) => b.tabIndex === 0)).toBe(true);
    buttons[3]!.focus();
    expect(document.activeElement).toBe(buttons[3]);
    key('ArrowRight');
    expect(at()).toBe(4);
    expect(document.activeElement).toBe(buttons[3]); // the strip keeps its focus while the page turns
    // tapping the current one does nothing, and the viewer stays open
    buttons[4]!.click();
    expect(at()).toBe(4);
    expect(lb.classList.contains('on')).toBe(true);
  });

  it('the strip is no part of the gestures (like the tools): a press and drag on it neither moves, nor draws, nor closes; it hides while zoomed in or drawing', async () => {
    await open();
    const thumb = document.querySelector<HTMLElement>('#lbStrip button')!;
    pick('pen');
    fire(thumb, ptr('pointerdown', 1, 500, 100));
    fire(thumb, ptr('pointermove', 1, 600, 120));
    fire(window, ptr('pointerup', 1, 600, 120));
    expect(ctx2d.stroke).not.toHaveBeenCalled();
    pick('move');
    fire(thumb, ptr('pointerdown', 2, 500, 100));
    fire(thumb, ptr('pointermove', 2, 600, 20));
    fire(thumb, ptr('pointermove', 2, 600, -200));
    fire(window, ptr('pointerup', 2, 600, -200));
    expect(tf()).toEqual({ x: 0, y: 0, s: 1 });
    expect(lb.classList.contains('on')).toBe(true);
    // the page's own rules hide it at the two moments (the script only sets the two markers)
    const css = /<style>([\s\S]*?)<\/style>/.exec(lastHtml)![1]!;
    expect(css).toMatch(/\.js \.lb\[data-z="1"\] \.lb-strip,\.js \.lb\[data-draw="1"\] \.lb-strip\{visibility:hidden/);
    expect(css).toMatch(/@media\(max-height:419px\)\{\.lb-strip\{display:none\}\}/);
    expect(lb.getAttribute('data-z')).toBe('0');
    key('+');
    expect(lb.getAttribute('data-z')).toBe('1');
    key('0');
    expect(lb.getAttribute('data-z')).toBe('0');
    pick('pen');
    expect(lb.hasAttribute('data-draw')).toBe(false);
    fire(ink, ptr('pointerdown', 3, 500, 400));
    expect(lb.getAttribute('data-draw')).toBe('1');
    fire(window, ptr('pointerup', 3, 500, 400));
    expect(lb.hasAttribute('data-draw')).toBe(false);
  });

  it('keeps the room: the strip sits right under the tools, the picture and the pan limits leave room for tools, strip and hint; no strip under 420 px of height', async () => {
    await open({ laidOut: { toolsBottom: 110, hintTop: 760 } });
    const strip = document.getElementById('lbStrip')!;
    expect(strip.style.top).toBe('116px'); // directly under the tools (110) with a small gap
    expect(lb.style.paddingTop).toBe(110 + 8 + 70 + 6 + 'px');
    expect(lb.style.paddingBottom).toBe('44px'); // from the hint's top to the screen's bottom, and a little air
    expect(lb.style.getPropertyValue('--lb-maxh')).toBe(800 - 194 - 44 - 8 + 'px');
    // the pan limits are the free area (562 px high): the picture, centred in it, is at home with no offset
    document.getElementById('lbStage')!.getBoundingClientRect = () => rect(100, 194 + 31, 800, 500);
    key('0');
    expect(tf()).toEqual({ x: 0, y: 0, s: 1 });
    key('+');
    key('+'); // 2.25x: 1125 high in a 562 high area, so the bottom limit is 562 - 31 - 1125 = -594
    drag(1, [500, 600], [[500, 200]], 'touch', false); // 400 up: 118 past the limit
    expect(tf().y).toBeLessThan(-594); // shown beyond it (a third of the pull) ...
    expect(tf().y).toBeGreaterThan(-594 - 118);
    fire(window, ptr('pointerup', 1, 500, 200));
    expect(lb.classList.contains('on')).toBe(false); // ... and that pull was big enough to close
    // a short screen has no strip and keeps only the tools' room
    document.body.innerHTML = '';
    document.head.querySelectorAll('meta[name="viewport"]').forEach((m) => m.remove());
    await open({ laidOut: { toolsBottom: 60, hintTop: 360, innerHeight: 400 } });
    expect(lb.style.paddingTop).toBe(60 + 8 + 'px');
  });

  it('an older page without data-lb keeps the order it is printed in, and still has a strip', async () => {
    await open({
      strip: (doc) => doc.querySelectorAll('[data-lb],[data-lbc]').forEach((e) => (e.removeAttribute('data-lb'), e.removeAttribute('data-lbc'))),
    });
    const dom: string[] = [];
    for (const el of document.querySelectorAll('.card,.hs,.hero-img img')) {
      const img = el.tagName === 'IMG' ? (el as HTMLImageElement) : el.querySelector('img');
      const s = img?.getAttribute('src');
      if (s && !dom.includes(s)) dom.push(s);
    }
    expect(document.querySelectorAll('[data-lb]').length).toBe(0);
    expect(list().srcs).toEqual(dom.map((x) => x.slice(0, 24)));
    expect(list().labels.every((l) => l === '')).toBe(true);
    expect(document.querySelectorAll('#lbStrip button').length).toBe(dom.length);
    expect(document.querySelectorAll('#lbStrip .lb-chip').length).toBe(0);
    key('ArrowRight');
    expect(shown()).toBe(dom[1]);
  });

  it('the viewer goes category by category: hero and cover pictures stand inside their category, steps and findings with theirs', async () => {
    await open({
      fixture: {
        stepPhotos: { plan: ['ba', 'd'], stages: 3, steps: 3, loose: 2 },
        findingPhotos: { plan: [1, 1] },
        mutate: (f) => {
          f.c.heroId = 'ph3';
          f.photos.find((p) => p.id === 'ph1')!.cover = false;
          f.photos.find((p) => p.id === 'ph4')!.cover = true;
        },
      },
    });
    const l = list();
    const all = items();
    expect(l.srcs).toEqual(all.map((x) => x.src.slice(0, 24)));
    // every label's pictures are together, and the labels follow the specialty's category order
    const labels = l.labels;
    const seq = labels.filter((x, i) => i === 0 || x !== labels[i - 1]);
    expect(seq).toEqual([...new Set(labels)]);
    expect(seq).toEqual(['Extraoral (face)', 'Intraoral', 'Panoramic (OPG)', 'Cephalometric (lateral)', 'Tracing / superimposition', 'Diagnosis photos', 'Treatment-step photos']);
    expect(labels.filter((x) => x === 'Treatment-step photos').length).toBe(5);
    // the hero (a cephalometric picture) opens in the cephalometric place, not first
    const hero = document.querySelector('.hero-img img')!;
    expect(all.findIndex((x) => x.src === hero.getAttribute('src'))).toBe(3);
    expect(all[3]!.label).toBe('Cephalometric (lateral)');
    // the page opens the picture that was tapped: first in the page (the hero) is number 3 of the list
    expect(list().at).toBe(3);
  });

  it('shows an Arabic page with its own words and a right-to-left strip', async () => {
    await open({ lang: 'ar' });
    const strip = document.getElementById('lbStrip')!;
    expect(strip.getAttribute('dir')).toBe('rtl');
    expect(strip.getAttribute('aria-label')).toBe('كل الصور');
    expect(strip.querySelector('button')!.getAttribute('aria-label')).toMatch(/صورة 1 من \d+$/);
    expect(document.getElementById('lbStage')!.getAttribute('dir')).toBe('ltr');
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
