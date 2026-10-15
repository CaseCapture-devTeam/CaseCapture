import { test, createAccount, login } from './support/app';
import { buildFullCase, goStep } from './support/flows';
test('explore video frames', async ({ page, request }) => {
  await login(page, await createAccount(request));
  const c = await buildFullCase(page, { tick: true, hero: true });
  await goStep(page, c.url, 'export');
  await page.getByRole('button', { name: /^Video/ }).click();
  const d = page.getByRole('dialog');
  await d.locator('input[type=range]').waitFor({ timeout: 30000 });
  const slider = d.locator('input[type=range]');
  const max = Number(await slider.getAttribute('max'));
  const canvas = d.locator('canvas').first();
  for (const f of [0.08, 0.25, 0.45, 0.6, 0.75]) {
    await slider.evaluate((el: HTMLInputElement, v) => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      set.call(el, String(v));
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }, max * f);
    await page.waitForTimeout(900);
    await canvas.screenshot({ path: `beta-shots/vf-${Math.round(f * 100)}.png` });
  }
});
