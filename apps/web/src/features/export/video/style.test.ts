import { describe, expect, it } from 'vitest';
import { FONT_AR, FONT_SANS, FONT_SERIF, VIDEO_STYLES, VIDEO_STYLE_IDS, contrastOf, isStyleId, resolveStyle, textPairs, type VideoStyleId } from './style';

/** Brand colours of all kinds: a pale yellow, a black, a white, a mid grey, a vivid red, a dark blue, a neon green. */
const BRANDS = [
  null,
  { accent: '#f2c94c', deep: '#7a6526' },
  { accent: '#000000', deep: '#000000' },
  { accent: '#ffffff', deep: '#ffffff' },
  { accent: '#808080', deep: '#404040' },
  { accent: '#ff0000', deep: '#800000' },
  { accent: '#0b3c7d', deep: '#061e3e' },
  { accent: '#39ff14', deep: '#1c8008' },
  { accent: '#0780a6', deep: '#033f53' },
];

const FIRST_FOUR = VIDEO_STYLE_IDS.slice(0, 4);

describe('the looks', () => {
  it('are clean, bold, elegant and warm, then big moving words, journey map, phone and documentary, each with a plain name in both languages', () => {
    expect([...VIDEO_STYLE_IDS]).toEqual(['clean', 'bold', 'elegant', 'warm', 'words', 'journey', 'phone', 'documentary']);
    for (const id of VIDEO_STYLE_IDS) {
      const s = VIDEO_STYLES[id];
      expect(s.id).toBe(id);
      expect(s.name.en.length).toBeGreaterThan(3);
      expect(s.name.ar.length).toBeGreaterThan(3);
      expect(s.blurb.en.length).toBeGreaterThan(10);
      expect(s.blurb.ar.length).toBeGreaterThan(10);
      expect(isStyleId(id)).toBe(true);
    }
    expect(isStyleId('fancy')).toBe(false);
  });

  it('really differ: light and dark, quick and slow, different transitions and titles', () => {
    const S = VIDEO_STYLES;
    expect(S.elegant.dark).toBe(true);
    expect([S.clean, S.bold, S.warm].every((s) => !s.dark)).toBe(true);
    expect(S.bold.pace).toBeLessThan(S.clean.pace);
    expect(S.elegant.pace).toBeGreaterThan(S.clean.pace);
    expect(S.bold.transition.seconds).toBeLessThan(S.elegant.transition.seconds);
    expect(new Set(FIRST_FOUR.map((id) => S[id].transition.kind)).size).toBe(4);
    expect(new Set(FIRST_FOUR.map((id) => S[id].title)).size).toBe(4);
    expect(S.bold.titleScale).toBeGreaterThan(S.clean.titleScale);
    expect(S.elegant.fonts.title).toBe('serif');
  });
});

describe('a look with the clinic brand colours', () => {
  for (const id of VIDEO_STYLE_IDS) {
    for (const lang of ['en', 'ar'] as const) {
      BRANDS.forEach((brand, bi) => {
        it(`${id} / ${lang} / brand ${bi}: every pair of colours that carries text is readable`, () => {
          const r = resolveStyle(id as VideoStyleId, brand, lang);
          for (const p of textPairs(r)) expect(contrastOf(p.fg, p.bg), `${p.name} (${p.fg} on ${p.bg})`).toBeGreaterThanOrEqual(p.min);
        });
      });
    }
  }

  it('takes the brand accent (made readable) when there is one, and the look own colour when there is none', () => {
    const own = resolveStyle('clean', null, 'en');
    expect(own.colors.accent).toBe('#0780a6');
    const brand = resolveStyle('clean', { accent: '#7a1fa2', deep: '#2a0b38' }, 'en');
    expect(brand.colors.accent).toBe('#7a1fa2');
    expect(brand.colors.deep).toBe('#2a0b38');
    // the warm look keeps its terracotta only until the clinic brings its own colour
    expect(resolveStyle('warm', null, 'en').colors.accent).not.toBe(brand.colors.accent);
  });

  it('writes Arabic in the Arabic font and right to left, English in the look own font', () => {
    expect(resolveStyle('elegant', null, 'ar')).toMatchObject({ rtl: true, titleFont: FONT_AR, bodyFont: FONT_AR });
    expect(resolveStyle('elegant', null, 'en')).toMatchObject({ rtl: false, titleFont: FONT_SERIF, bodyFont: FONT_SANS });
    expect(resolveStyle('clean', null, 'en').titleFont).toBe(FONT_SANS);
  });

  it('refuses a colour that is not #rrggbb and uses the look own instead', () => {
    const r = resolveStyle('clean', { accent: 'red', deep: 'rgb(1,2,3)' }, 'en');
    expect(r.colors.accent).toBe('#0780a6');
    expect(r.colors.deep).toBe('#0b3c7d');
  });

  it('keeps white text readable on the opening and the closing card in every look', () => {
    for (const id of VIDEO_STYLE_IDS) {
      for (const brand of BRANDS) {
        const c = resolveStyle(id, brand, 'en').colors;
        expect(contrastOf('#ffffff', c.heroA)).toBeGreaterThanOrEqual(4.5);
        expect(contrastOf('#ffffff', c.heroB)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
