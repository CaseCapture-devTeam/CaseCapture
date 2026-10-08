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

describe.each(['en', 'ar'] as const)('PowerPoint export: the treatment journey (%s)', (lang) => {
  const words = deckLabels(lang);
  const slideTexts = async (zip: JSZip) => {
    const out: { name: string; xml: string; text: string[] }[] = [];
    for (const n of parts(zip, /^ppt\/slides\/slide\d+\.xml$/)) {
      const xml = await zip.file(n)!.async('string');
      out.push({ name: n, xml, text: Array.from(xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)).map((m) => m[1]!) });
    }
    return out;
  };

  it('adds a journey slide to a started case, with the words, the owner, the dates and the drawn marks', async () => {
    const { zip } = await buildPptx({ lang, journey: { stages: 4, steps: 3 } });
    const slides = await slideTexts(zip);
    const journey = slides.filter((s) => s.text.includes(words.journeyTitle));
    expect(journey).toHaveLength(1);
    const text = journey[0]!.text.join('|');
    for (const w of [words.done, words.now, words.next, words.skipped]) expect(text, w).toContain(w);
    expect(text).toContain(lang === 'ar' ? 'مع د. منى' : 'with Dr. Mona');
    expect(text).toContain(lang === 'ar' ? 'مع د. سارة' : 'with Dr. Sara');
    expect(text).toMatch(lang === 'ar' ? /12 \S+/ : /12 Oct/);
    // the marks are shapes (discs and rings), the tick's rising stroke is a flipped line, and the timeline joins them
    const xml = journey[0]!.xml;
    expect((xml.match(/prst="ellipse"/g) ?? []).length).toBeGreaterThanOrEqual(5);
    expect(xml).toContain('flipV="1"');
    expect(xml).toContain('prst="line"');
    // the journey comes right after the steps slide
    const order = slides.map((s) => s.name).sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));
    const stepsAt = order.indexOf(slides.filter((s) => s.text.includes(lang === 'ar' ? 'خطوات العلاج' : 'Treatment steps')).pop()!.name);
    expect(order[stepsAt + 1]).toBe(journey[0]!.name);
  });

  it('mirrors the journey in an Arabic deck: every paragraph right to left, the marks on the right', async () => {
    const { zip } = await buildPptx({ lang, journey: { stages: 4, steps: 3 } });
    const journey = (await slideTexts(zip)).find((s) => s.text.includes(words.journeyTitle))!;
    const doc = parse(journey.xml, journey.name);
    const rtl = Array.from(doc.getElementsByTagName('a:pPr')).map((p) => p.getAttribute('rtl'));
    expect(rtl.every((v) => (lang === 'ar' ? v === '1' : v !== '1'))).toBe(true);
    // the first mark's disc: left of the middle in English, right of it in Arabic (the slide is 13.333 in = 12192000 EMU wide)
    const disc = Array.from(doc.getElementsByTagName('p:sp')).find((sp) => sp.getElementsByTagName('a:prstGeom')[0]?.getAttribute('prst') === 'ellipse')!;
    const x = Number(disc.getElementsByTagName('a:off')[0]!.getAttribute('x'));
    if (lang === 'ar') expect(x).toBeGreaterThan(12192000 / 2);
    else expect(x).toBeLessThan(12192000 / 2);
  });

  it('adds nothing to a case that has not started (no journey slide, the same slide count as before)', async () => {
    const plain = await slideTexts((await buildPptx({ lang })).zip);
    expect(plain.some((s) => s.text.includes(words.journeyTitle))).toBe(false);
    const started = await slideTexts((await buildPptx({ lang, journey: { stages: 4, steps: 3 } })).zip);
    expect(started.length).toBe(plain.length + 1);
  });

  it('splits a long journey over two slides and keeps the part numbers', async () => {
    const { zip } = await buildPptx({ lang, journey: { stages: 9, steps: 4 } });
    const titles = (await slideTexts(zip)).flatMap((s) => s.text).filter((t) => t.startsWith(words.journeyTitle));
    expect(titles).toEqual([`${words.journeyTitle} (1/2)`, `${words.journeyTitle} (2/2)`]);
  });
});

