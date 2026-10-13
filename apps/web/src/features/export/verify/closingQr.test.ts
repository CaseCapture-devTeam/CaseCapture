import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';
import { buildInteractiveHtml, footerLine } from '../html';
import { makeRecorder } from '../pdf/render';
import { buildDeck } from '../pptx/deck';
import { postprocessPptx } from '../pptx/postprocess';
import { madeWith } from '../madeWith';
import { buildClosingQr } from '../closingQr';
import { buildLivePreviewContext } from '../context';
import { buildPreviewDeck } from '../preview/buildPreview';
import { fakeThumbs, fixtureCase } from '../preview/fixtures';
import { flattenPages } from '../preview/types';
import { STYLE_IDS, type StyleId } from '../looks/exportStyles';
import { deckLabels } from '../labels';
import { qrMatrix } from '../../qr/qr';
import { deckFixture, type FixtureOptions } from './fixtures';

// building a whole deck takes seconds, more when the machine is busy
vi.setConfig({ testTimeout: 90000 });

const ORIGIN = 'https://casecapture.pages.dev';
const URL_EN = `${ORIGIN}/register?src=file`;
const HOST = 'casecapture.pages.dev/register?src=file';
/** 3 cm in inches: the least a code may measure on a 16:9 slide so a phone at the back of a lecture room can read it. */
const MIN_QR_IN = 3 / 2.54;
/** The footer bar of every slide starts here (inches). */
const FOOTER_TOP = 7.5 - 0.72;
const SLIDE_W = 13.333;

const LOOKS: (StyleId | 'classic')[] = ['classic', ...STYLE_IDS];

async function fixtureWith(o: FixtureOptions & { style?: StyleId | 'classic' }, withLine = true) {
  const { style, ...rest } = o;
  const f = deckFixture({
    ...rest,
    mutate: (fx) => {
      if (style && style !== 'classic') fx.c.output = { ...fx.c.output, style };
      rest.mutate?.(fx);
    },
    mutateCtx: (ctx) => {
      ctx.madeWith = withLine ? madeWith(o.lang, ORIGIN) : null;
      rest.mutateCtx?.(ctx);
    },
  });
  f.ctx.closingQr = await buildClosingQr(f.ctx.madeWith);
  return f;
}
function record(f: Awaited<ReturnType<typeof fixtureWith>>) {
  const rec = makeRecorder();
  buildDeck(f.ctx, rec);
  return rec;
}
type Op = unknown[];
const images = (slide: { _ops: Op[] }) => slide._ops.filter((o) => o[0] === 'image') as [string, { data: string; x: number; y: number; w: number; h: number }][];
const texts = (slide: { _ops: Op[] }) => slide._ops.filter((o) => o[0] === 'text') as [string, string | { text: string }[], { x: number; y: number; w: number; h: number; rtlMode?: boolean; fontSize: number }][];
const textOf = (o: ReturnType<typeof texts>[number]) => (typeof o[1] === 'string' ? o[1] : o[1].map((r) => r.text).join(''));

describe('the QR code of the sign-up link', () => {
  it('is made from the Made-with line of a file, with its short caption, a PNG, an SVG and the address', async () => {
    const qr = (await buildClosingQr(madeWith('en', ORIGIN)))!;
    expect(qr.url).toBe(URL_EN);
    expect(qr.caption).toBe('Scan to try it');
    expect(qr.png.startsWith('data:image/png;base64,')).toBe(true);
    expect(qr.svg).toContain('<svg');
    expect(qr.svg).toContain(`aria-label="Scan to try it: ${HOST}"`);
    expect(qr.modules).toBe(33 + 8); // version 4 (33 by 33) is the smallest grid this address fits in, plus the quiet zone
    const ar = (await buildClosingQr(madeWith('ar', ORIGIN)))!;
    expect(ar.caption).toBe(deckLabels('ar').scanToTry);
    expect(ar.caption).toBe('امسح وجرّب مجانًا');
  });

  it('opens exactly the sign-up link of the line (the squares are the address, nothing else)', async () => {
    const qr = (await buildClosingQr(madeWith('en', ORIGIN)))!;
    const m = await qrMatrix(URL_EN);
    // the same squares, drawn as the SVG the page shows: the dark area of the picture is the dark area of the code
    const dark = [...qr.svg.matchAll(/h(\d+)v1h-\d+z/g)].reduce((n, r) => n + Number(r[1]), 0);
    let expected = 0;
    for (let r = 0; r < m.size; r++) for (let c = 0; c < m.size; c++) if (m.dark(r, c)) expected++;
    expect(dark).toBe(expected);
  });

  it('is none without the line, and none for a shared page (its line has no code)', async () => {
    expect(await buildClosingQr(null)).toBeNull();
    expect(await buildClosingQr(undefined)).toBeNull();
    const shared = madeWith('en', ORIGIN, 'share');
    expect(shared.scan).toBeNull();
    expect(await buildClosingQr(shared)).toBeNull();
  });

  it('is made once per address and words', async () => {
    const a = buildClosingQr(madeWith('en', ORIGIN));
    const b = buildClosingQr(madeWith('en', ORIGIN));
    expect(await a).toBe(await b);
  });
});

