import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';
import { buildInteractiveHtml, footerLine } from '../html';
import { makeRecorder } from '../pdf/render';
import { buildDeck } from '../pptx/deck';
import { postprocessPptx } from '../pptx/postprocess';
import { madeWith } from '../madeWith';
import { deckFixture, type FixtureOptions } from './fixtures';

// building a whole deck takes seconds, more when the machine is busy
vi.setConfig({ testTimeout: 60000 });

const ORIGIN = 'https://casecapture.pages.dev';
const URL_EN = `${ORIGIN}/register?src=file`;
const HOST = 'casecapture.pages.dev/register?src=file';

const fixture = (o: FixtureOptions, withLine: boolean, watermark?: string | null) =>
  deckFixture({
    ...o,
    mutateCtx: (ctx) => {
      ctx.madeWith = withLine ? madeWith(o.lang, ORIGIN) : null;
      if (watermark !== undefined) ctx.watermark = watermark;
      o.mutateCtx?.(ctx);
    },
  });
const noClinicLogo = (ctx: { brand: object }) => void (ctx.brand = { ...ctx.brand, logoDataUrl: null });

/** The `<a>` links of a page that lead to the sign-up address. */
const signUpLinks = (html: string) => [...new DOMParser().parseFromString(html, 'text/html').querySelectorAll('a')].filter((a) => /\/register\?src=/.test(a.getAttribute('href') ?? ''));

