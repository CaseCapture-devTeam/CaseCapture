import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';

// building a whole deck takes seconds, more when the machine is busy
vi.setConfig({ testTimeout: 60000 });
import { deckLabels } from '../labels';
import { buildDeck } from '../pptx/deck';
import { arabicPart, arabicRun, arabicTheme, postprocessPptx, rtlParagraphs } from '../pptx/postprocess';
import { deckFixture } from './fixtures';

const RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;

/** The same steps the export takes (generate.ts), so the file under test is the file the dentist gets. */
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
  const zip = await JSZip.loadAsync(buf);
  return { f, zip };
}

const parse = (xml: string, name: string) => {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const err = doc.getElementsByTagName('parsererror');
  expect(err.length, `${name} is not well-formed XML: ${err[0]?.textContent?.slice(0, 200)}`).toBe(0);
  return doc;
};
const parts = (zip: JSZip, re: RegExp) => Object.keys(zip.files).filter((n) => re.test(n));
const textOf = async (zip: JSZip, re: RegExp) => (await Promise.all(parts(zip, re).map((n) => zip.file(n)!.async('string')))).join('\n');

describe('PowerPoint export: an Arabic deck', () => {
  it('is a well-formed package: every part parses and every relationship points at a part that exists', async () => {
    const { zip } = await buildPptx({ lang: 'ar' });
    const names = new Set(Object.keys(zip.files));
    for (const n of parts(zip, /\.(xml|rels)$/)) parse(await zip.file(n)!.async('string'), n);
    for (const rel of parts(zip, /\.rels$/)) {
      const doc = parse(await zip.file(rel)!.async('string'), rel);
      const dir = rel.replace(/_rels\/[^/]*\.rels$/, '');
      for (const r of Array.from(doc.getElementsByTagName('Relationship'))) {
        if (r.getAttribute('TargetMode') === 'External') continue;
        const target = r.getAttribute('Target')!;
        const path = target.startsWith('/') ? target.slice(1) : new URL(target, `http://x/${dir}`).pathname.slice(1);
        expect(names.has(path), `${rel} -> ${target}`).toBe(true);
      }
    }
  });

  it('runs every paragraph and every table right to left', async () => {
    const { zip } = await buildPptx({ lang: 'ar' });
    expect(await zip.file('ppt/presentation.xml')!.async('string')).toMatch(/<p:presentation\b[^>]*\srtl="1"/);
    let tables = 0;
    let cells = 0;
    for (const n of parts(zip, /^ppt\/slides\/slide\d+\.xml$/)) {
      const doc = parse(await zip.file(n)!.async('string'), n);
      for (const t of Array.from(doc.getElementsByTagName('a:tblPr'))) {
        tables++;
        expect(t.getAttribute('rtl'), `${n} table`).toBe('1');
      }
      for (const tc of Array.from(doc.getElementsByTagName('a:tc'))) {
        cells++;
        const ps = Array.from(tc.getElementsByTagName('a:pPr'));
        expect(ps.length).toBeGreaterThan(0);
        for (const p of ps) expect(p.getAttribute('rtl'), `${n} table cell`).toBe('1');
      }
      // and every paragraph outside tables too
      for (const p of Array.from(doc.getElementsByTagName('a:pPr'))) expect(p.getAttribute('rtl'), `${n} paragraph`).toBe('1');
    }
    expect(tables).toBeGreaterThan(2);
    expect(cells).toBeGreaterThan(20);
  });

  it('marks Arabic runs as Arabic and gives them a complex-script face', async () => {
    const { zip } = await buildPptx({ lang: 'ar' });
    let arabicRuns = 0;
    for (const n of parts(zip, /^ppt\/slides\/slide\d+\.xml$/)) {
      const doc = parse(await zip.file(n)!.async('string'), n);
      for (const r of Array.from(doc.getElementsByTagName('a:r'))) {
        const text = r.getElementsByTagName('a:t')[0]?.textContent ?? '';
        if (!RTL.test(text)) continue;
        arabicRuns++;
        const pr = r.getElementsByTagName('a:rPr')[0];
        expect(pr.getAttribute('lang'), text).toBe('ar-SA');
        const cs = pr.getElementsByTagName('a:cs')[0];
        expect(cs, text).toBeTruthy();
        expect(cs.getAttribute('typeface')).toBe('Arial');
      }
    }
    expect(arabicRuns).toBeGreaterThan(15);
    const theme = await zip.file('ppt/theme/theme1.xml')!.async('string');
    expect(theme).not.toMatch(/<a:cs typeface=""/);
    expect(theme).toContain('<a:cs typeface="Arial"/>');
  });

  it('has no English label left from the fixed word list', async () => {
    const { zip } = await buildPptx({ lang: 'ar' });
    const all = await textOf(zip, /^ppt\/(slides|slideLayouts|slideMasters)\/[^/]+\.xml$/);
    const text = Array.from(all.matchAll(/<a:t>([^<]*)<\/a:t>/g)).map((m) => m[1]).join('\n');
    const en = deckLabels('en');
    const words = [en.chiefComplaint, en.keyFindings, en.generatedBy, en.presentedBy, en.notesTitle, en.wire, en.notesCol, en.nextVisit, en.rationaleTitle, en.why, en.noEntries, en.addPhotos, en.thankYou, ...en.recLabels, en.clickToAddPhoto, 'Patient', 'click to add', 'PROBLEM LIST', 'TREATMENT STEPS', 'years', 'Dr.'];
    for (const w of words) expect(text, `English label "${w}" in an Arabic deck`).not.toContain(w);
    // and the Arabic ones are there
    const ar = deckLabels('ar');
    for (const w of [ar.chiefComplaint, ar.keyFindings, ar.recLabels[1], ar.clickToAddPhoto]) expect(text, w).toContain(w);
  });
});

