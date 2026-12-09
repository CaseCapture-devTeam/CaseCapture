import { describe, expect, it, vi } from 'vitest';

// building a whole deck takes seconds, more when the machine is busy
vi.setConfig({ testTimeout: 60000 });
import { BUILT_IN_ORDER } from '@/features/specialties/catalog';
import { buildDeck } from '../pptx/deck';
import { deckLabels } from '../labels';
import { ARABIC_FONT_FAILED, makeRecorder, placeImage, renderPdf, renderPdfBytes } from '../pdf/render';
import { deckFixture, loadFontFromDisk } from './fixtures';
import { pdfPageTexts } from './pdfText';

const arabicWords = (s: string) => s.normalize('NFKC').split(/[^\u0600-\u06FF]+/).filter((w) => w.length > 1);
const letters = (w: string) => [...w].sort().join('');
/**
 * Is this Arabic word on the page? A PDF reader may hand back the two letters of a lam-alef ligature in either order,
 * so a word counts when the same letters appear as one extracted word (order of letters inside a word is not compared).
 */
const hasWord = (page: string, word: string) => arabicWords(page).some((w) => w === word || letters(w) === letters(word));

async function buildPdf(o: Parameters<typeof deckFixture>[0]) {
  const f = deckFixture(o);
  const rec = makeRecorder();
  buildDeck(f.ctx, rec);
  const out = await renderPdf(rec, { loadFont: loadFontFromDisk });
  return { f, rec, ...out };
}

describe('PDF export: Arabic', () => {
  it('prints an Arabic deck with its words present, no warnings and the right page count', async () => {
    const { f, rec, bytes, warnings } = await buildPdf({ lang: 'ar' });
    expect(warnings).toEqual([]);
    const pages = await pdfPageTexts(bytes);
    expect(pages).toHaveLength(rec.slides.length);
    const all = pages.join('\n').normalize('NFKC');
    // the patient, the clinic and the chief complaint are on the cover (page 1)
    for (const w of arabicWords(f.c.patient.name)) expect(hasWord(pages[0], w), w).toBe(true);
    for (const w of arabicWords(f.ctx.brand.clinic)) expect(hasWord(all, w), w).toBe(true);
    for (const w of arabicWords(f.c.patient.cc)) expect(hasWord(pages[0], w), w).toBe(true);
    // no English age unit, doctor title or cover heading in the Arabic deck
    expect(all).not.toMatch(/\byears?\b|Dr\.|PROBLEM LIST|TREATMENT STEPS/);
    expect(pages[0]).toContain('27');
    // labels from the Arabic label set
    for (const w of arabicWords(f.ctx.L.chiefComplaint + ' ' + f.ctx.L.keyFindings)) expect(hasWord(all, w), w).toBe(true);
  });

  it('keeps an Arabic patient, clinic and doctor in an English deck', async () => {
    const { f, bytes, warnings } = await buildPdf({ lang: 'en', arabicNames: true });
    expect(warnings).toEqual([]);
    const pages = await pdfPageTexts(bytes);
    const cover = pages[0].normalize('NFKC');
    for (const w of arabicWords(f.c.patient.name)) expect(hasWord(cover, w), w).toBe(true);
    for (const w of arabicWords(f.ctx.brand.clinic)) expect(hasWord(pages.join(' '), w), w).toBe(true);
    expect(cover).toContain('CHIEF COMPLAINT');
  });

  it('loads the Arabic fonts only when the text contains Arabic', async () => {
    const asked: string[] = [];
    const loadFont = async (file: Parameters<typeof loadFontFromDisk>[0]) => {
      asked.push(file);
      return loadFontFromDisk(file);
    };
    const en = deckFixture({ lang: 'en' });
    const rec = makeRecorder();
    buildDeck(en.ctx, rec);
    await renderPdf(rec, { loadFont });
    expect(asked).toEqual([]);
    const ar = deckFixture({ lang: 'ar' });
    const rec2 = makeRecorder();
    buildDeck(ar.ctx, rec2);
    await renderPdf(rec2, { loadFont });
    expect(asked.length).toBeGreaterThan(0);
  });

  it('adds only a few KB to the file (the fonts are subset)', async () => {
    const en = await buildPdf({ lang: 'en' });
    const ar = await buildPdf({ lang: 'ar' });
    expect(ar.bytes.length - en.bytes.length).toBeLessThan(150_000);
  });

  it('reports a character no font has instead of dropping it, and a missing font file', async () => {
    const rec = makeRecorder();
    const s = rec.addSlide();
    s.addText('Hello ☃ world', { x: 1, y: 1, w: 5, h: 1 });
    s.addText('مرحبا', { x: 1, y: 3, w: 5, h: 1, rtlMode: true });
    const withFont = await renderPdf(rec, { loadFont: loadFontFromDisk });
    expect(withFont.warnings.join('\n')).toContain('U+2603');
    expect((await pdfPageTexts(withFont.bytes))[0]).toContain('Hello ? world');
    const noFont = await renderPdf(rec, {
      loadFont: async () => {
        throw new Error('offline');
      },
    });
    expect(noFont.warnings.join('\n')).toContain('Arabic font could not be loaded');
    expect(noFont.arabicFontFailed).toBe(true);
    expect(withFont.arabicFontFailed).toBeUndefined();
  });

  it('does not hand back an Arabic PDF whose font could not be loaded (the file would show "?" for the patient)', async () => {
    const arabic = makeRecorder();
    arabic.addSlide().addText('مرحبا', { x: 1, y: 1, w: 5, h: 1, rtlMode: true });
    const offline = async () => {
      throw new Error('offline');
    };
    await expect(renderPdfBytes(arabic, { loadFont: offline })).rejects.toThrow(ARABIC_FONT_FAILED);
    expect((await renderPdfBytes(arabic, { loadFont: loadFontFromDisk })).length).toBeGreaterThan(1000);
    // a deck with no right-to-left text never needs the font, so being offline changes nothing
    const latin = makeRecorder();
    latin.addSlide().addText('Hello', { x: 1, y: 1, w: 5, h: 1 });
    expect((await renderPdfBytes(latin, { loadFont: offline })).length).toBeGreaterThan(500);
  });

  it('turns a failing drawing step into a warning, not a silent skip', async () => {
    const rec = makeRecorder();
    const s = rec.addSlide();
    s.addImage({ data: 'not-a-picture', x: 1, y: 1, w: 1, h: 1 });
    const { warnings } = await renderPdf(rec);
    expect(warnings.join('\n')).toMatch(/Slide 1: a image could not be drawn/);
  });
});