describe.each(['en', 'ar'] as const)('web page (%s): the sign-up line', (lang) => {
  const words = madeWith(lang, ORIGIN);

  it('is in the closing block after the CaseCapture mark and in the footer, both links to /register?src=file', async () => {
    const f = fixture({ lang }, true, null);
    const html = await buildInteractiveHtml(f.ctx);
    const closing = /<section class="sec closing"[\s\S]*?<\/section>/.exec(html)![0];
    expect(closing).toContain(`<a class="madewith" href="${URL_EN}" target="_blank" rel="noopener">${words.line} · ${words.cta}</a>`);
    expect(closing.indexOf('class="cclogo"')).toBeLessThan(closing.indexOf('class="madewith"'));
    const links = signUpLinks(html);
    expect(links.map((a) => a.className)).toEqual(['madewith', 'ccmw']);
    for (const a of links) {
      expect(a.getAttribute('href')).toBe(URL_EN);
      expect(a.getAttribute('rel')).toBe('noopener');
      expect(a.getAttribute('target')).toBe('_blank');
      expect(a.textContent).toBe(`${words.line} · ${words.cta}`);
    }
  });

  it('puts the footer after the last script and plain in the page, so it shows without JavaScript', async () => {
    const f = fixture({ lang }, true, null);
    const html = await buildInteractiveHtml(f.ctx);
    const footer = footerLine(f.ctx);
    expect(html).toContain(`${footer}</body>`);
    expect(html.indexOf(footer)).toBeGreaterThan(html.lastIndexOf('</script>'));
  });

  it('the footer lets taps through to the page; only the link takes them', async () => {
    const f = fixture({ lang }, true, null);
    const footer = footerLine(f.ctx);
    expect(footer).toMatch(/^<div style="position:fixed;bottom:10px;inset-inline:0;text-align:center;pointer-events:none;/);
    const a = /<a [^>]*>/.exec(footer)![0];
    expect(a).toContain('pointer-events:auto');
    expect(footer.replace(a, '')).not.toContain('pointer-events:auto');
  });

  it('printing drops the footer link, while the closing block keeps its link', async () => {
    const f = fixture({ lang }, true, null);
    const html = await buildInteractiveHtml(f.ctx);
    const css = html.split('</style>')[0]!;
    const print = css.slice(css.indexOf('@media print{'));
    expect(print).toMatch(/\.ccmw[,{]/);
    expect(print).not.toMatch(/\.madewith/);
  });

  it('is not there at all without it', async () => {
    const f = fixture({ lang }, false, null);
    const html = await buildInteractiveHtml(f.ctx);
    expect(html).not.toContain('register?src=');
    expect(html).not.toContain('<a class="madewith"');
    expect(html).not.toContain('class="ccmw"');
    expect(footerLine(f.ctx)).toBe('');
  });

  it('escapes what it prints', async () => {
    const f = fixture({ lang }, true, null);
    f.ctx.madeWith = { line: 'A <b>&</b>', cta: '"x"', url: 'https://x.test/register?src=file&a="1"', scan: null };
    const html = await buildInteractiveHtml(f.ctx);
    expect(html).not.toContain('<b>&</b>');
    expect(signUpLinks(html)[0]!.getAttribute('href')).toBe('https://x.test/register?src=file&a="1"');
  });
});

describe('web page: the watermark and the sign-up line', () => {
  const WM = 'CaseCapture trial';
  const old = (wm: string) => `<div style="position:fixed;bottom:10px;inset-inline:0;text-align:center;pointer-events:none;font:12px system-ui;opacity:.6;z-index:70">${wm}</div></body>`;

  it('the watermark alone is exactly the line it always was', async () => {
    const f = fixture({ lang: 'en' }, false, WM);
    const html = await buildInteractiveHtml(f.ctx);
    expect(html).toContain(old(WM));
    expect(html).not.toContain('register?src=');
  });

  it('both together: one footer holding the watermark and then the link', async () => {
    const f = fixture({ lang: 'en' }, true, WM);
    const html = await buildInteractiveHtml(f.ctx);
    const footer = footerLine(f.ctx);
    expect(footer.startsWith('<div style="position:fixed;bottom:10px;')).toBe(true);
    expect(footer.indexOf(WM)).toBeGreaterThan(0);
    expect(footer.indexOf(WM)).toBeLessThan(footer.indexOf('<a '));
    expect(html.split(WM).length - 1).toBe(1);
    expect(html.split('class="ccmw"').length - 1).toBe(1);
  });

  it('the link alone: a footer without a watermark', async () => {
    const f = fixture({ lang: 'en' }, true, null);
    expect(footerLine(f.ctx)).toMatch(/^<div [^>]*><a class="ccmw"/);
  });
});

/* ---------- PowerPoint and PDF: one deck builder ---------- */
type Op = ['text', string | { text: string; options?: unknown }[], Record<string, unknown>];
function recordDeck(f: ReturnType<typeof deckFixture>) {
  const rec = makeRecorder();
  buildDeck(f.ctx, rec);
  return rec;
}
const textOf = (op: Op) => (typeof op[1] === 'string' ? op[1] : op[1].map((r) => r.text).join(''));
const lineOps = (slide: { _ops: unknown[][] }) => (slide._ops as Op[]).filter((o) => o[0] === 'text' && textOf(o).includes(HOST));
const find = (slide: { _ops: unknown[][] }, text: string) => (slide._ops as Op[]).find((o) => o[0] === 'text' && textOf(o) === text)![2] as { x: number; y: number; w: number; rtlMode?: boolean };

describe.each(['en', 'ar'] as const)('PDF / PowerPoint deck (%s): the sign-up line', (lang) => {
  const words = madeWith(lang, ORIGIN);

  it('every slide carries it once (the cover too when the clinic has no logo): small, muted, linked', () => {
    const f = fixture({ lang, mutateCtx: noClinicLogo }, true);
    const rec = recordDeck(f);
    expect(rec.slides.length).toBeGreaterThan(4);
    for (const [i, s] of rec.slides.entries()) {
      const ops = lineOps(s);
      expect(ops, `slide ${i + 1}`).toHaveLength(1);
      const o = ops[0]![2];
      expect(textOf(ops[0]!)).toBe(`${words.line} · ${HOST}`);
      expect(o.fontSize).toBeLessThanOrEqual(8);
      expect(o.color).toBe(i === 0 ? f.ctx.C.headLo : f.ctx.C.muted);
      expect(o.hyperlink).toMatchObject({ url: URL_EN, tooltip: words.cta });
      expect(o.h as number).toBeLessThanOrEqual(0.3);
    }
  });

  it('on content slides it sits left of "Generated by", inside the page, and nothing in the footer overlaps it', () => {
    const f = fixture({ lang }, true, 'CaseCapture trial');
    const s = recordDeck(f).slides[1]!;
    const line = lineOps(s)[0]![2] as { x: number; y: number; w: number };
    const gen = find(s, f.ctx.L.generatedBy);
    const wm = find(s, 'CaseCapture trial');
    const clinic = find(s, f.ctx.brand.clinic);
    expect(line.y).toBe(gen.y);
    expect(line.x + line.w).toBeLessThanOrEqual(gen.x);
    expect(line.x).toBeGreaterThan(0);
    expect(wm.x + wm.w).toBeLessThanOrEqual(line.x);
    expect(clinic.x + clinic.w).toBeLessThanOrEqual(wm.x);
  });

  it('is mirrored for right to left like its neighbours', () => {
    const f = fixture({ lang }, true);
    const s = recordDeck(f).slides[1]!;
    const line = lineOps(s)[0]![2] as { rtlMode?: boolean };
    expect(!!line.rtlMode).toBe(lang === 'ar');
    expect(!!line.rtlMode).toBe(!!find(s, f.ctx.L.generatedBy).rtlMode);
  });

  it('is absent without it, and the footer keeps its old boxes', () => {
    const f = fixture({ lang }, false, 'CaseCapture trial');
    const rec = recordDeck(f);
    for (const s of rec.slides) expect(lineOps(s)).toHaveLength(0);
    const s = rec.slides[1]!;
    const wm = find(s, 'CaseCapture trial');
    const clinic = find(s, f.ctx.brand.clinic);
    expect([wm.x, wm.w, clinic.x, clinic.w]).toEqual([4.2, 5, 0.4, 5]);
  });

  it('the cover keeps the clinic logo alone when the clinic has one (the content slides carry the line)', () => {
    const rec = recordDeck(fixture({ lang }, true));
    expect(lineOps(rec.slides[0]!)).toHaveLength(0);
    expect(lineOps(rec.slides[1]!)).toHaveLength(1);
  });
});

describe('PowerPoint file', () => {
  const build = async (withLine: boolean) => {
    const f = fixture({ lang: 'en', mutateCtx: noClinicLogo }, withLine);
    const { default: PptxGenJS } = await import('pptxgenjs');
    const pptx = new PptxGenJS();
    pptx.defineLayout({ name: 'W', width: 13.333, height: 7.5 });
    pptx.layout = 'W';
    buildDeck(f.ctx, pptx);
    const zip = await JSZip.loadAsync(await postprocessPptx((await pptx.write({ outputType: 'arraybuffer' })) as ArrayBuffer, f.c.output.transition));
    const read = async (re: RegExp) => (await Promise.all(Object.keys(zip.files).filter((n) => re.test(n)).map((n) => zip.file(n)!.async('string')))).join('\n');
    return { xml: (await read(/^ppt\/slideLayouts\/slideLayout\d+\.xml$/)) + (await read(/^ppt\/slides\/slide\d+\.xml$/)), rels: (await read(/^ppt\/slideLayouts\/_rels\/.*\.rels$/)) + (await read(/^ppt\/slides\/_rels\/.*\.rels$/)) };
  };

  it('links the line, keeps the muted colour, and has none without it', async () => {
    const on = await build(true);
    expect(on.xml).toContain(`Made with CaseCapture · ${HOST}`);
    expect(on.rels).toContain(URL_EN);
    expect(on.xml).toContain('hlinkClr');
    // the link points at a relationship that exists (a link to nowhere makes PowerPoint offer to repair the file)
    expect(on.xml).not.toContain('rIdundefined');
    const ids = new Set([...on.xml.matchAll(/<a:hlinkClick r:id="(rId\d+)"/g)].map((m) => m[1]));
    expect(ids.size).toBeGreaterThan(0);
    for (const id of ids) expect(on.rels, id).toContain(`Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${URL_EN}" TargetMode="External"`);
    const off = await build(false);
    expect(off.xml).not.toContain('Made with CaseCapture');
    expect(off.rels).not.toContain('register?src=');
  });
});

describe.each(['en', 'ar'] as const)('PDF file (%s)', (lang) => {
  it('prints the line (words and address) on every page, and nothing without it', async () => {
    const { renderPdf } = await import('../pdf/render');
    const { loadFontFromDisk } = await import('./fixtures');
    const { pdfPageTexts } = await import('./pdfText');
    const make = async (withLine: boolean) => {
      const f = fixture({ lang, mutateCtx: noClinicLogo }, withLine);
      const rec = recordDeck(f);
      const out = await renderPdf(rec, { loadFont: loadFontFromDisk });
      return { out, pages: await pdfPageTexts(out.bytes), count: rec.slides.length };
    };
    const on = await make(true);
    expect(on.out.warnings).toEqual([]);
    expect(on.pages).toHaveLength(on.count);
    for (const [i, p] of on.pages.entries()) expect(p.replace(/\s+/g, ''), `page ${i + 1}`).toContain(HOST);
    const off = await make(false);
    for (const p of off.pages) expect(p).not.toContain('register');
  });
});
