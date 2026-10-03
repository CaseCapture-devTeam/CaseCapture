import { describe, expect, it } from 'vitest';
import { buildLivePreviewContext, type DeckContext } from '../context';
import { fakeThumbs, fixtureCase } from '../preview/fixtures';
import { DARK_WEB, JOURNAL_WEB, PATIENT_WEB, brandWebStyle, type StyleId } from '../looks/exportStyles';
import type { BrandPalette } from '../looks/brandPalette';
import { ISTYLES } from '../styles';
import { buildInteractiveHtml, caseHtmlData } from './index';

const LOGO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const PALETTE: BrandPalette = { primary: '1D4ED8', accent: 'F59E0B', accentFromLogo: true };

function ctxFor(opts: { style?: StyleId; lang?: 'en' | 'ar'; brand?: boolean; mutate?: (f: ReturnType<typeof fixtureCase>) => void } = {}): DeckContext {
  const f = fixtureCase('ortho', { lang: opts.lang ?? 'en' });
  if (opts.style) f.c.output = { ...f.c.output, style: opts.style };
  // the dentist picked a before and an after photo on the photos step
  f.c.beforeIds = [f.photos[0].id];
  f.c.afterIds = [f.photos[3].id];
  opts.mutate?.(f);
  const brand = opts.brand === false ? undefined : { clinic: 'Smile Clinic', logoDataUrl: LOGO, palette: PALETTE };
  return buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos), brand, watermark: null });
}
const html = (opts: Parameters<typeof ctxFor>[0] = {}) => buildInteractiveHtml(ctxFor(opts));
const cssVar = (page: string, name: string) => new RegExp(`--${name}:#([0-9A-Fa-f]{6})`).exec(page)?.[1];
const sectionNames = (page: string) => [...page.matchAll(/<section class="sec ([a-z ]+)"/g)].map((m) => m[1].trim());

describe('the web page gets the chosen style', () => {
  it('no style: the page is what it was (Aurora), with no numbering, no clinic block and no frames', async () => {
    const page = await html({ brand: false });
    expect(cssVar(page, 'bg')).toBe(ISTYLES.aurora.bg);
    expect(page).not.toContain('class="secnum"');
    expect(page).not.toContain('<img class="cl-logo"');
    expect(page).not.toMatch(/<body class="[^"]*frames-thin/);
    expect(page).not.toMatch(/<body class="light/);
    expect(page).toContain('Thank you');
  });

  it('dark studio: near-black page, one accent, thin light photo frames', async () => {
    const page = await html({ style: 'dark' });
    expect(cssVar(page, 'bg')).toBe(DARK_WEB.bg);
    expect(cssVar(page, 'a')).toBe(DARK_WEB.a);
    expect(cssVar(page, 'ona')).toBe(DARK_WEB.ona);
    expect(page).toMatch(/<body class="[^"]*frames-thin/);
    expect(page).not.toMatch(/<body class="light/);
    // the light wordmark (the dark one would vanish)
    expect(page).toContain('src="/brand/wordmark-color-dark.png"');
  });

  it('journal: white page, serif type, numbered sections, figure captions and a References section', async () => {
    const page = await html({ style: 'journal' });
    expect(cssVar(page, 'bg')).toBe(JOURNAL_WEB.bg);
    expect(page).toMatch(/<body class="light journal/);
    expect(page).toContain("--font:Georgia");
    const nums = [...page.matchAll(/class="secnum">(\d+)\./g)].map((m) => Number(m[1]));
    expect(nums.length).toBeGreaterThan(3);
    expect(nums).toEqual(nums.map((_, i) => i + 1));
    const figs = [...page.matchAll(/<figcaption>Figure (\d+)\. /g)].map((m) => Number(m[1]));
    expect(figs.length).toBeGreaterThan(2);
    expect(figs).toEqual(figs.map((_, i) => i + 1));
    expect(sectionNames(page).at(-2)).toBe('refs');
    expect(page).toContain('[1] Author A, Author B. Title of the article. Journal name. Year;Volume(Issue):Pages.');
    expect(page).not.toContain('class="pre"'); // the lead words of the other styles are gone
  });

  it('journal uses the dentist’s own reference lines, escaped, when there are some', async () => {
    const page = await html({ style: 'journal', mutate: (f) => (f.c.references = ['Smith J. <b>Cases</b>. 2020.', '']) });
    expect(page).toContain('<li>Smith J. &lt;b&gt;Cases&lt;/b&gt;. 2020.</li>');
    expect(page).not.toContain('Author A, Author B');
  });

  it('the other styles carry no references and no figure captions', async () => {
    for (const style of ['dark', 'patient', 'brand'] as const) {
      const page = await html({ style });
      expect(page, style).not.toContain('class="reflist"');
      expect(page, style).not.toContain('<figcaption>Figure');
    }
  });

  it('patient-friendly: hides the clinical sections, shows the steps as "What we did" bullets, plain headings', async () => {
    const page = await html({ style: 'patient' });
    expect(cssVar(page, 'bg')).toBe(PATIENT_WEB.bg);
    expect(page).toMatch(/<body class="light[^"]* patient/);
    const names = sectionNames(page);
    for (const hidden of ['clinical', 'cols', 'plan', 'gal']) expect(names, hidden).not.toContain(hidden);
    expect(names).toContain('steps simple');
    expect(names).toContain('ba');
    expect(page).toContain('class="simple-list');
    expect(page).toContain('What we did');
    expect(page).not.toContain('class="pre"');
    // the fixture's clinical content is not on the page
    const f = fixtureCase('ortho');
    const problemText = f.sp.problem.flatMap((_col, i) => f.c.problem[String(i)]?.map((t) => t.text) ?? []);
    expect(problemText.length).toBeGreaterThan(0);
    for (const t of problemText) expect(page).not.toContain(`>${t}<`);
    expect(page).not.toContain('Case Documentation');
    expect(page).not.toContain('class="pill'); // the key-findings pills
    expect(page).not.toContain('class="planrow"');
  });

  it('patient-friendly data: the steps list is the first 8 steps and follows hidden slides', async () => {
    const data = await caseHtmlData(ctxFor({ style: 'patient' }));
    expect(data.stepsList.length).toBeGreaterThan(0);
    expect(data.stepsList.length).toBeLessThanOrEqual(8);
    expect(data.clinical).toEqual([]);
    expect(data.problem).toEqual([]);
    expect(data.plan).toEqual([]);
    expect(data.gallery).toEqual([]);
    expect(data.baHeading).toBe('Before · After');
    const hidden = await caseHtmlData(ctxFor({ style: 'patient', mutate: (f) => (f.c.slides.hidden = ['steps']) }));
    expect(hidden.stepsList).toEqual([]);
    // the classic page keeps everything
    const classic = await caseHtmlData(ctxFor());
    expect(classic.stepsList).toEqual([]);
    expect(classic.gallery.length).toBeGreaterThan(0);
  });

  it('patient-friendly page in Arabic: plain Arabic words and right-to-left', async () => {
    const page = await html({ style: 'patient', lang: 'ar' });
    expect(page).toContain('<html lang="ar" dir="rtl" class="no-js">');
    expect(page).toContain('ما قمنا به');
    expect(page).toContain('قبل · بعد');
    expect(page).toContain('شكرًا لكم');
  });

  it('clinic brand: the page colours come from the logo, text kept readable', async () => {
    const web = brandWebStyle(PALETTE);
    const page = await html({ style: 'brand' });
    expect(cssVar(page, 'bg')).toBe(web.bg);
    expect(cssVar(page, 'a')).toBe(web.a);
    expect(cssVar(page, 'ona')).toBe(web.ona);
    expect(web.bg).not.toBe(ISTYLES.aurora.bg);
  });

  it('clinic brand without a logo palette uses the default page style', async () => {
    const f = fixtureCase('ortho');
    f.c.output = { ...f.c.output, style: 'brand' };
    const ctx = buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos), brand: { clinic: 'Smile Clinic', logoDataUrl: null, palette: null } });
    expect(cssVar(await buildInteractiveHtml(ctx), 'bg')).toBe(ISTYLES.aurora.bg);
  });
});