describe.each(['en', 'ar'] as const)('the closing slide of the deck (%s)', (lang) => {
  for (const look of LOOKS) {
    it(`${look} look: one extra last slide, the code is at least 3 cm, black on white inside a white card, and everything is above the footer`, async () => {
      const f = await fixtureWith({ lang, style: look });
      const base = await fixtureWith({ lang, style: look }, false);
      const rec = record(f);
      const baseCount = record(base).slides.length;
      expect(rec.slides.length).toBe(baseCount + 1);
      // the code is on the last slide, once, and nowhere else
      const withCode = rec.slides.map((s, i) => ({ i, n: images(s).filter(([, o]) => o.data === f.ctx.closingQr!.png).length })).filter((x) => x.n > 0);
      expect(withCode).toEqual([{ i: rec.slides.length - 1, n: 1 }]);
      const last = rec.slides[rec.slides.length - 1]!;
      const [, img] = images(last).find(([, o]) => o.data === f.ctx.closingQr!.png)!;
      expect(img.w).toBeGreaterThanOrEqual(MIN_QR_IN);
      expect(img.h).toBeGreaterThanOrEqual(MIN_QR_IN);
      expect(img.w).toBeCloseTo(img.h, 6);
      expect(img.x).toBeGreaterThanOrEqual(0);
      expect(img.x + img.w).toBeLessThanOrEqual(SLIDE_W);
      expect(img.y).toBeGreaterThanOrEqual(0);
      expect(img.y + img.h).toBeLessThanOrEqual(FOOTER_TOP);
      // centred on the slide, on a white card that is bigger than the code (so it stays white also on a dark slide)
      expect(img.x + img.w / 2).toBeCloseTo(SLIDE_W / 2, 2);
      const card = (last._ops as Op[]).find((o) => o[0] === 'shape' && o[1] === 'roundRect') as [string, string, { x: number; y: number; w: number; h: number; fill: { color: string } }];
      expect(card[2].fill.color).toBe('FFFFFF');
      expect(card[2].x).toBeLessThan(img.x);
      expect(card[2].y).toBeLessThan(img.y);
      expect(card[2].x + card[2].w).toBeGreaterThan(img.x + img.w);
      expect(card[2].y + card[2].h).toBeGreaterThan(img.y + img.h);
      // the three words and the line under it: inside the slide, above the footer, big enough to read, nothing overlapping the code
      const words = texts(last).find((o) => textOf(o) === f.ctx.L.scanToTry)!;
      const line = texts(last).find((o) => textOf(o) === `${f.ctx.madeWith!.line} · ${HOST}`)!;
      for (const o of [words, line]) {
        expect(o[2].x).toBeGreaterThanOrEqual(0);
        expect(o[2].x + o[2].w).toBeLessThanOrEqual(SLIDE_W);
        expect(o[2].y + o[2].h).toBeLessThanOrEqual(FOOTER_TOP);
        expect(o[2].y).toBeGreaterThanOrEqual(card[2].y + card[2].h);
        expect(!!o[2].rtlMode).toBe(lang === 'ar');
      }
      expect(words[2].fontSize).toBeGreaterThanOrEqual(24);
      // the footer of the slide is the same footer as every slide's (clinic, wordmark, the sign-up line)
      expect(texts(last).some((o) => textOf(o).includes(HOST) && o[2].fontSize <= 8)).toBe(true);
    });
  }

  it('the other slides keep their footers as they were: the code is not in any footer', async () => {
    const f = await fixtureWith({ lang });
    const rec = record(f);
    for (const s of rec.slides.slice(0, -1)) expect(images(s).some(([, o]) => o.data === f.ctx.closingQr!.png)).toBe(false);
    expect(rec.slides.slice(0, -1).filter((s) => texts(s).some((o) => textOf(o).includes(f.ctx.L.scanToTry)))).toHaveLength(0);
  });

  it('is not made at all without the sign-up line (the free trial always has it, a paid plan can switch it off)', async () => {
    const f = await fixtureWith({ lang }, false);
    expect(f.ctx.closingQr).toBeNull();
    const rec = record(f);
    expect(rec.slides.some((s) => images(s).some(([, o]) => /^data:image\/png/.test(o.data) && o.w >= MIN_QR_IN && Math.abs(o.w - o.h) < 1e-9 && o.y < 1))).toBe(false);
    expect(rec.slides.flatMap((s) => texts(s)).some((o) => textOf(o) === deckLabels(lang).scanToTry)).toBe(false);
  });
});

