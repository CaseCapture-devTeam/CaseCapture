import { readFileSync } from 'node:fs';
import { test, expect } from './support/test';
import { downloadFile, runCheck } from './support/check';
import { RTL_CHARS, arabicWords, loadPptx, parseXml, pdfHasWord, pdfTexts, pngStats } from './support/verify';

/**
 * The real files, taken out of the page the way a person does (the Download button) and checked in Node: PowerPoint is a valid package,
 * the PDF has its pages and its words (Arabic too), and the story picture is a real 1080 x 1920 picture with its photos drawn. The
 * picture check matters most on WebKit (Safari), whose canvas draws embedded pictures later than the other engines.
 */

const SAMPLE = {
  en: { name: 'Sample Patient', words: ['Sample', 'Patient'] },
  ar: { name: 'مريض تجريبي', arabic: arabicWords('مريض تجريبي هذه حالة تجريبية للتأكد من التصدير على هذا الجهاز') },
};

for (const lang of ['en', 'ar'] as const) {
  test(`files made in the browser are valid (${lang === 'en' ? 'English' : 'Arabic'} sample)`, async ({ app }, testInfo) => {
    test.setTimeout(180_000);
    await runCheck(app, { lang });
    const dir = (n: string) => testInfo.outputPath(n);
    const pptxPath = await downloadFile(app, 'pptx', dir(`sample-${lang}.pptx`));
    const pdfPath = await downloadFile(app, 'pdf', dir(`sample-${lang}.pdf`));
    const pngPath = await downloadFile(app, 'image', dir(`sample-${lang}.png`));
    const htmlPath = await downloadFile(app, 'html', dir(`sample-${lang}.html`));

    let slideCount = 0;
    await test.step('PowerPoint is a valid package', async () => {
      const p = await loadPptx(pptxPath);
      expect(p.names, 'a PowerPoint package').toContain('[Content_Types].xml');
      expect(p.slideNames.length, 'slides').toBeGreaterThan(3);
      slideCount = p.slideNames.length;
      // every XML part parses
      for (const n of p.names.filter((x) => /\.(xml|rels)$/.test(x))) parseXml(await p.read(n), n);
      // every relationship points at a part that exists
      const all = new Set(p.names);
      for (const rel of p.names.filter((x) => x.endsWith('.rels'))) {
        const dirOfRel = rel.replace(/_rels\/[^/]*\.rels$/, '');
        const doc = parseXml(await p.read(rel), rel);
        for (const r of Array.from(doc.getElementsByTagName('Relationship'))) {
          if (r.getAttribute('TargetMode') === 'External') continue;
          const target = r.getAttribute('Target')!;
          const path = target.startsWith('/') ? target.slice(1) : new URL(target, `http://x/${dirOfRel}`).pathname.slice(1);
          expect.soft(all.has(path), `${rel} -> ${target}`).toBe(true);
        }
      }
      const text = (await Promise.all(p.slideNames.map((n) => p.read(n)))).join('\n');
      if (lang === 'en') {
        for (const w of SAMPLE.en.words) expect.soft(text, `slide text has "${w}"`).toContain(w);
      } else {
        expect(await p.read('ppt/presentation.xml')).toMatch(/<p:presentation\b[^>]*\srtl="1"/);
        let tables = 0;
        let arabicRuns = 0;
        for (const n of p.slideNames) {
          const doc = parseXml(await p.read(n), n);
          for (const t of Array.from(doc.getElementsByTagName('a:tblPr'))) {
            tables++;
            expect.soft(t.getAttribute('rtl'), `${n} table is right to left`).toBe('1');
          }
          for (const tc of Array.from(doc.getElementsByTagName('a:tc'))) for (const pr of Array.from(tc.getElementsByTagName('a:pPr'))) expect.soft(pr.getAttribute('rtl'), `${n} table cell`).toBe('1');
          for (const r of Array.from(doc.getElementsByTagName('a:r'))) {
            const t = r.getElementsByTagName('a:t')[0]?.textContent ?? '';
            if (!RTL_CHARS.test(t)) continue;
            arabicRuns++;
            expect.soft(r.getElementsByTagName('a:rPr')[0]?.getAttribute('lang'), `Arabic run "${t}"`).toBe('ar-SA');
          }
        }
        expect(tables, 'tables in the deck').toBeGreaterThan(0);
        expect(arabicRuns, 'Arabic runs in the deck').toBeGreaterThan(10);
        expect(text).toContain('مريض');
      }
    });

    await test.step('PDF has its pages and its words', async () => {
      const { pages, header } = await pdfTexts(pdfPath);
      expect(header.startsWith('%PDF-')).toBe(true);
      expect(pages.length, 'one PDF page per slide').toBe(slideCount);
      const all = pages.join('\n').normalize('NFKC');
      expect(all.replace(/\s/g, '').length, 'extractable text').toBeGreaterThan(200);
      expect(all, 'no replacement character').not.toContain(String.fromCharCode(0xfffd));
      expect(all, 'no run of question marks standing in for letters').not.toMatch(/\?{3,}/);
      if (lang === 'en') {
        for (const w of SAMPLE.en.words) expect.soft(all, `PDF text has "${w}"`).toContain(w);
      } else {
        for (const w of SAMPLE.ar.arabic) expect.soft(pdfHasWord(all, w), `the Arabic word "${w}" is in the PDF`).toBe(true);
        for (const w of arabicWords(SAMPLE.ar.name)) expect.soft(pdfHasWord(pages[0]!, w), `"${w}" is on the cover`).toBe(true);
        expect(all, 'no English age unit or doctor title in the Arabic PDF').not.toMatch(/\byears?\b|Dr\./);
      }
    });

    await test.step('story picture is 1080 x 1920 with its photos', async () => {
      const s = await pngStats(pngPath);
      expect(s.width).toBe(1080);
      expect(s.height).toBe(1920);
      testInfo.annotations.push({ type: 'story', description: JSON.stringify(s) });
      expect(s.photoShare, 'the photo is drawn (not an empty frame)').toBeGreaterThan(0.1);
      expect(s.photoWidth, 'photo width').toBeGreaterThan(500);
      expect(s.photoHeight, 'photo height').toBeGreaterThan(300);
    });

    await test.step('web page file is a complete page in the right direction', async () => {
      const html = readFileSync(htmlPath, 'utf8');
      expect(html.toLowerCase().startsWith('<!doctype html>')).toBe(true);
      if (lang === 'ar') expect(html).toMatch(/<html [^>]*dir="rtl"/);
      else expect(html).not.toMatch(/<html [^>]*dir="rtl"/);
      expect(html).toContain('</html>');
      expect(html.length).toBeGreaterThan(5000);
    });
  });
}
