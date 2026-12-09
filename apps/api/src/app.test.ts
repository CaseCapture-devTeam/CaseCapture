import { describe, expect, it } from 'vitest';
import { createTestContext } from './test/helpers.js';
import { makeUser } from './test/adminHelpers.js';

function captureLogs(): { lines: string[]; restore: () => void } {
  const lines: string[] = [];
  const orig = { log: console.log, error: console.error, warn: console.warn };
  console.log = (...a: unknown[]) => void lines.push(a.join(' '));
  console.error = (...a: unknown[]) => void lines.push(a.join(' '));
  console.warn = (...a: unknown[]) => void lines.push(a.join(' '));
  return {
    lines,
    restore: () => Object.assign(console, orig),
  };
}

function accessLogs(lines: string[]): Record<string, unknown>[] {
  return lines
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter((entry): entry is Record<string, unknown> => entry !== null && typeof entry === 'object' && 'message' in entry);
}

describe('structured access logs', () => {
  it('includes message, identity and trace fields for authenticated requests', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user');
    const { lines, restore } = captureLogs();
    try {
      const res = await ctx.app.request('/v1/me', {
        headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${dentist.token}`,
          'X-Session-Id': 'sess-1',
          'X-Client-Trace-Id': 'client-trace-1',
        },
      });
      expect(res.status).toBe(200);
    } finally {
      restore();
    }
    const logs = accessLogs(lines);
    const log = logs.find((l) => l.path === '/v1/me');
    expect(log).toBeDefined();
    expect(log?.message).toBe('GET /v1/me');
    expect(log?.method).toBe('GET');
    expect(log?.status).toBe(200);
    expect(typeof log?.ms).toBe('number');
    expect(typeof log?.traceId).toBe('string');
    expect(log?.sessionId).toBe('sess-1');
    expect(log?.clientTraceId).toBe('client-trace-1');
    expect(log?.userId).toBe(dentist.id);
    expect(log?.userName).toBeDefined();
  });

  it('omits identity fields for unauthenticated requests', async () => {
    const ctx = await createTestContext();
    const { lines, restore } = captureLogs();
    try {
      const res = await ctx.app.request('/v1/app-config');
      expect(res.status).toBe(200);
    } finally {
      restore();
    }
    const logs = accessLogs(lines);
    const log = logs.find((l) => l.path === '/v1/app-config');
    expect(log).toBeDefined();
    expect(log?.message).toBe('GET /v1/app-config');
    expect(log?.userId).toBeUndefined();
    expect(log?.userName).toBeUndefined();
  });

  it('adds safe error fields when a request fails', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user');
    const { lines, restore } = captureLogs();
    try {
      const res = await ctx.app.request('/v1/me/profile', {
        method: 'PATCH',
        headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${dentist.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: '' }),
      });
      expect(res.status).toBe(422);
    } finally {
      restore();
    }
    const logs = accessLogs(lines);
    const log = logs.find((l) => l.path === '/v1/me/profile');
    expect(log).toBeDefined();
    expect(log?.status).toBe(422);
    expect(typeof log?.errorCode).toBe('string');
    expect(typeof log?.errorName).toBe('string');
    expect(typeof log?.errorMessage).toBe('string');
  });

  it('tags critical operations by path prefix', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user');
    const { lines, restore } = captureLogs();
    try {
      const res = await ctx.app.request('/v1/sync', {
        method: 'POST',
        headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${dentist.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      expect([200, 400, 422]).toContain(res.status);
    } finally {
      restore();
    }
    const logs = accessLogs(lines);
    const log = logs.find((l) => l.path === '/v1/sync');
    expect(log?.operation).toBe('sync');
  });

  it('never writes raw request bodies to the access log', async () => {
    const ctx = await createTestContext();
    const dentist = await makeUser(ctx, 'user');
    const secretBody = 'super-secret-request-payload-123';
    const { lines, restore } = captureLogs();
    try {
      await ctx.app.request('/v1/me/profile', {
        method: 'PATCH',
        headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${dentist.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: secretBody }),
      });
    } finally {
      restore();
    }
    expect(lines.join('\n')).not.toContain(secretBody);
  });
});
