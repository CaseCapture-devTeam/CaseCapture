import { test, expect } from '@playwright/test';
import { brokenPictures, hiddenContent, overflowing } from './support/htmlProbe';

/** The questions the web-page specs ask (hidden text, sticking out, broken pictures) must be able to say "yes": checked on small made-up pages. */

const PX = 'data:image/gif;base64,R0lGODlhAQABAIAAAAUEBAAAACwAAAAAAQABAAACAkQBADs=';

test.describe('probes of the web-page specs', () => {
  test('hiddenContent finds faded, blurred and wiped-away text, and leaves clear text alone', async ({ page }) => {
    await page.setContent(`<body><main>
      <h1 id="a">Clear</h1>
      <h2 id="b" style="opacity:0">Faded</h2>
      <h2 id="c" style="opacity:.3">Half faded</h2>
      <h2 id="d" style="filter:blur(16px)">Blurred</h2>
      <h2 id="e" style="clip-path:inset(0 100% 0 0)">Wiped</h2>
      <h2 id="f" style="clip-path:inset(0px 0px 0px 0px)">Fully shown</h2>
      <div style="opacity:0"><p id="g">Inside a faded box</p></div>
      <h2 style="display:none">Hidden on purpose</h2>
      <p style="opacity:.88">Soft but readable</p>
    </main></body>`);
    const found = (await hiddenContent(page, null)).join('\n');
    for (const w of ['Faded', 'Half faded', 'Blurred', 'Wiped', 'Inside a faded box']) expect(found, w).toContain(w);
    for (const w of ['Clear', 'Fully shown', 'Hidden on purpose', 'Soft but readable']) expect(found, w).not.toContain(w);
  });

  test('overflowing finds a box wider than the screen and a page that scrolls sideways', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 700 });
    await page.setContent('<meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0"><div style="width:300px;height:40px">fits</div></body>');
    expect(await overflowing(page)).toEqual([]);
    await page.setContent('<meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0"><div style="width:600px;height:40px">too wide</div></body>');
    expect((await overflowing(page)).join('\n')).toMatch(/too wide|600|wide/);
  });

  test('brokenPictures finds a picture that did not decode', async ({ page }) => {
    await page.setContent(`<body><img id="ok" src="${PX}"><img id="bad" class="oops" src="data:image/png;base64,AAAA"></body>`);
    await page.waitForFunction(() => Array.from(document.images).every((i) => i.complete));
    const bad = await brokenPictures(page);
    expect(bad).toHaveLength(1);
    expect(bad[0]).toContain('oops');
  });
});