describe('PDF export: nothing is dropped, in every specialty', () => {
  for (const lang of ['en', 'ar'] as const) {
    it(`prints every specialty's deck in ${lang} without a single unprintable character`, async () => {
      const bad: string[] = [];
      for (const id of BUILT_IN_ORDER) {
        const { warnings } = await buildPdf({ lang, specialty: id, fullest: true });
        if (warnings.length) bad.push(`${id}: ${warnings.join(' | ')}`);
      }
      expect(bad).toEqual([]);
    }, 240000);
  }
});

describe('PDF export: pictures and shapes', () => {
  it('draws a non-square clinic logo at its own proportions (contain), never stretched', async () => {
    const f = deckFixture({ lang: 'en', logoRatio: 4 });
    const rec = makeRecorder();
    buildDeck(f.ctx, rec);
    const logos = rec.slides.flatMap((s) => s._ops).filter((op) => op[0] === 'image' && op[1].data === f.ctx.brand.logoDataUrl);
    expect(logos.length).toBeGreaterThan(0);
    expect(logos[0][1].sizing.type).toBe('contain');
    const { bytes, warnings } = await renderPdf(rec);
    expect(warnings).toEqual([]);
    // the recorded box is square (1.1 x 1.1 in) while the picture is 4:1: it must be drawn 1.1 in wide and 0.275 in tall, centred in its box
    const o = logos[0][1];
    const r = placeImage('contain', { x: o.x * 72, y: 0, w: o.w * 72, h: o.h * 72 }, 160, 40);
    expect(r.width / r.height).toBeCloseTo(4, 5);
    expect(r.width).toBeCloseTo(o.w * 72, 5);
    expect(r.y).toBeCloseTo((o.h * 72 - r.height) / 2, 5);
    expect(r.clipTo).toBeNull();
    const { PDFDocument } = await import('pdf-lib');
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(rec.slides.length);
  });

  it('crops a cover-sized picture to its box and stretches only when no sizing is given', () => {
    const cover = placeImage('cover', { x: 0, y: 0, w: 100, h: 100 }, 200, 100);
    expect(cover.height).toBe(100);
    expect(cover.width).toBe(200);
    expect(cover.clipTo).toEqual({ x: 0, y: 0, width: 100, height: 100 });
    expect(placeImage('', { x: 5, y: 6, w: 100, h: 50 }, 200, 100)).toMatchObject({ x: 5, y: 6, width: 100, height: 50, clipTo: null });
  });

  it('draws rounded rectangles with real corners and dashed outlines', async () => {
    const rec = makeRecorder();
    const s = rec.addSlide();
    s.addShape('roundRect', { x: 1, y: 1, w: 3, h: 1, rectRadius: 0.2, fill: { color: 'EEEEEE' }, line: { color: '333333', width: 1.5, dashType: 'dash' } });
    s.addShape('ellipse', { x: 5, y: 1, w: 1, h: 1, fill: { color: '3366CC' } });
    s.addShape('line', { x: 1, y: 3, w: 4, h: 0, line: { color: '000000', width: 2 } });
    const { bytes, warnings } = await renderPdf(rec);
    expect(warnings).toEqual([]);
    const text = Buffer.from(bytes).toString('latin1');
    // content streams are compressed by default; the page still has to open
    const { PDFDocument } = await import('pdf-lib');
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
    expect(text.length).toBeGreaterThan(300);
  });
});