describe('the closing slide in the slide preview', () => {
  const previewFor = async (lang: 'en' | 'ar') => {
    const f = fixtureCase('ortho', { lang });
    const closingQr = await buildClosingQr(madeWith(lang, ORIGIN));
    const ctx = buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos), closingQr });
    return { deck: buildPreviewDeck(ctx), ctx, closingQr: closingQr! };
  };

  it('is the last page of the preview, as its own entry that is not in the slide list', async () => {
    const { deck, closingQr } = await previewFor('en');
    const last = deck.sections[deck.sections.length - 1]!;
    expect(last.entry).toMatchObject({ id: 'closing', kind: 'closing', hidden: false, title: 'Scan to try it', pages: 1 });
    expect(last.slides).toHaveLength(1);
    expect(last.slides[0]!.ops.some((o) => o[0] === 'image' && o[1].data === closingQr.png)).toBe(true);
    const pages = flattenPages(deck, false);
    expect(pages[pages.length - 1]!.entry.id).toBe('closing');
    expect(deck.sections.filter((s) => s.entry.id === 'closing')).toHaveLength(1);
  });

  it('is in the Arabic preview too, and not in the preview of a case whose file carries no line', async () => {
    const { deck } = await previewFor('ar');
    expect(deck.sections[deck.sections.length - 1]!.entry.title).toBe('امسح وجرّب مجانًا');
    const f = fixtureCase('ortho', { lang: 'en' });
    const plain = buildPreviewDeck(buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos) }));
    expect(plain.sections.some((s) => s.entry.id === 'closing')).toBe(false);
  });
});

describe.each(['en', 'ar'] as const)('the closing block of the web page (%s)', (lang) => {
  const closingOf = (html: string) => /<section class="sec closing"[\s\S]*?<\/section>/.exec(html)![0];

  it('holds the code in a white card with the three words and the address, between the clinic and the CaseCapture mark', async () => {
    const f = await fixtureWith({ lang });
    const html = await buildInteractiveHtml(f.ctx);
    const closing = closingOf(html);
    const doc = new DOMParser().parseFromString(closing, 'text/html');
    const card = doc.querySelector('a.ccqr')!;
    expect(card.getAttribute('href')).toBe(URL_EN);
    expect(card.getAttribute('rel')).toBe('noopener');
    expect(card.querySelector('svg[role="img"]')).not.toBeNull();
    expect(card.querySelector('svg')!.getAttribute('aria-label')).toBe(`${deckLabels(lang).scanToTry}: ${HOST}`);
    expect(card.querySelector('b')!.textContent).toBe(deckLabels(lang).scanToTry);
    expect(card.querySelector('span[dir="ltr"]')!.textContent).toBe(HOST);
    expect(closing.indexOf('class="ccqr"')).toBeGreaterThan(closing.indexOf('class="thanks"'));
    expect(closing.indexOf('class="ccqr"')).toBeLessThan(closing.indexOf('class="cclogo"'));
    expect(closing.indexOf('class="cclogo"')).toBeLessThan(closing.indexOf('class="madewith"'));
    expect(html.split('class="ccqr"').length - 1).toBe(1);
  });

  it('is black on a white card whatever the look of the page, with logical spacing and a visible focus ring', async () => {
    const f = await fixtureWith({ lang, style: 'dark' });
    const html = await buildInteractiveHtml(f.ctx);
    const rule = /\.ccqr\{[^}]*\}/.exec(html)![0];
    expect(rule).toContain('background:#fff');
    expect(rule).toContain('color:#0b1220');
    expect(rule).toContain('padding-inline-end');
    expect(rule).not.toMatch(/(margin|padding)-(left|right)/);
    expect(html).toMatch(/\.ccqr:focus-visible\{outline:3px/);
  });

  it('is not in the fixed footer, and the footer keeps its link only', async () => {
    const f = await fixtureWith({ lang });
    const footer = footerLine(f.ctx);
    expect(footer).not.toContain('ccqr');
    expect(footer).not.toContain('<svg');
  });

  it('is not there without the sign-up line, nor on a shared page (its line asks for no code)', async () => {
    const off = await fixtureWith({ lang }, false);
    expect(await buildInteractiveHtml(off.ctx)).not.toContain('ccqr"');
    const shared = await fixtureWith({ lang });
    shared.ctx.madeWith = madeWith(lang, ORIGIN, 'share');
    shared.ctx.closingQr = await buildClosingQr(shared.ctx.madeWith);
    expect(await buildInteractiveHtml(shared.ctx)).not.toContain('class="ccqr"');
    // a code with no line is never printed either
    const orphan = await fixtureWith({ lang });
    orphan.ctx.madeWith = null;
    expect(await buildInteractiveHtml(orphan.ctx)).not.toContain('class="ccqr"');
  });
});

