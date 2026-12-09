import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';

// building a whole deck takes seconds, more when the machine is busy
vi.setConfig({ testTimeout: 60000 });
import { buildInteractiveHtml } from '../html';
import { deckLabels } from '../labels';
import { CHIP_DASH } from '../journeyPlan';
import { buildDeck } from '../pptx/deck';
import { postprocessPptx } from '../pptx/postprocess';
import { makeRecorder, renderPdf } from '../pdf/render';
import { deckFixture, loadFontFromDisk } from './fixtures';
import { pdfPageTexts } from './pdfText';

const arabicWords = (s: string) => s.normalize('NFKC').split(/[^؀-ۿ]+/).filter((w) => w.length > 1);
const letters = (w: string) => [...w].sort().join('');
const hasWord = (page: string, word: string) => arabicWords(page).some((w) => w === word || letters(w) === letters(word));

async function buildPptx(o: Parameters<typeof deckFixture>[0]) {
  const f = deckFixture(o);
  const { default: PptxGenJS } = await import('pptxgenjs');
  const pptx = new PptxGenJS();
  pptx.defineLayout({ name: 'W', width: 13.333, height: 7.5 });
  pptx.layout = 'W';
  pptx.theme = { headFontFace: 'Calibri', bodyFontFace: 'Calibri' };
  if (f.c.output.lang === 'ar') pptx.rtlMode = true;
  buildDeck(f.ctx, pptx);
  let buf = (await pptx.write({ outputType: 'arraybuffer' })) as ArrayBuffer;
  buf = await postprocessPptx(buf, f.c.output.transition);
  return { f, zip: await JSZip.loadAsync(buf) };
}
async function slidesOf(zip: JSZip) {
  const names = Object.keys(zip.files)
    .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
    .sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));
  return Promise.all(
    names.map(async (name) => {
      const xml = await zip.file(name)!.async('string');
      return { name, xml, text: Array.from(xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)).map((m) => m[1]!), pics: (xml.match(/<p:pic>/g) ?? []).length };
    }),
  );
}
/** The text of the slide title `title` (or `title (1/2)`); the step-photo gallery's name starts the name of the by-step slide too, so a prefix test is not enough. */
const titled = (title: string) => (t: string) => t === title || t.startsWith(title + ' (');
const picX = (xml: string) => Array.from(xml.matchAll(/<p:pic>[\s\S]*?<a:off x="(\d+)"/g)).map((m) => Number(m[1]));

describe.each(['en', 'ar'] as const)('PowerPoint export: photos on the steps (%s)', (lang) => {
  const words = deckLabels(lang);
  const date = lang === 'ar' ? /5 \S+/ : /5 Oct/;

  it('adds a slide of the step pictures after the journey and the during record, with every picture and its caption', async () => {
    const { zip } = await buildPptx({ lang, stepPhotos: { plan: ['ba', 'd'] } });
    const slides = await slidesOf(zip);
    const at = slides.findIndex((s) => s.text.includes(words.journeyPhotosTitle));
    expect(at).toBeGreaterThan(0);
    const photos = slides[at]!;
    expect(photos.pics).toBe(3);
    const text = photos.text.join('|');
    expect(text).toContain(`${words.before} · `);
    expect(text).toContain(words.after);
    expect(text).toContain(`${words.during} · `);
    expect(text).toMatch(date);
    expect(text).toContain(CHIP_DASH);
    expect(text).not.toMatch(/[()]/);
    // …after the journey slide and the "during" record (the treatment photos run in the order the treatment happened), before the final record
    const journeyAt = slides.findIndex((s) => s.text.includes(words.journeyTitle));
    expect(journeyAt).toBeGreaterThanOrEqual(0);
    expect(journeyAt).toBeLessThan(at);
    expect(at - journeyAt).toBe(2);
  });

  it('puts the before picture first in the reading direction: on the left in English, on the right in Arabic', async () => {
    const { zip } = await buildPptx({ lang, stepPhotos: { plan: ['ba'] } });
    const slide = (await slidesOf(zip)).find((s) => s.text.includes(words.journeyPhotosTitle))!;
    const [first, second] = picX(slide.xml);
    expect(first).toBeDefined();
    if (lang === 'ar') expect(first!).toBeGreaterThan(second!);
    else expect(first!).toBeLessThan(second!);
    const doc = new DOMParser().parseFromString(slide.xml, 'application/xml');
    expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
    const rtl = Array.from(doc.getElementsByTagName('a:pPr')).map((p) => p.getAttribute('rtl'));
    expect(rtl.every((v) => (lang === 'ar' ? v === '1' : v !== '1'))).toBe(true);
  });

  it('shares thirteen pictures over three slides with part numbers', async () => {
    const { zip } = await buildPptx({ lang, stepPhotos: { plan: Array.from({ length: 13 }, () => 'd' as const), stages: 6, steps: 3 } });
    const slides = (await slidesOf(zip)).filter((s) => s.text.some(titled(words.journeyPhotosTitle)));
    expect(slides.map((s) => s.text.find(titled(words.journeyPhotosTitle)))).toEqual([1, 2, 3].map((n) => `${words.journeyPhotosTitle} (${n}/3)`));
    expect(slides.reduce((n, s) => n + s.pics, 0)).toBe(13);
    expect(Math.max(...slides.map((s) => s.pics))).toBeLessThanOrEqual(6);
  });

  it('leaves a case without step pictures exactly as it was: no step-photo slide', async () => {
    const { zip } = await buildPptx({ lang, journey: { stages: 4, steps: 3 } });
    expect((await slidesOf(zip)).some((s) => s.text.includes(words.journeyPhotosTitle))).toBe(false);
  });

  it('draws the steps table at its full width and puts the loose step photos in a gallery of their own, all of them', async () => {
    const { zip } = await buildPptx({ lang, stepPhotos: { plan: [], loose: 7 } });
    const slides = await slidesOf(zip);
    const steps = slides.filter((s) => s.text.includes(lang === 'ar' ? 'خطوات العلاج' : 'Treatment steps')).pop()!;
    expect(steps.pics).toBe(0);
    const gallery = slides.filter((s) => s.text.some(titled(words.stepPhotosTitle)));
    expect(gallery.map((s) => s.text.find(titled(words.stepPhotosTitle)))).toEqual([`${words.stepPhotosTitle} (1/2)`, `${words.stepPhotosTitle} (2/2)`]);
    expect(gallery.map((s) => s.pics)).toEqual([4, 3]);
  });

  it('no gallery when no step photo is left over', async () => {
    const { zip } = await buildPptx({ lang, stepPhotos: { plan: ['ba', 'd'] } });
    expect((await slidesOf(zip)).some((s) => s.text.some(titled(words.stepPhotosTitle)))).toBe(false);
  });
});