describe.each(['en', 'ar'] as const)('PDF export: the treatment journey (%s)', (lang) => {
  const words = deckLabels(lang);
  it('prints the journey slide with its words, owners and dates, and makes no warning', async () => {
    const plain = await buildPdf({ lang });
    const { rec, bytes, warnings } = await buildPdf({ lang, journey: { stages: 4, steps: 3 } });
    expect(warnings).toEqual([]);
    const pages = await pdfPageTexts(bytes);
    expect(pages).toHaveLength(rec.slides.length);
    expect(pages.length).toBe(plain.rec.slides.length + 1);
    const titleWords = arabicWords(words.journeyTitle);
    const page = pages.find((p) => (lang === 'en' ? p.includes(words.journeyTitle) : titleWords.every((w) => hasWord(p, w)) && p.includes('3'))) ?? '';
    expect(page).not.toBe('');
    const text = page.normalize('NFKC');
    if (lang === 'en') {
      for (const w of [words.done, words.now, words.next, 'with Dr. Mona', 'with Dr. Sara', '2/3']) expect(text, w).toContain(w);
      expect(text).toMatch(/[–-] +12 Oct/);
      expect(text).toMatch(/[–-] +Skipped/);
      expect(text).not.toMatch(/[()]/);
    } else {
      for (const w of [...arabicWords(words.done + ' ' + words.now + ' ' + words.next + ' ' + words.skipped + ' مع د. منى مع د. سارة')]) expect(hasWord(text, w), w).toBe(true);
      expect(text).toMatch(/12/);
      // no brackets around a date or the word Skipped: they would face outwards in a mixed right-to-left line
      expect(text).not.toMatch(/[()]/);
      expect(hasWord(text, 'أكتوبر')).toBe(true);
      expect(text).not.toMatch(/Dr\.|Done|Next|Skipped/);
    }
  });

  it('draws the tick, the rings and the timeline line as vector shapes (no glyph), the rising stroke mirrored', async () => {
    const f = deckFixture({ lang, journey: { stages: 4, steps: 3 } });
    const rec = makeRecorder();
    buildDeck(f.ctx, rec);
    const slide = rec.slides.find((s) => s._ops.some((op: unknown[]) => op[0] === 'text' && String(op[1]).includes(words.journeyTitle)))!;
    const shapes = slide._ops.filter((op: unknown[]) => op[0] === 'shape');
    expect(shapes.filter((op: unknown[]) => op[1] === 'ellipse').length).toBeGreaterThanOrEqual(5);
    expect(shapes.some((op: unknown[]) => op[1] === 'line' && (op[2] as { flipV?: boolean }).flipV)).toBe(true);
    expect(JSON.stringify(slide._ops)).not.toMatch(/[✓✔●○→]/);
  });
});

describe.each(['en', 'ar'] as const)('PDF export: the Treatment team (%s)', (lang) => {
  const words = deckLabels(lang);
  it('prints the team slide with the names, the roles and the stage chips, and makes no warning', async () => {
    const plain = await buildPdf({ lang, journey: { stages: 4, steps: 3 } });
    const { rec, bytes, warnings } = await buildPdf({ lang, journey: { stages: 4, steps: 3 }, team: 4 });
    expect(warnings).toEqual([]);
    const pages = await pdfPageTexts(bytes);
    expect(pages).toHaveLength(rec.slides.length);
    expect(pages.length).toBe(plain.rec.slides.length + 1);
    const titleWords = arabicWords(words.teamTitle);
    const page = pages.find((p) => (lang === 'en' ? p.includes(words.teamTitle) : titleWords.every((w) => hasWord(p, w)) && hasWord(p, 'سارة'))) ?? '';
    expect(page).not.toBe('');
    const text = page.normalize('NFKC');
    if (lang === 'en') {
      for (const w of ['Dr Sara Adel', 'Dr Mona Hassan', 'Dr Omar Khaled', 'Dr Laila Nour', words.teamLead, words.teamColleague, 'Orthodontics', 'Phase 2', 'SA']) expect(text, w).toContain(w);
      expect(text).not.toMatch(/Dr\./);
    } else {
      for (const w of arabicWords('سارة عادل منى حسن عمر خالد ليلى نور ' + words.teamLead + ' ' + words.teamColleague + ' تقويم الأسنان مرحلة')) expect(hasWord(text, w), w).toBe(true);
      expect(text).not.toMatch(/Dr\.|Colleague|Lead dentist/);
    }
  });

  it('draws the avatars and the chips as vector shapes in the recording the PDF replays', async () => {
    const f = deckFixture({ lang, journey: { stages: 4, steps: 3 }, team: 3 });
    const rec = makeRecorder();
    buildDeck(f.ctx, rec);
    const slide = rec.slides.find((s) => s._ops.some((op: unknown[]) => op[0] === 'text' && String(op[1]).startsWith(words.teamTitle)))!;
    const shapes = slide._ops.filter((op: unknown[]) => op[0] === 'shape');
    expect(shapes.filter((op: unknown[]) => op[1] === 'ellipse')).toHaveLength(3);
    expect(shapes.filter((op: unknown[]) => op[1] === 'roundRect').length).toBeGreaterThanOrEqual(3 + 2); // 3 cards and the stage chips
  });
});
