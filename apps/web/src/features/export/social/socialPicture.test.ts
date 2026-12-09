import { describe, expect, it } from 'vitest';
import { buildLivePreviewContext, type DeckContext } from '../context';
import { approxMeasure } from '../preview/measure';
import { fakeThumbs, fixtureCase } from '../preview/fixtures';
import { madeWith } from '../madeWith';
import type { Rasterize } from '../stories/makeStories';
import { addressText, buildSocialSlide, drawnTexts, madeWithLead } from './socialPicture';
import { pictureFromContext } from './makeSocialPicture';
import { SOCIAL_SIZES } from './socialLayout';

const LOGO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const FOOTER_ON = madeWith('en', 'https://casecapture.pro');

function ctxFor(opts: { lang?: 'en' | 'ar'; brand?: boolean; made?: boolean; style?: string; mutate?: (f: ReturnType<typeof fixtureCase>) => void } = {}): DeckContext {
  const f = fixtureCase('cosmetic', { lang: opts.lang ?? 'en' });
  f.c.output = { ...f.c.output, ...(opts.style ? { style: opts.style } : {}) };
  f.c.casetype = f.c.casetype || 'Smile makeover';
  f.c.beforeIds = [f.photos[0].id];
  f.c.afterIds = [f.photos[3].id];
  opts.mutate?.(f);
  const brand = opts.brand === false ? undefined : { clinic: 'Smile Dental Clinic', logoDataUrl: LOGO };
  const ctx = buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos), brand, watermark: null });
  return { ...ctx, madeWith: opts.made === false ? null : madeWith(opts.lang ?? 'en', 'https://casecapture.pro') };
}

const texts = (ctx: DeckContext, shape: 'square' | 'story' = 'square', copy = { title: 'Smile makeover', subtitle: 'Whitening and bonding' }) => {
  const f = ctx.photos;
  return buildSocialSlide(ctx, { shape, before: f[0], after: f[3], copy }, approxMeasure);
};