describe.each(['en', 'ar'] as const)('PowerPoint export: the Treatment team (%s)', (lang) => {
  const words = deckLabels(lang);
  const slideTexts = async (zip: JSZip) => {
    const out: { name: string; xml: string; text: string[] }[] = [];
    for (const n of parts(zip, /^ppt\/slides\/slide\d+\.xml$/)) {
      const xml = await zip.file(n)!.async('string');
      out.push({ name: n, xml, text: Array.from(xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)).map((m) => m[1]!) });
    }
    return out;
  };
  const num = (s: { name: string }) => Number(s.name.match(/\d+/)![0]);

  it('adds a team slide right after the journey: the names, the role words, the specialty, the stage chips and the initials', async () => {
    const { zip } = await buildPptx({ lang, journey: { stages: 4, steps: 3 }, team: 4 });
    const slides = (await slideTexts(zip)).sort((a, b) => num(a) - num(b));
    const team = slides.filter((s) => s.text.includes(words.teamTitle));
    expect(team).toHaveLength(1);
    const text = team[0]!.text.join('|');
    const names = lang === 'ar' ? ['د. سارة عادل', 'د. منى حسن', 'د. عمر خالد', 'د. ليلى نور'] : ['Dr Sara Adel', 'Dr Mona Hassan', 'Dr Omar Khaled', 'Dr Laila Nour'];
    for (const n of names) expect(text, n).toContain(n);
    expect(text).toContain(words.teamLead);
    expect(text).toContain(words.teamColleague);
    expect(text).toContain(lang === 'ar' ? 'مرحلة 2' : 'Phase 2');
    expect(text).toContain(lang === 'ar' ? 'سع' : 'SA');
    // the lead comes before the viewer
    expect(text.indexOf(names[0]!)).toBeLessThan(text.indexOf(names[3]!));
    // avatars are discs, chips are rounded boxes
    expect((team[0]!.xml.match(/prst="ellipse"/g) ?? []).length).toBe(4);
    expect(team[0]!.xml).toContain('prst="roundRect"');
    // right after the journey slide
    const journey = slides.find((s) => s.text.includes(words.journeyTitle))!;
    expect(slides[slides.indexOf(journey) + 1]).toBe(team[0]);
  });

  it('adds nothing for a case that is not shared, and one slide for a shared one', async () => {
    const plain = await slideTexts((await buildPptx({ lang, journey: { stages: 4, steps: 3 } })).zip);
    expect(plain.some((s) => s.text.includes(words.teamTitle))).toBe(false);
    const shared = await slideTexts((await buildPptx({ lang, journey: { stages: 4, steps: 3 }, team: 3 })).zip);
    expect(shared.length).toBe(plain.length + 1);
  });

  it('splits nine dentists over two slides with part numbers', async () => {
    const { zip } = await buildPptx({ lang, journey: { stages: 4, steps: 3 }, team: 9 });
    const titles = (await slideTexts(zip)).flatMap((s) => s.text).filter((t) => t.startsWith(words.teamTitle));
    expect(titles).toEqual([`${words.teamTitle} (1/2)`, `${words.teamTitle} (2/2)`]);
  });

  it('mirrors in an Arabic deck: every paragraph right to left, the first avatar on the right', async () => {
    const { zip } = await buildPptx({ lang, journey: { stages: 4, steps: 3 }, team: 3 });
    const slide = (await slideTexts(zip)).find((s) => s.text.includes(words.teamTitle))!;
    const doc = parse(slide.xml, slide.name);
    const rtl = Array.from(doc.getElementsByTagName('a:pPr')).map((p) => p.getAttribute('rtl'));
    expect(rtl.every((v) => (lang === 'ar' ? v === '1' : v !== '1'))).toBe(true);
    const disc = Array.from(doc.getElementsByTagName('p:sp')).find((sp) => sp.getElementsByTagName('a:prstGeom')[0]?.getAttribute('prst') === 'ellipse')!;
    const x = Number(disc.getElementsByTagName('a:off')[0]!.getAttribute('x'));
    if (lang === 'ar') expect(x).toBeGreaterThan(12192000 / 2);
    else expect(x).toBeLessThan(12192000 / 2);
  });
});
