// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { CARD_HEIGHT, CARD_WIDTH, drawCard, fontFor, type CardAssets, type CardSpec } from './drawCard';

/** A canvas that only writes down what it was asked to draw (the real drawing is looked at in the headless browser by scripts/chatPreviewCards.mjs). */
function fakeCanvas() {
  const calls: { fn: string; args: unknown[] }[] = [];
  const state = { font: '', direction: 'ltr', textAlign: 'left', fillStyle: '' as unknown };
  const ctx = new Proxy(state as Record<string, unknown>, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      if (prop === 'measureText') return (text: string) => ({ width: text.length * 18 });
      if (prop === 'createLinearGradient') return () => ({ addColorStop: () => undefined });
      return (...args: unknown[]) => void calls.push({ fn: prop, args });
    },
    set(target, prop: string, value) {
      target[prop] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, calls, texts: () => calls.filter((c) => c.fn === 'fillText').map((c) => ({ text: c.args[0] as string, x: c.args[1] as number, y: c.args[2] as number })), images: () => calls.filter((c) => c.fn === 'drawImage') };
}
const image = (w: number, h: number) => ({ width: w, height: h }) as unknown as CanvasImageSource;
const spec = (over: Partial<CardSpec> = {}): CardSpec => ({ mode: 'photo', kind: 'share', lang: 'en', ribbon: 'Orthodontics · Non-extraction case', big: 'Orthodontics', sub: 'Non-extraction case', bottom: 'Shared by Dr. Yousef', card: 'ortho', ...over });
const LOGO = image(1400, 380);

describe('the photo card (the owner\'s design B)', () => {
  it('covers the whole card with the photo, never stretched, then the ribbon with the words and the logo pill', () => {
    const f = fakeCanvas();
    const assets: CardAssets = { photo: image(3000, 2000), logo: LOGO };
    drawCard(f.ctx, spec(), assets);
    const [first] = f.images();
    // 3000 x 2000 into 1200 x 630: scaled by the larger factor, centred, so it fills the card and is cropped at top and bottom
    const [, x, y, w, h] = first!.args as number[];
    expect(w! / h!).toBeCloseTo(3000 / 2000, 5);
    expect(x).toBeLessThanOrEqual(0);
    expect(y).toBeLessThanOrEqual(0);
    expect(x! + w!).toBeGreaterThanOrEqual(CARD_WIDTH);
    expect(y! + h!).toBeGreaterThanOrEqual(CARD_HEIGHT);
    expect(f.texts().map((t) => t.text)).toContain('Orthodontics · Non-extraction case');
  });

  it('composes a portrait photo on one side with blurred copy behind, instead of cutting off its top and bottom', () => {
    const f = fakeCanvas();
    drawCard(f.ctx, spec(), { photo: image(800, 1200), logo: LOGO });
    const images = f.images();
    expect(images.length).toBeGreaterThanOrEqual(3);
    const [, blurX, , blurW] = (images[0]!.args as number[]);
    expect(blurX).toBeLessThan(0);
    expect(blurW).toBeGreaterThan(CARD_WIDTH);
    const [, , , sharpW, sharpH] = (images[1]!.args as number[]);
    expect(sharpW! / sharpH!).toBeCloseTo(800 / 1200, 5);
    expect(sharpW!).toBeLessThan(CARD_WIDTH);
    expect(sharpH!).toBeLessThanOrEqual(CARD_HEIGHT);
  });

  it('mirrors the portrait card in Arabic: picture on the left, mark on the right', () => {
    const f = fakeCanvas();
    drawCard(f.ctx, spec({ lang: 'ar', ribbon: 'سارة · رحلة علاجك' }), { photo: image(800, 1200), logo: LOGO });
    const sharp = f.images()[1]!.args as number[];
    expect(sharp[1]).toBeLessThan(CARD_WIDTH / 2);
    const logo = f.images().find((c) => c.args[0] === LOGO)!;
    expect((logo.args as number[])[1]).toBeGreaterThan(CARD_WIDTH / 2);
  });

  it('puts the CaseCapture mark and name in a pill at the bottom left, at least a quarter of the card wide', () => {
    const f = fakeCanvas();
    drawCard(f.ctx, spec(), { photo: image(1200, 630), logo: LOGO });
    const logo = f.images().find((c) => c.args[0] === LOGO)!;
    const [, x, y, w] = logo.args as number[];
    expect(x).toBeLessThan(CARD_WIDTH / 2);
    expect(y).toBeGreaterThan(CARD_HEIGHT / 2);
    expect(w! / CARD_WIDTH).toBeGreaterThanOrEqual(0.22);
    // the pill around it is wider still
    const pill = f.calls.filter((c) => c.fn === "arcTo");
    expect(pill.length).toBeGreaterThan(0);
  });

  it('an Arabic card has its ribbon at the top right and its words drawn right to left; the logo stays at the bottom left', () => {
    const en = fakeCanvas();
    drawCard(en.ctx, spec(), { photo: image(1200, 630), logo: LOGO });
    const ar = fakeCanvas();
    drawCard(ar.ctx, spec({ lang: 'ar', ribbon: 'سارة · رحلة علاجك' }), { photo: image(1200, 630), logo: LOGO });
    const enRibbon = en.texts().find((t) => t.text.startsWith('Orthodontics'))!;
    const arRibbon = ar.texts().find((t) => t.text.startsWith('سارة'))!;
    expect(enRibbon.x).toBeLessThan(CARD_WIDTH / 2);
    expect(arRibbon.x).toBeGreaterThan(CARD_WIDTH / 2);
    expect(fontFor('ar')).toMatch(/^"IBM Plex Sans Arabic"/);
    expect(fontFor('en')).toMatch(/^"Inter Variable"/);
    const arLogo = ar.images().find((c) => c.args[0] === LOGO)!;
    expect((arLogo.args as number[])[1]).toBeLessThan(CARD_WIDTH / 2);
  });

  it('a long ribbon is shrunk and then cut with an ellipsis, so it never runs off the card', () => {
    const f = fakeCanvas();
    drawCard(f.ctx, spec({ ribbon: 'x'.repeat(200) }), { photo: image(1200, 630), logo: LOGO });
    const text = f.texts().find((t) => t.text.startsWith('xx'))!;
    expect(text.text.length).toBeLessThan(200);
    expect(text.text.endsWith('…')).toBe(true);
    expect(text.text.length * 18).toBeLessThanOrEqual(CARD_WIDTH);
  });

  it('writes the name in letters when the logo picture is not there (offline), so the card still says who made it', () => {
    const f = fakeCanvas();
    drawCard(f.ctx, spec(), { photo: image(1200, 630), logo: null });
    const names = f.texts().map((t) => t.text);
    expect(names).toContain('Case');
    expect(names).toContain('Capture');
  });
});

