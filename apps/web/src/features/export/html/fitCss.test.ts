import { describe, expect, it } from 'vitest';
import { buildLivePreviewContext } from '../context';
import { fixtureCase } from '../preview/fixtures';
import { buildInteractiveHtml } from './index';
import { FIT_CSS } from './fitCss';

/** The case page keeps inside the width of a phone: the rules are in the file (the browser tests prove they work). */
async function page(motion: 'flow' | 'slides' | 'cinematic' | 'kinetic', lang: 'en' | 'ar' = 'en'): Promise<string> {
  const f = fixtureCase('ortho', { lang });
  f.c.output = { ...f.c.output, motion };
  const ctx = buildLivePreviewContext(f.c, f.sp, f.photos, { thumbs: new Map(), brand: undefined, watermark: null });
  return buildInteractiveHtml(ctx);
}

describe('the case page fits a phone', () => {
  for (const motion of ['flow', 'slides', 'cinematic', 'kinetic'] as const) {
    it(`${motion}: carries the fit rules once, after the layout rules they correct`, async () => {
      const html = await page(motion);
      expect(html.split(FIT_CSS).length - 1).toBe(1);
      expect(html.indexOf(FIT_CSS)).toBeGreaterThan(html.indexOf('.arr-panel .colgrid{grid-template-columns:1fr 1fr}'));
      expect(html.indexOf(FIT_CSS)).toBeGreaterThan(html.indexOf('.js .scroller{height:100vh'));
      expect(html.indexOf(FIT_CSS)).toBeGreaterThan(html.indexOf('.js .m-cinematic .sec{'));
    });
  }

  it('the scrolling boxes never scroll sideways, a section clips its glows sideways, and the deck keeps its own horizontal scroller', async () => {
    const html = await page('flow');
    expect(html).toContain('overflow-y:scroll;scroll-snap-type:y proximity'); // the rule the fit rules correct
    expect(FIT_CSS).toContain('.js .scroller{overflow-x:hidden}');
    expect(FIT_CSS).toContain('@supports (overflow:clip){.sec{overflow-x:clip}}');
    expect(html).toContain('.js .m-slides .scroller{display:flex;flex-direction:row;height:100vh;height:100dvh;overflow-x:auto;');
  });

  it('long unbroken words break, and the two-column and wide layouts give way on a phone', () => {
    expect(FIT_CSS).toMatch(/\.name,[^{]*\.pill,[^{]*\.pl-v span,[^{]*\.tchips span,[^{]*\.reflist[^{]*\{overflow-wrap:anywhere\}/);
    expect(FIT_CSS).toContain('@media(max-width:820px){.arr-panel .colgrid{grid-template-columns:minmax(0,1fr)}');
    expect(FIT_CSS).toContain('@media screen and (max-width:640px){.sec.sec{padding-inline-end:max(6vw,32px,');
    expect(FIT_CSS).toContain('.arr-wide .grid{grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr))}');
    expect(FIT_CSS).toContain('.arr-wide .colgrid{grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr))}');
    expect(FIT_CSS).not.toContain('!important');
  });
});
