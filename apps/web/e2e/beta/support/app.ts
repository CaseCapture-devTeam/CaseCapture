import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test as base, expect, type APIRequestContext, type Browser, type BrowserContext, type Page } from '@playwright/test';

const here = dirname(fileURLToPath(import.meta.url));
const logFile = resolve(here, '../../..', process.env.BETA_STATE_DIR ?? 'e2e/.generated/beta', 'api.log');

export const OWNER = { email: 'owner-beta@example.test', password: 'Beta-Owner-pass-1' };
export const PASSWORD = 'Beta-Pass-2026x';

let counter = 0;
export interface TestUser {
  name: string;
  email: string;
  phone: string;
  password: string;
}
/** A made-up dentist that exists nowhere else (unique per call, so journeys never meet). */
export function newUser(tag = 'dr'): TestUser {
  counter += 1;
  const n = `${Date.now().toString().slice(-7)}${counter}`.slice(-8).padStart(8, '0');
  return { name: `Dr Test ${tag} ${n.slice(-4)}`, email: `${tag}-${n}@example.test`, phone: `+2010${n}`, password: PASSWORD };
}

/** The text of every e-mail the local server "sent" (it prints them instead), newest last. */
export function mailLog(): { to: string; subject: string; body: string }[] {
  const text = readFileSync(logFile, 'utf8');
  return text
    .split('--- Email ---')
    .slice(1)
    .map((p) => {
      const body = p.split('-------------')[0]!;
      return { to: /^To: (.*)$/m.exec(body)?.[1]?.trim() ?? '', subject: /^Subject: (.*)$/m.exec(body)?.[1]?.trim() ?? '', body };
    });
}

export async function waitMail(to: string, match: RegExp, timeoutMs = 15_000): Promise<string> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const m = mailLog().filter((x) => x.to === to && match.test(x.subject + x.body)).pop();
    if (m) return m.body;
    if (Date.now() > end) throw new Error(`no e-mail to ${to} matching ${match}`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** The first web address (path + query) inside a mail body that starts with `path`. */
export function linkIn(body: string, path: string): string {
  const at = body.indexOf(path);
  if (at < 0) throw new Error(`no ${path} link in mail`);
  const start = body.lastIndexOf('http', at);
  const m = [body.slice(start).split(/[\s"<>]/)[0]!];
  const u = new URL(m[0]);
  return u.pathname + u.search;
}

/** Create + verify an account straight through the server (fast path for journeys that are not about signing up). */
export async function createAccount(request: APIRequestContext, user: TestUser = newUser()): Promise<TestUser> {
  const res = await request.post('/v1/auth/register', { data: { name: user.name, phone: user.phone, email: user.email, password: user.password } });
  expect(res.status(), await res.text()).toBeLessThan(300);
  const mail = await waitMail(user.email, /verify-email/);
  const token = new URL(linkIn(mail, '/verify-email'), 'http://x').searchParams.get('token')!;
  const v = await request.post('/v1/auth/verify-email', { data: { token } });
  expect(v.status(), await v.text()).toBeLessThan(300);
  return user;
}

export async function login(page: Page, who: { email: string; password: string }): Promise<void> {
  await page.goto('/login');
  await page.locator('input[name="username"]').fill(who.email);
  await page.locator('input[name="password"]').fill(who.password);
  await page.locator('form button[type="submit"]').click();
  await page.waitForFunction(() => !location.pathname.startsWith('/login'), undefined, { timeout: 30_000 });
}

/** A fresh browser context (its own storage = its own device). */
export async function newDevice(browser: Browser, opts: Parameters<Browser['newContext']>[0] = {}, ip = fakeIp()): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ serviceWorkers: 'block', extraHTTPHeaders: { 'x-forwarded-for': ip }, baseURL: process.env.BETA_BASE_URL ?? `http://127.0.0.1:${process.env.BETA_WEB_PORT ?? '5392'}`, ...opts });
  return { context, page: await context.newPage() };
}

/** Collects console errors and page errors of a page; `expectClean()` fails the test when there were any (known noise is filtered). */
export function watchErrors(page: Page, ignore: RegExp[] = []) {
  const errors: string[] = [];
  const baseSkip = [/due to access control checks/, /Blocked script execution in 'about:srcdoc'/, /Failed to read the 'serviceWorker'/, /WebSocket connection to .*me\/live/, /Viewport argument key/, /Failed to load resource.*(401|404|429|503)/, /favicon/, /service ?worker/i, ...ignore];
  const consoleSkip = [...baseSkip, /Created TensorFlow Lite XNNPACK delegate for CPU/];
  const pageSkip = baseSkip;
  page.on('console', (m) => {
    if (m.type() === 'error' && !consoleSkip.some((r) => r.test(m.text()))) errors.push(`console: ${m.text()}`);
  });
  page.on('pageerror', (e) => {
    if (!pageSkip.some((r) => r.test(e.message))) errors.push(`pageerror: ${e.message}`);
  });
  return { errors, expectClean: () => expect(errors, errors.join('\n')).toEqual([]) };
}

/** No sideways scroll: the page is not wider than the screen. */
export async function expectNoSidewaysScroll(page: Page, label = ''): Promise<void> {
  const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  expect(o.sw, `${label} sideways scroll (${o.sw} > ${o.cw})`).toBeLessThanOrEqual(o.cw + 1);
}


let ipCounter = 0;
/** A made-up address per test: the server limits sign-ups and logins per address, and every test here comes from the same machine. */
export function fakeIp(): string {
  ipCounter += 1;
  const n = (Date.now() % 60000) * 10 + ipCounter;
  return `10.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`;
}

type Fixtures = { ip: string };
export const test = base.extend<Fixtures>({
  // Playwright needs the destructuring pattern here, even an empty one
  // eslint-disable-next-line no-empty-pattern
  ip: async ({}, provide) => {
    await provide(fakeIp());
  },
  extraHTTPHeaders: async ({ ip }, provide) => {
    await provide({ 'x-forwarded-for': ip });
  },
});

export { expect };

/** The owner's console API, signed in with the throw-away owner account of the local stack (two-step login is switched off there). */
export async function ownerApi(request: APIRequestContext, ip = fakeIp()) {
  const headers = { 'x-forwarded-for': ip };
  const login = await request.post('/v1/auth/login', { data: { identifier: OWNER.email, password: OWNER.password }, headers });
  expect(login.status(), await login.text()).toBe(200);
  const { accessToken } = (await login.json()) as { accessToken: string };
  const auth = { ...headers, authorization: `Bearer ${accessToken}` };
  return {
    get: async (path: string) => {
      const r = await request.get(`/v1${path}`, { headers: auth });
      expect(r.status(), `${path}: ${await r.text()}`).toBeLessThan(300);
      return r.json();
    },
    put: async (path: string, data: unknown) => {
      const r = await request.put(`/v1${path}`, { headers: auth, data });
      expect(r.status(), `${path}: ${await r.text()}`).toBeLessThan(300);
      return r.json();
    },
    post: async (path: string, data: unknown = {}) => {
      const r = await request.post(`/v1${path}`, { headers: auth, data });
      expect(r.status(), `${path}: ${await r.text()}`).toBeLessThan(300);
      return r.json();
    },
  };
}

/** Switch a global feature on or off the way the owner does in Settings (the local stack starts with team cases off, as production did). */
export async function setFeature(request: APIRequestContext, key: string, value: boolean): Promise<void> {
  const owner = await ownerApi(request);
  const current = (await owner.get('/admin/settings')) as { features: Record<string, boolean> };
  await owner.put('/admin/settings/features', { ...current.features, [key]: value });
}
