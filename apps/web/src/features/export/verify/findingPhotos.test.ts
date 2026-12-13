import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';

// building a whole deck takes seconds, more when the machine is busy
vi.setConfig({ testTimeout: 60000 });
import { buildInteractiveHtml } from '../html';
import { deckLabels } from '../labels';
import { findingGroups } from '../findingPhotoPlan';
import { buildStorySlides } from '../stories/storySlides';
import { buildDeck } from '../pptx/deck';
import { postprocessPptx } from '../pptx/postprocess';
import { makeRecorder, renderPdf } from '../pdf/render';
import { deckFixture, loadFontFromDisk } from './fixtures';
import { pdfPageTexts } from './pdfText';

const arabicWords = (s: string) => s.normalize('NFKC').split(/[^؀-ۿ]+/).filter((w) => w.length > 1);
const letters = (w: string) => [...w].sort().join('');
const hasWord = (page: string, word: string) => arabicWords(page).some((w) => w === word || letters(w) === letters(word));
const titled = (title: string) => (t: string) => t === title || t.startsWith(title + ' (');
const bucketWord = (lang: 'en' | 'ar') => (lang === 'ar' ? 'صور التشخيص' : 'Diagnosis photos');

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
const picX = (xml: string) => Array.from(xml.matchAll(/<p:pic>[\s\S]*?<a:off x="(\d+)"/g)).map((m) => Number(m[1]));
const unxml = (t: string) => t.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");

describe.each(['en', 'ar'] as const)('PowerPoint export: findings in pictures (%s)', (lang) => {
  const words = deckLabels(lang);

  it("adds a slide after the problem list with each finding's words and its pictures, the tooth in the caption", async () => {
    const { f, zip } = await buildPptx({ lang, findingPhotos: { plan: [2, 1, 1], tooth: '16' } });
    const slides = await slidesOf(zip);
    const at = slides.findIndex((s) => s.text.includes(words.findingPhotosTitle));
    expect(at).toBeGreaterThan(0);
    const slide = slides[at]!;
    expect(slide.pics).toBe(4); // the footer wordmark is on the master, not on the slide
    const text = slide.text.map(unxml);
    for (const g of findingGroups(f.ctx)) expect(text, g.text).toContain(g.text);
    expect(text.some((t) => t.includes(lang === 'ar' ? 'السن 16' : 'Tooth 16'))).toBe(true);
    // after the problem list, before the plan
    const problemAt = slides.findIndex((s) => s.text.map(unxml).includes(f.ctx.sp.titles.problem) || (lang === 'ar' && s.text.includes(deckLabels('ar').problemList)));
    expect(problemAt).toBeGreaterThanOrEqual(0);
    expect(problemAt).toBeLessThan(at);
    // never the patient's name
    expect(text.join('|')).not.toContain(f.c.patient.name);
  });

  it('mirrors in Arabic: the first picture is on the right', async () => {
    const { zip } = await buildPptx({ lang, findingPhotos: { plan: [3] } });
    const slide = (await slidesOf(zip)).find((s) => s.text.includes(words.findingPhotosTitle))!;
    const xs = picX(slide.xml).slice(0, 3);
    expect(xs).toHaveLength(3);
    if (lang === 'ar') expect(xs[0]!).toBeGreaterThan(xs[1]!);
    else expect(xs[0]!).toBeLessThan(xs[1]!);
    const doc = new DOMParser().parseFromString(slide.xml, 'application/xml');
    expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
    const rtl = Array.from(doc.getElementsByTagName('a:pPr')).map((p) => p.getAttribute('rtl'));
    expect(rtl.every((v) => (lang === 'ar' ? v === '1' : v !== '1'))).toBe(true);
  });

  it('shares thirteen pictures of one finding over two slides with part numbers', async () => {
    const { zip } = await buildPptx({ lang, findingPhotos: { plan: [13] } });
    const slides = (await slidesOf(zip)).filter((s) => s.text.some(titled(words.findingPhotosTitle)));
    expect(slides.map((s) => s.text.find(titled(words.findingPhotosTitle)))).toEqual([1, 2].map((n) => `${words.findingPhotosTitle} (${n}/2)`));
    expect(slides.reduce((n, s) => n + s.pics, 0)).toBe(13);
  });

  it('a photo under two findings is drawn under each', async () => {
    const { zip } = await buildPptx({ lang, findingPhotos: { plan: [1, 1], shared: true } });
    const slide = (await slidesOf(zip)).find((s) => s.text.includes(words.findingPhotosTitle))!;
    expect(slide.pics).toBe(3);
  });

  it('a hidden slide is left out, and a case without such pictures has no such slide', async () => {
    const hidden = await buildPptx({ lang, findingPhotos: { plan: [2] }, mutate: (x) => void (x.c.slides.hidden = ['findingPhotos']) });
    expect((await slidesOf(hidden.zip)).some((s) => s.text.includes(words.findingPhotosTitle))).toBe(false);
    const plain = await buildPptx({ lang });
    expect((await slidesOf(plain.zip)).some((s) => s.text.includes(words.findingPhotosTitle))).toBe(false);
  });

  it('a linked picture of the Diagnosis bucket is not also a gallery slide; an unlinked one is', async () => {
    const both = await slidesOf((await buildPptx({ lang, findingPhotos: { plan: [2], loose: 2 } })).zip);
    expect(both.some((s) => s.text.includes(words.findingPhotosTitle))).toBe(true);
    const gallery = both.filter((s) => s.text.includes(bucketWord(lang)));
    expect(gallery).toHaveLength(1);
    expect(gallery[0]!.pics).toBe(2);
    const onlyLinked = await slidesOf((await buildPptx({ lang, findingPhotos: { plan: [2] } })).zip);
    expect(onlyLinked.some((s) => s.text.includes(bucketWord(lang)))).toBe(false);
  });
});