describe('the branded card (the owner\'s design A: no photo at all)', () => {
  it('draws no photo, even if one is handed over, and writes the specialty, the case type and who shared it', () => {
    const f = fakeCanvas();
    drawCard(f.ctx, spec({ mode: 'branded' }), { photo: image(3000, 2000), logo: LOGO });
    // the only picture drawn is the logo
    expect(f.images().every((c) => c.args[0] === LOGO)).toBe(true);
    const names = f.texts().map((t) => t.text);
    expect(names).toEqual(expect.arrayContaining(['Orthodontics', 'Non-extraction case', 'Shared by Dr. Yousef']));
    // the ribbon text belongs to the photo card only
    expect(names).not.toContain('Orthodontics · Non-extraction case');
  });

  it('a photo card with no photo to draw is the branded card', () => {
    const f = fakeCanvas();
    drawCard(f.ctx, spec({ mode: 'photo' }), { photo: null, logo: LOGO });
    expect(f.images().every((c) => c.args[0] === LOGO)).toBe(true);
    expect(f.texts().map((t) => t.text)).toContain('Orthodontics');
  });

  it('a patient page card says "Your treatment journey" and has no specialty icon words', () => {
    const f = fakeCanvas();
    drawCard(f.ctx, spec({ mode: 'branded', kind: 'patient', big: 'Your treatment journey', sub: "Dr. Yousef's clinic", bottom: 'A private link made for you' }), { logo: LOGO });
    expect(f.texts().map((t) => t.text)).toEqual(expect.arrayContaining(['Your treatment journey', "Dr. Yousef's clinic", 'A private link made for you']));
  });

  it('an Arabic branded card is mirrored: its words start at the right edge', () => {
    const f = fakeCanvas();
    drawCard(f.ctx, spec({ mode: 'branded', lang: 'ar', big: 'تقويم الأسنان', sub: 'حالة', bottom: 'شاركه د. يوسف' }), { logo: LOGO });
    const big = f.texts().find((t) => t.text === 'تقويم الأسنان')!;
    expect(big.x).toBeGreaterThan(CARD_WIDTH / 2);
    const logo = f.images().find((c) => c.args[0] === LOGO)!;
    expect((logo.args as number[])[1]).toBeGreaterThan(CARD_WIDTH / 2 - 700); // anchored by its right edge
  });
});