describe('the clinic’s logo and name on the web page', () => {
  it('shows them top left and on the closing screen', async () => {
    const page = await html();
    expect(page).toContain(`<div class="clinic"><img class="cl-logo" src="${LOGO}" alt=""><b>Smile Clinic</b></div>`);
    expect(page).toContain(`<div class="cl-closing"><img class="cl-logo" src="${LOGO}" alt=""><b>Smile Clinic</b></div>`);
    // the CaseCapture credit stays
    expect(page).toContain('<span class="gen">Generated by</span>');
  });

  it('shows the name alone when there is no logo, and the logo alone when there is no name', async () => {
    const f = fixtureCase('ortho');
    const mk = (clinic: string, logo: string | null) =>
      buildInteractiveHtml(buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos), brand: { clinic, logoDataUrl: logo } }));
    const nameOnly = await mk('Smile Clinic', null);
    expect(nameOnly).toContain('<div class="clinic"><b>Smile Clinic</b></div>');
    expect(nameOnly).not.toContain('<img class="cl-logo"');
    const logoOnly = await mk('', LOGO);
    expect(logoOnly).toContain(`<div class="clinic"><img class="cl-logo" src="${LOGO}" alt=""></div>`);
    expect(logoOnly).not.toContain('<b>Smile Clinic</b>');
  });

  it('is absent when the plan has no branding (the export passes no brand), and escapes the clinic name', async () => {
    const none = await html({ brand: false });
    expect(none).not.toContain('class="clinic"');
    expect(none).not.toContain('class="cl-closing"');
    const f = fixtureCase('ortho');
    const page = await buildInteractiveHtml(buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: fakeThumbs(f.photos), brand: { clinic: '<script>x</script> & Co', logoDataUrl: null } }));
    expect(page).toContain('&lt;script&gt;x&lt;/script&gt; &amp; Co');
    expect(page).not.toContain('<script>x</script>');
  });

  it('is on every style’s page, not only the brand style', async () => {
    for (const style of ['dark', 'journal', 'patient', 'social'] as const) expect(await html({ style }), style).toContain('<b>Smile Clinic</b>');
  });
});
