import { test as base, expect, type Page } from '@playwright/test';
import { TEST_LOGIN } from '../fixtures/api';
import { mockApi, type ApiMock } from './mockApi';
import { ED25519_SHIM } from './ed25519Shim';

/** Sign in through the real login page (the server's answer comes from the in-browser mock) and wait for the signed-in app. */
export async function signIn(page: Page): Promise<void> {
  await page.goto('/login');
  await page.locator('input[name="username"]').fill(TEST_LOGIN.identifier);
  await page.locator('input[name="password"]').fill(TEST_LOGIN.password);
  await page.locator('form button[type="submit"]').click();
  await page.waitForFunction(() => !location.pathname.startsWith('/login'), undefined, { timeout: 20_000 });
  await expect(page.locator('#root')).not.toBeEmpty();
}

export const test = base.extend<{ api: ApiMock; app: Page }>({
  api: async ({ context }, provide) => {
    await context.addInitScript(ED25519_SHIM);
    await provide(await mockApi(context));
  },
  /** A page that is signed in to the app. */
  app: async ({ page, api }, provide) => {
    void api;
    await signIn(page);
    await provide(page);
  },
});

export { expect };