describe.each(['en', 'ar'] as const)('PDF export: findings in pictures (%s)', (lang) => {
  const words = deckLabels(lang);
  async function buildPdf(o: Parameters<typeof deckFixture>[0]) {
    const f = deckFixture(o);
    const rec = makeRecorder();
    buildDeck(f.ctx, rec);
    const out = await renderPdf(rec, { loadFont: loadFontFromDisk });
    return { f, rec, ...out };
  }
  const imagesOf = (rec: { slides: { _ops: unknown[][] }[] }) => rec.slides.map((s) => s._ops.filter((op) => op[0] === 'image').length);

  it("prints each finding's words and its pictures, with no warning", async () => {
    const { f, rec, bytes, warnings } = await buildPdf({ lang, findingPhotos: { plan: [2, 1], tooth: '16' } });
    expect(warnings).toEqual([]);
    const pages = await pdfPageTexts(bytes);
    expect(pages).toHaveLength(rec.slides.length);
    const at = rec.slides.findIndex((s) => s._ops.some((op) => op[0] === 'text' && String(op[1]) === words.findingPhotosTitle));
    expect(at).toBeGreaterThan(0);
    expect(imagesOf(rec)[at]).toBe(3 + 1);
    const text = pages[at]!.normalize('NFKC');
    const [first] = findingGroups(f.ctx);
    if (lang === 'en') {
      expect(text).toContain(words.findingPhotosTitle);
      expect(text).toContain(first!.text);
      expect(text).toContain('Tooth 16');
    } else {
      for (const w of arabicWords(`${words.findingPhotosTitle} ${first!.text} ${words.findingTooth}`)) expect(hasWord(text, w), w).toBe(true);
    }
  });

  it('a picture under two findings is drawn twice from one copy of its bytes', async () => {
    const { rec } = await buildPdf({ lang, findingPhotos: { plan: [1, 1], shared: true } });
    const at = rec.slides.findIndex((s) => s._ops.some((op) => op[0] === 'text' && String(op[1]) === words.findingPhotosTitle));
    expect(imagesOf(rec)[at]).toBe(3 + 1);
    const data = rec.slides[at]!._ops.filter((op) => op[0] === 'image').map((op) => (op[1] as { data: string }).data);
    expect(data.filter((d, i) => data.indexOf(d) !== i).length).toBeGreaterThanOrEqual(1);
  });
});