describe('PowerPoint file', () => {
  it('has the code only on the last slide, as a picture that opens the sign-up address, and no other slide carries a code', async () => {
    const f = await fixtureWith({ lang: 'en', mutateCtx: (ctx) => void (ctx.brand = { ...ctx.brand, logoDataUrl: null }) });
    const { default: PptxGenJS } = await import('pptxgenjs');
    const pptx = new PptxGenJS();
    pptx.defineLayout({ name: 'W', width: 13.333, height: 7.5 });
    pptx.layout = 'W';
    buildDeck(f.ctx, pptx);
    const zip = await JSZip.loadAsync(await postprocessPptx((await pptx.write({ outputType: 'arraybuffer' })) as ArrayBuffer, f.c.output.transition));
    const slideNames = Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => Number(/(\d+)\.xml/.exec(a)![1]) - Number(/(\d+)\.xml/.exec(b)![1]));
    const alt = `Scan to try it: ${HOST}`;
    const having: string[] = [];
    for (const n of slideNames) if ((await zip.file(n)!.async('string')).includes(alt)) having.push(n);
    expect(having).toEqual([slideNames[slideNames.length - 1]]);
    const lastXml = await zip.file(slideNames[slideNames.length - 1]!)!.async('string');
    const rels = await zip.file(slideNames[slideNames.length - 1]!.replace('slides/', 'slides/_rels/') + '.rels')!.async('string');
    expect(lastXml).toContain('<p:pic>');
    expect(lastXml).toMatch(/<a:hlinkClick r:id="rId\d+"/);
    expect(rels).toContain(`Target="${URL_EN}" TargetMode="External"`);
    expect(rels).toMatch(/Type="http:\/\/schemas.openxmlformats.org\/officeDocument\/2006\/relationships\/image" Target="\.\.\/media\/[^"]+\.png"/);
  });
});

describe.each(['en', 'ar'] as const)('PDF file (%s)', (lang) => {
  it('has one more page with the code and the three words, and draws it without a warning', async () => {
    const { renderPdf } = await import('../pdf/render');
    const { loadFontFromDisk } = await import('./fixtures');
    const { pdfPageTexts } = await import('./pdfText');
    const f = await fixtureWith({ lang, mutateCtx: (ctx) => void (ctx.brand = { ...ctx.brand, logoDataUrl: null }) });
    const rec = record(f);
    const out = await renderPdf(rec, { loadFont: loadFontFromDisk });
    expect(out.warnings).toEqual([]);
    const pages = await pdfPageTexts(out.bytes);
    expect(pages).toHaveLength(rec.slides.length);
    const last = pages[pages.length - 1]!.replace(/\s+/g, '');
    expect(last).toContain(HOST);
    if (lang === 'en') expect(last).toContain('Scantotryit');
  });
});