describe.each(['en', 'ar'] as const)('PDF export: photos on the steps (%s)', (lang) => {
  const words = deckLabels(lang);
  async function buildPdf(o: Parameters<typeof deckFixture>[0]) {
    const f = deckFixture(o);
    const rec = makeRecorder();
    buildDeck(f.ctx, rec);
    const out = await renderPdf(rec, { loadFont: loadFontFromDisk });
    return { f, rec, ...out };
  }
  const imagesOf = (rec: { slides: { _ops: unknown[][] }[] }) => rec.slides.map((s) => s._ops.filter((op) => op[0] === 'image').length);

  it('prints the step pictures with their captions and no warning', async () => {
    const { rec, bytes, warnings } = await buildPdf({ lang, stepPhotos: { plan: ['ba', 'd'] } });
    expect(warnings).toEqual([]);
    const pages = await pdfPageTexts(bytes);
    expect(pages).toHaveLength(rec.slides.length);
    const at = rec.slides.findIndex((s) => s._ops.some((op) => op[0] === 'text' && String(op[1]).includes(words.journeyPhotosTitle)));
    expect(at).toBeGreaterThan(0);
    expect(imagesOf(rec)[at]).toBeGreaterThanOrEqual(3);
    const text = pages[at]!.normalize('NFKC');
    if (lang === 'en') {
      expect(text).toContain('Before · Check 1.1');
      expect(text).toContain('After');
      expect(text).toContain('During · Prepare 1.2');
      expect(text).toMatch(/[–-] +5 Oct/);
    } else {
      for (const w of arabicWords(`${words.before} ${words.after} ${words.during} أكتوبر`)) expect(hasWord(text, w), w).toBe(true);
    }
    expect(text).not.toMatch(/[()]/);
  });

  it('prints every loose step photo, over two pages for seven', async () => {
    const { rec } = await buildPdf({ lang, stepPhotos: { plan: [], loose: 7 } });
    const pages = rec.slides.map((s, i) => ({ i, title: s._ops.find((op) => op[0] === 'text' && titled(words.stepPhotosTitle)(String(op[1]))) }));
    const gallery = pages.filter((p) => p.title);
    expect(gallery).toHaveLength(2);
    // every page carries the small wordmark of its footer besides the pictures (the slides without a picture show how many)
    const footer = Math.min(...imagesOf(rec).slice(1));
    expect(gallery.map((p) => imagesOf(rec)[p.i]! - footer)).toEqual([4, 3]);
  });
});