describe('PowerPoint export: an English deck with Arabic names', () => {
  it('stays left to right but marks the Arabic runs', async () => {
    const { zip, f } = await buildPptx({ lang: 'en', arabicNames: true });
    expect(await zip.file('ppt/presentation.xml')!.async('string')).not.toMatch(/\srtl="1"/);
    const xml = await textOf(zip, /^ppt\/slides\/slide\d+\.xml$/);
    expect(xml).not.toContain('<a:tblPr rtl="1"');
    const doc = parse(await zip.file('ppt/slides/slide1.xml')!.async('string'), 'slide1');
    const run = Array.from(doc.getElementsByTagName('a:r')).find((r) => (r.getElementsByTagName('a:t')[0]?.textContent ?? '').includes(f.c.patient.name.split(' ')[0]))!;
    expect(run.getElementsByTagName('a:rPr')[0].getAttribute('lang')).toBe('ar-SA');
    expect(run.getElementsByTagName('a:cs')[0].getAttribute('typeface')).toBe('Arial');
    expect(await zip.file('ppt/theme/theme1.xml')!.async('string')).toContain('<a:cs typeface=""');
  });
});

describe('PowerPoint post-processing pieces', () => {
  it('rewrites a run with Arabic text and leaves a Latin run alone', () => {
    const latin = '<a:r><a:rPr lang="en-US" sz="1200" dirty="0"><a:solidFill><a:srgbClr val="000000"/></a:solidFill></a:rPr><a:t>abc</a:t></a:r>';
    expect(arabicRun(latin)).toBe(latin);
    const run = '<a:r><a:rPr lang="en-US" sz="1200" b="1" dirty="0"><a:solidFill><a:srgbClr val="000000"/></a:solidFill><a:latin typeface="Calibri"/><a:ea typeface="Calibri"/><a:cs typeface="Calibri"/></a:rPr><a:t>مرحبا</a:t></a:r>';
    const out = arabicRun(run);
    expect(out).toContain('lang="ar-SA"');
    expect(out).not.toContain('en-US');
    expect(out).toContain('<a:cs typeface="Arial"/>');
    expect(out).toContain('<a:latin typeface="Calibri"/>');
    expect(out).toContain('b="1"');
  });

  it('adds a complex-script face after the other font children, and handles a self-closing rPr', () => {
    const run = '<a:r><a:rPr lang="en-US" sz="1200"><a:solidFill><a:srgbClr val="000000"/></a:solidFill><a:latin typeface="Calibri"/></a:rPr><a:t>ب</a:t></a:r>';
    expect(arabicRun(run)).toMatch(/<a:latin typeface="Calibri"\/><a:cs typeface="Arial"\/><\/a:rPr>/);
    expect(arabicRun('<a:r><a:rPr lang="en-US"/><a:t>ب</a:t></a:r>')).toBe('<a:r><a:rPr lang="ar-SA"><a:cs typeface="Arial"/></a:rPr><a:t>ب</a:t></a:r>');
  });

  it('keeps an Arabic-capable complex-script face the deck already chose', () => {
    const run = '<a:r><a:rPr lang="en-US"><a:latin typeface="Times New Roman"/><a:cs typeface="Times New Roman"/></a:rPr><a:t>ب</a:t></a:r>';
    expect(arabicRun(run)).toContain('<a:cs typeface="Times New Roman"/>');
  });

  it('adds rtl to paragraphs and tables once, and never twice', () => {
    const xml = '<a:tbl><a:tblPr/><a:p><a:pPr indent="0" marL="0"/></a:p><a:p><a:pPr rtl="1"  algn="r"/></a:p><a:p><a:pPr/></a:p></a:tbl>';
    const out = rtlParagraphs(xml);
    expect(out).toBe('<a:tbl><a:tblPr rtl="1"/><a:p><a:pPr rtl="1" indent="0" marL="0"/></a:p><a:p><a:pPr rtl="1"  algn="r"/></a:p><a:p><a:pPr rtl="1"/></a:p></a:tbl>');
    expect(rtlParagraphs(out)).toBe(out);
  });

  it('returns a part untouched when it has nothing to do, and the theme gets a face', () => {
    const plain = '<p:sld><a:p><a:pPr/><a:r><a:rPr lang="en-US"/><a:t>x</a:t></a:r></a:p></p:sld>';
    expect(arabicPart(plain, false)).toBe(plain);
    expect(arabicTheme('<a:cs typeface=""/><a:cs typeface=""/>')).toBe('<a:cs typeface="Arial"/><a:cs typeface="Arial"/>');
  });

  it('hands back the original file when it cannot open it', async () => {
    const junk = new Uint8Array([1, 2, 3, 4]).buffer;
    expect(await postprocessPptx(junk, 'fade')).toBe(junk);
  });
});
