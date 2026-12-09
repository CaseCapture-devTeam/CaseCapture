import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { allowedDriveRedirects } from './routes/drive.js';
import { createTestContext } from './test/helpers.js';

/** ONE public address: casecapture.pro. The server names no test address anywhere (cross-origin allowance, Google Drive return address, links in e-mails and notifications). */
const MAIN = 'https://casecapture.pro';
const wrangler = readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../wrangler.jsonc'), 'utf8');
// The file is JSON with whole-line comments (its addresses contain "//", so only lines that START with a comment are dropped).
const config = JSON.parse(
  wrangler
    .split('\n')
    .filter((line) => !/^\s*\/\//.test(line))
    .join('\n'),
) as { vars: Record<string, string>; env: { preview: { vars: Record<string, string> } } };

describe('one address: the server config', () => {
  it('names casecapture.pro in production and the staging address in the preview copy', () => {
    expect(config.vars.WEB_ORIGIN).toBe(MAIN);
    expect(config.vars.APP_URL).toBe(MAIN);
    expect(config.env.preview.vars.WEB_ORIGIN).toBe('https://staging.casecapture.pages.dev');
    expect(config.env.preview.vars.APP_URL).toBe('https://staging.casecapture.pages.dev');
  });

  it('has no test address in production variables', () => {
    for (const value of Object.values(config.vars)) expect(String(value)).not.toMatch(/pages\.dev|workers\.dev/);
  });

  it('lets Google send the dentist back to the main address only', () => {
    expect(allowedDriveRedirects({ APP_URL: MAIN, WEB_ORIGIN: MAIN })).toEqual([`${MAIN}/oauth/drive`]);
  });

  it('answers a browser from the main address and from no test address', async () => {
    const ctx = await createTestContext({ config: { WEB_ORIGIN: MAIN, APP_URL: MAIN } });
    const ask = (origin: string) => ctx.app.request('/v1/auth/refresh', { method: 'OPTIONS', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'x-cc-auth' } });
    expect((await ask(MAIN)).headers.get('access-control-allow-origin')).toBe(MAIN);
    expect((await ask('https://casecapture.pages.dev')).headers.get('access-control-allow-origin')).not.toBe('https://casecapture.pages.dev');
  });
});