describe.each(['en', 'ar'] as const)('web page: photos on the steps (%s)', (lang) => {
  const words = deckLabels(lang);
  const html = (o: Parameters<typeof deckFixture>[0], opts: Parameters<typeof buildInteractiveHtml>[1] = {}) => {
    const f = deckFixture(o);
    return buildInteractiveHtml(f.ctx, opts);
  };
  const doc = (h: string) => new DOMParser().parseFromString(h, 'text/html');

  it('shows each step\'s pictures in the journey timeline: the pair side by side, the others in a grid, captioned', async () => {
    const d = doc(await html({ lang, stepPhotos: { plan: ['ba', 'd', 'b'] } }));
    const blocks = [...d.querySelectorAll('section.journey .jr-photos')];
    expect(blocks).toHaveLength(3);
    const first = blocks[0]!;
    expect(first.querySelector('h4')!.textContent).toBe('Check 1.1'.replace('Check', lang === 'ar' ? 'فحص' : 'Check'));
    const pair = first.querySelector('.jr-pair')!;
    const caps = [...pair.querySelectorAll('figcaption')].map((c) => c.textContent);
    expect(caps[0]).toContain(`${words.before} · `);
    expect(caps[0]).toContain(CHIP_DASH);
    expect(caps[1]).toBe(words.after);
    expect(blocks[1]!.querySelector('.jr-grid figcaption')!.textContent).toContain(`${words.during} · `);
    // they sit inside the stage they belong to, which has its marks and words as before
    expect(first.closest('.tstep.jr')!.querySelector('.jr-meta b')).toBeTruthy();
  });

  it('writes each picture\'s data once and refers to it elsewhere; every picture has text for its place', async () => {
    const h = await html({ lang, stepPhotos: { plan: ['ba', 'd'] } });
    const own = [...h.matchAll(/<img src="data:image\/png;base64,([^"]+)" data-own/g)].map((m) => m[1]);
    expect(new Set(own).size).toBe(own.length);
    expect(h).toContain('.jr-pair{display:grid');
    expect(h).toContain('class="jr-photos"');
  });

  it('puts the pictures in a section of their own when the journey has not started (a stage with no marks)', async () => {
    const d = doc(await html({ lang, stepPhotos: { plan: ['ba'] } }));
    // the fixture\'s journey is started: take the marks away so only the pictures are left
    const f = deckFixture({ lang, stepPhotos: { plan: ['ba'], stages: 2 }, mutate: (x) => void delete x.c.journey!.marks });
    expect(f.ctx.journey.started).toBe(false);
    const alone = doc(await buildInteractiveHtml(f.ctx));
    expect(alone.querySelector('section.journey')).toBeNull();
    const sec = alone.querySelector('section.jr-sp')!;
    expect(sec).toBeTruthy();
    expect(sec.querySelector('h2')!.textContent).toBe(words.journeyPhotosTitle);
    expect(sec.querySelectorAll('.jr-pair figure')).toHaveLength(2);
    expect(d.querySelector('section.journey')).toBeTruthy();
  });

  it('the shared highlights page keeps only the before / after pairs; the full page keeps all', async () => {
    const o = { lang, stepPhotos: { plan: ['ba', 'd', 'b'] as ('ba' | 'd' | 'b')[] } };
    const hl = doc(await html(o, { compact: true, highlights: true }));
    expect(hl.querySelectorAll('.jr-pair figure')).toHaveLength(2);
    expect(hl.querySelectorAll('.jr-grid figure')).toHaveLength(0);
    const full = doc(await html(o, { compact: true }));
    expect(full.querySelectorAll('.jr-pair figure')).toHaveLength(2);
    expect(full.querySelectorAll('.jr-grid figure')).toHaveLength(2);
  });

  it('gives the loose step photos a gallery, and hiding the slide hides the pictures', async () => {
    const d = doc(await html({ lang, stepPhotos: { plan: ['ba'], loose: 3 } }));
    const gal = [...d.querySelectorAll('section.gal')].find((s) => s.querySelector('h2')!.textContent === words.stepPhotosTitle)!;
    expect(gal.querySelectorAll('figure')).toHaveLength(3);
    const hidden = doc(
      await html({
        lang,
        stepPhotos: { plan: ['ba'], loose: 3 },
        mutate: (x) => {
          x.c.slides.hidden = ['journeyPhotos', 'photos:steps'];
        },
      }),
    );
    expect(hidden.querySelector('.jr-photos')).toBeNull();
    expect([...hidden.querySelectorAll('section.gal h2')].some((h) => h.textContent === words.stepPhotosTitle)).toBe(false);
  });

  it('adds nothing to a page without step pictures: no step-photo markup or rules', async () => {
    const h = await html({ lang, journey: { stages: 4, steps: 3 } });
    expect(h).not.toContain('jr-photos');
    expect(h).not.toContain('jr-pair');
  });
});
