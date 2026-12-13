import type { BrowserContext, Route } from '@playwright/test';
import { appConfig, authPayload } from '../fixtures/api';

/**
 * The CaseCapture server, as far as a signed-in app needs it, answered inside the browser (nothing leaves the machine).
 * Every call the app makes under /v1 is recorded in `calls`, so a test can see what was asked.
 */
export interface ApiMock {
  /** "METHOD /path" of every call, in order. */
  calls: string[];
  /** Calls nobody here knows an answer for (they get a 404). Useful when the app starts needing a new endpoint. */
  unknown: string[];
}

const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

export async function mockApi(context: BrowserContext): Promise<ApiMock> {
  const mock: ApiMock = { calls: [], unknown: [] };
  await context.route('**/v1/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^\/v1/, '');
    const key = `${req.method()} ${path}`;
    mock.calls.push(key);
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204 });
    switch (true) {
      case path === '/auth/login' || path === '/auth/refresh' || path === '/auth/register':
        return json(route, await authPayload());
      case path === '/auth/logout':
        return route.fulfill({ status: 204 });
      case path === '/app-config':
        return json(route, appConfig());
      case path === '/content':
        return route.fulfill({ status: 204 });
      case path === '/notifications':
        return json(route, { notifications: [], unreadCount: 0 });
      case path === '/sync': {
        const { licence } = await authPayload();
        return json(route, { accepted: [], licence, notifications: [], announcements: [] });
      }
      case path === '/licence':
        return json(route, { licence: (await authPayload()).licence });
      case path === '/announcements' || path.startsWith('/announcements'):
        return json(route, { announcements: [] });
      default:
        mock.unknown.push(key);
        return json(route, { error: { code: 'not_found', message: 'Not found (e2e mock)' } }, 404);
    }
  });
  await context.route('**/health', (route) => json(route, { ok: true }));
  return mock;
}