describe.each(['en', 'ar'] as const)('web page: findings in pictures (%s)', (lang) => {
  const words = deckLabels(lang);
  const html = (o: Parameters<typeof deckFixture>[0], opts: Parameters<typeof buildInteractiveHtml>[1] = {}) => buildInteractiveHtml(deckFixture(o).ctx, opts);
  const doc = (h: string) => new DOMParser().parseFromString(h, 'text/html');

  it("prints a section with each finding's words and its pictures as the gallery's own figures, before the plan", async () => {
    const f = deckFixture({ lang, findingPhotos: { plan: [2, 1], tooth: '16' } });
    const d = doc(await buildInteractiveHtml(f.ctx));
    const sec = d.querySelector('section.fpics')!;
    expect(sec).toBeTruthy();
    expect(sec.querySelector('h2')!.textContent).toBe(words.findingPhotosTitle);
    const items = [...sec.querySelectorAll('.fp-item')];
    expect(items.map((i) => i.querySelector('h3')!.textContent)).toEqual(findingGroups(f.ctx).map((g) => g.text));
    expect(items.map((i) => i.querySelectorAll('figure.card').length)).toEqual([2, 1]);
    expect(items[0]!.querySelector('figcaption')!.textContent).toBe(lang === 'ar' ? 'السن 16' : 'Tooth 16');
    const names = [...d.querySelectorAll('section.sec')].map((s) => s.getAttribute('data-name'));
    const planAt = names.indexOf(f.ctx.c.slides.titles.plan || f.ctx.sp.titles.plan);
    if (planAt >= 0) expect(names.indexOf(words.findingPhotosTitle)).toBeLessThan(planAt);
    if (f.c.patient.name) expect(sec.textContent!.includes(f.c.patient.name)).toBe(false);
  });

  it("writes each picture's data once, even when it is under two findings, and the lightbox opens it like any gallery card", async () => {
    const h = await html({ lang, findingPhotos: { plan: [1, 1], shared: true } });
    const own = [...h.matchAll(/<img src="data:image\/png;base64,([^"]+)" data-own/g)].map((m) => m[1]);
    expect(new Set(own).size).toBe(own.length);
    expect(doc(h).querySelectorAll('section.fpics figure.card')).toHaveLength(3);
    expect(h).toContain("querySelectorAll('.card,.hs,.hero-img img')");
  });

  it('puts key findings first', async () => {
    const f = deckFixture({ lang, findingPhotos: { plan: Array.from({ length: 30 }, () => 1) } });
    const keys = findingGroups(f.ctx).map((g) => g.isKey);
    expect(keys.some(Boolean)).toBe(true);
    expect(keys.indexOf(false)).toBeGreaterThan(keys.lastIndexOf(true));
    const d = doc(await buildInteractiveHtml(f.ctx));
    expect([...d.querySelectorAll('.fp-item')].map((i) => i.classList.contains('fp-key'))).toEqual(keys);
  });

  it('is left out of the shared highlights page, the patient-friendly page and a hidden slide; the full page keeps it', async () => {
    const o = { lang, findingPhotos: { plan: [2, 1] } };
    expect(doc(await html(o, { compact: true, highlights: true })).querySelector('section.fpics')).toBeNull();
    expect(doc(await html(o, { compact: true })).querySelector('section.fpics')).toBeTruthy();
    expect(doc(await html({ ...o, mutate: (x) => void (x.c.slides.hidden = ['findingPhotos']) })).querySelector('section.fpics')).toBeNull();
    expect(doc(await html({ ...o, mutate: (x) => void (x.c.output.style = 'patient' as never) })).querySelector('section.fpics')).toBeNull();
  });

  it('a linked bucket picture is not repeated in the gallery; an unlinked one is captioned "Diagnosis photos"', async () => {
    const inGallery = (d: Document) => [...d.querySelectorAll('section.gal figcaption')].filter((c) => c.textContent!.includes(bucketWord(lang))).length;
    expect(inGallery(doc(await html({ lang, findingPhotos: { plan: [2], loose: 2 } })))).toBe(2);
    expect(inGallery(doc(await html({ lang, findingPhotos: { plan: [2] } })))).toBe(0);
  });

  it('adds nothing to a page without such pictures: no markup, no rules', async () => {
    const h = await html({ lang });
    expect(h).not.toContain('fp-item');
    expect(h).not.toContain('fpics');
  });
});

describe('story pictures: findings with pictures are clinical and stay out of them', () => {
  it('the story set of a case is the same with or without pictures on its findings', () => {
    const ids = (o: Parameters<typeof deckFixture>[0]) => buildStorySlides(deckFixture(o).ctx).map((s) => JSON.stringify([s.id, s.ops])).join('|');
    expect(ids({ lang: 'en', findingPhotos: { plan: [2, 1], loose: 1 } })).toBe(ids({ lang: 'en', findingPhotos: { plan: [], loose: 0 } }));
  });
});