describe('what is drawn', () => {
  it('square post: the clinic, the doctor, BEFORE and AFTER, the title, the address and the Made-with line', () => {
    const slide = texts(ctxFor());
    const t = drawnTexts(slide.ops);
    expect(t).toContain('Smile Dental Clinic');
    expect(t).toContain('Dr. Sara Hassan');
    expect(t).toContain('BEFORE');
    expect(t).toContain('AFTER');
    expect(t).toContain('Smile makeover');
    expect(t).toContain('Whitening and bonding');
    expect(t).toContain('casecapture.pro');
    expect(t.join(' ')).toContain('Made with');
    // two photos and the logo and the wordmark
    const images = slide.ops.filter((o) => o[0] === 'image').map((o) => o[1]);
    expect(images.length).toBe(4);
    expect(images.some((i) => i.data === LOGO)).toBe(true);
    expect(images.some((i) => /wordmark/.test(i.data))).toBe(true);
    expect(slide.background).toBe(ctxFor().C.dark);
  });

  it('story: the same words on the same look', () => {
    const t = drawnTexts(texts(ctxFor(), 'story').ops);
    for (const w of ['Smile Dental Clinic', 'BEFORE', 'AFTER', 'Smile makeover', 'casecapture.pro']) expect(t).toContain(w);
  });

  it('prints the plain address only, never a link to the case, never the sign-up path', () => {
    for (const shape of ['square', 'story'] as const) {
      const all = JSON.stringify(texts(ctxFor(), shape).ops);
      expect(all).not.toMatch(/register|\/c\/|#k=|https?:/);
      expect(all).toContain('casecapture.pro');
    }
    expect(addressText('https://casecapture.pro/register?src=file')).toBe('casecapture.pro');
    expect(addressText('http://localhost:5362/register?src=file')).toBe('localhost:5362');
  });

  it('draws the clinic logo only when there is one, and the clinic name only when there is one', () => {
    const none = texts(ctxFor({ brand: false }));
    expect(drawnTexts(none.ops)).not.toContain('Smile Dental Clinic');
    expect(none.ops.filter((o) => o[0] === 'image').some((o) => o[1].data === LOGO)).toBe(false);
  });
});

describe('the Made-with rule (always on the free trial, switchable on a paid plan)', () => {
  it('a file that carries the line has the address and the line; one that does not has neither', () => {
    const on = drawnTexts(texts(ctxFor({ made: true })).ops).join('|');
    expect(on).toContain('casecapture.pro');
    expect(on).toContain('Made with');
    const off = texts(ctxFor({ made: false }));
    const offText = drawnTexts(off.ops).join('|');
    expect(offText).not.toContain('casecapture');
    expect(offText).not.toContain('Made with');
    expect(JSON.stringify(off.ops)).not.toContain('wordmark');
  });
  it('splits the line from the name so the wordmark can follow it', () => {
    expect(madeWithLead('Made with CaseCapture')).toEqual({ text: 'Made with', wordmark: true });
    expect(madeWithLead('Something else')).toEqual({ text: 'Something else', wordmark: false });
    expect(FOOTER_ON.line).toBe('Made with CaseCapture');
  });
});

describe('nothing about the patient is ever drawn', () => {
  const secret = (f: ReturnType<typeof fixtureCase>) => {
    f.c.patient = { ...f.c.patient, name: 'Layla Nasser', age: '41', fileNo: 'FILE-77231', dob: '1985-06-30', cc: 'Layla wants whiter teeth', gender: 'Female' };
  };
  for (const shape of ['square', 'story'] as const)
    for (const lang of ['en', 'ar'] as const) {
      it(`${shape} ${lang}: no name, age, file number, birth date or complaint in any text, any image address or the file`, async () => {
        const ctx = ctxFor({ lang, mutate: secret });
        const out: { svg: string }[] = [];
        const rasterize: Rasterize = async (svg) => {
          out.push({ svg });
          return new Blob([svg], { type: 'image/png' });
        };
        const pic = await pictureFromContext(ctx, { shape, beforeId: 'ph0', afterId: 'ph3', rasterize, measure: approxMeasure });
        const words = [...pic.texts, pic.caption, pic.name, pic.copy.title, pic.copy.subtitle].join('\n');
        for (const w of ['Layla', 'Nasser', '41', 'FILE-77231', '1985', 'whiter']) expect(words, w).not.toContain(w);
        // (the picture's own drawing has numbers for places and sizes, so only the words that name a person are looked for in it)
        for (const w of ['Layla', 'Nasser', 'FILE-77231', '1985-06-30', 'whiter']) expect(out[0].svg, w).not.toContain(w);
        expect(pic.name).toBe('Smile_Dental_Clinic_' + (shape === 'square' ? 'post' : 'story') + '.png');
      });
    }

  it('a name typed into a treatment step is taken out of the picture and the caption', async () => {
    const ctx = ctxFor({
      mutate: (f) => {
        secret(f);
        f.c.steps['0'] = [{ text: 'Whitening for Layla', hl: false }];
      },
    });
    const rasterize: Rasterize = async (svg) => new Blob([svg], { type: 'image/png' });
    const pic = await pictureFromContext(ctx, { shape: 'square', beforeId: 'ph0', afterId: 'ph3', rasterize, measure: approxMeasure });
    expect(`${pic.texts.join(' ')} ${pic.caption}`).not.toContain('Layla');
  });
});

describe('the finished picture', () => {
  const run = async (ctx: DeckContext, shape: 'square' | 'story') => {
    const calls: { svg: string; w: number; h: number; background: string }[] = [];
    const rasterize: Rasterize = async (svg, w, h, background) => {
      calls.push({ svg, w, h, background });
      return new Blob([svg], { type: 'image/png' });
    };
    const pic = await pictureFromContext(ctx, { shape, beforeId: 'ph0', afterId: 'ph3', rasterize, measure: approxMeasure });
    return { pic, calls };
  };
  it('is asked of the canvas at exactly its size, and the svg says so', async () => {
    for (const shape of ['square', 'story'] as const) {
      const { pic, calls } = await run(ctxFor(), shape);
      const size = SOCIAL_SIZES[shape];
      expect([calls[0].w, calls[0].h]).toEqual([size.px.w, size.px.h]);
      expect(calls[0].svg).toContain(`width="${size.px.w}"`);
      expect(calls[0].svg).toContain(`height="${size.px.h}"`);
      expect(calls[0].svg).toContain(`viewBox="0 0 ${size.w} ${size.h}"`);
      expect(pic).toMatchObject({ width: size.px.w, height: size.px.h, mime: 'image/png', shape });
      expect(pic.data).toBeInstanceOf(Blob);
    }
  });
  it('carries the case colours (any look the export used) and the two photos in order', async () => {
    const dark = await run(ctxFor({ style: 'dark' }), 'square');
    expect(dark.calls[0].background).toBe('0A0B0D');
    const social = await run(ctxFor({ style: 'social' }), 'square');
    expect(social.calls[0].background).toBe('134E4A');
    const svg = social.calls[0].svg;
    expect((svg.match(/<image /g) ?? []).length).toBeGreaterThanOrEqual(3); // two photos, the logo, the wordmark
    expect(svg.indexOf('blob:thumb-ph0')).toBeGreaterThan(-1);
    expect(svg.indexOf('blob:thumb-ph0')).toBeLessThan(svg.indexOf('blob:thumb-ph3'));
  });
  it('Arabic: right to left, the Arabic labels, the caption in Arabic', async () => {
    const { pic, calls } = await run(ctxFor({ lang: 'ar' }), 'square');
    expect(pic.texts).toContain('قبل');
    expect(pic.texts).toContain('بعد');
    expect(pic.caption).toContain('كل مريض مختلف');
    expect(calls[0].svg).toContain('direction');
    // the "before" photo is drawn to the right of the "after" photo
    const xs = [...calls[0].svg.matchAll(/<image[^>]*href="blob:thumb-(ph\d)"[^>]*? x="([\d.]+)"/g)].map((m) => [m[1], Number(m[2])] as const);
    const before = xs.find(([id]) => id === 'ph0');
    const after = xs.find(([id]) => id === 'ph3');
    if (before && after) expect(before[1]).toBeGreaterThan(after[1]);
  });
  it('needs a before and an after photo', async () => {
    const ctx = ctxFor({ mutate: (f) => ((f.c.beforeIds = []), (f.c.afterIds = []), (f.photos.length = 0)) });
    await expect(pictureFromContext(ctx, { shape: 'square', beforeId: 'x', afterId: 'y', rasterize: async () => new Blob(), measure: approxMeasure })).rejects.toThrow(/before and an after/);
  });
});
