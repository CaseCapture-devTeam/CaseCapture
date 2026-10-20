import { beforeAll, describe, expect, it, vi } from 'vitest';
import { buildPreviewContext } from '../context';
import { deckFixture, type FixtureOptions } from '../verify/fixtures';
import { buildInteractiveHtml } from './index';
import { packPair, pageInLanguage, pageLanguages, withoutSecondLanguage } from './langPair';

vi.setConfig({ testTimeout: 60000 });

async function page(lang: 'en' | 'ar', more: Partial<FixtureOptions> = {}): Promise<string> {
  const f = deckFixture({ lang, ...more });
  const ctx = buildPreviewContext(f.c, f.sp, f.photos);
  ctx.photos = f.ctx.photos;
  ctx.stepBucket = f.ctx.stepBucket;
  ctx.brand = f.ctx.brand;
  ctx.assets = f.ctx.assets;
  ctx.watermark = f.ctx.watermark;
  return buildInteractiveHtml(ctx, { compact: true, bilingual: true });
}

const FIXTURES: Array<[string, Partial<FixtureOptions>]> = [
  ['a plain case', {}],
  ['a case with a started journey and pictures on its steps', { journey: { stages: 4 }, stepPhotos: {} }],
  ['a case with pictures on its findings and a team', { findingPhotos: {}, journey: { stages: 3 }, team: 3 }],
];

describe.each(FIXTURES)('a page in two languages: %s', (_name, more) => {
  let en = '';
  let ar = '';
  let packed = '';
  beforeAll(async () => {
    en = await page('en', more);
    ar = await page('ar', more);
    packed = packPair(en, ar, { primary: 'en', other: 'ar' });
  });

  it('is really paired (the fixtures are the kind of case the share dialog makes)', () => {
    expect(pageLanguages(packed)).toEqual({ primary: 'en', other: 'ar' });
  });

  it('gives back the English page exactly, and the Arabic page exactly (nothing lost, nothing added)', () => {
    expect(pageInLanguage(packed, 'en')).toBe(en);
    expect(pageInLanguage(packed, 'ar')).toBe(ar);
    expect(withoutSecondLanguage(packed)).toBe(en);
  });

  it('writes every picture once: the second language adds words and layout, not photos', () => {
    const pictures = (en.match(/data:image\/[a-z]+;base64,[A-Za-z0-9+/=]+/g) ?? []).filter((x, i, a) => a.indexOf(x) === i);
    const total = pictures.reduce((n, p) => n + p.length, 0);
    for (const p of pictures) expect(packed.split(p).length - 1, 'a picture appears once more than in the single page').toBeLessThanOrEqual(en.split(p).length - 1);
    const growth = packed.length - en.length;
    expect(growth, `growth ${growth} of ${en.length} (pictures ${total})`).toBeLessThan(ar.length * 0.5);
  });

  it('keeps the dentist\'s own words as typed in the second language', () => {
    const typed = pageInLanguage(packed, 'ar');
    expect(typed).toContain('dir="rtl"');
    expect(typed).toContain('lang="ar"');
    expect(pageInLanguage(packed, 'en')).not.toContain('dir="rtl"');
  });
});

describe('a page that holds one language', () => {
  it('has no second language, is returned as it is, and cannot be mistaken for a pair', async () => {
    const en = await page('en');
    expect(pageLanguages(en)).toBeNull();
    expect(pageInLanguage(en, 'ar')).toBe(en);
    expect(pageInLanguage(en, 'en')).toBe(en);
    expect(withoutSecondLanguage(en)).toBe(en);
  });

  it('keeps a picture only the second copy has inside the block, and stays one page when a placeholder was typed into the text', async () => {
    const en = await page('en');
    const ar = await page('ar');
    const stranger = ar.replace(/(<img src=")data:image\/png;base64,[A-Za-z0-9+/=]+(" data-own="0")/, '$1data:image/png;base64,AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA$2');
    expect(pageInLanguage(packPair(en, stranger, { primary: 'en', other: 'ar' }), 'ar')).toBe(stranger);
    expect(packPair(en, ar.replace('</body>', '<p>@@URI:3@@</p></body>'), { primary: 'en', other: 'ar' })).toBe(en);
    expect(packPair(en, ar.replace('</body>', '<p></p></body>'), { primary: 'en', other: 'ar' })).toBe(en);
  });
});
