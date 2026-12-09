import { describe, expect, it } from 'vitest';
import { createTestContext } from '../test/helpers.js';

const VALID_REGISTER = {
  name: 'Dr Mona Ali',
  phone: '01012345678',
  email: 'mona@example.com',
  password: 'goodpass1',
};

describe('GET /v1/me', () => {
  it('rejects requests with no bearer token', async () => {
    const ctx = await createTestContext();
    const res = await ctx.app.request('/v1/me');
    expect(res.status).toBe(401);
  });

  it('rejects an invalid bearer token', async () => {
    const ctx = await createTestContext();
    const res = await ctx.app.request('/v1/me', { headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: 'Bearer not-a-real-token' } });
    expect(res.status).toBe(401);
  });

  it('returns the user for a valid bearer token', async () => {
    const ctx = await createTestContext();
    const registerRes = await ctx.app.request('/v1/auth/register', {
      method: 'POST',
      headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'Content-Type': 'application/json', 'X-CC-Auth': '1' },
      body: JSON.stringify(VALID_REGISTER),
    });
    const { accessToken, user } = await (registerRes.json() as Promise<any>);

    const res = await ctx.app.request('/v1/me', { headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${accessToken}` } });
    expect(res.status).toBe(200);
    const body = await (res.json() as Promise<any>);
    expect(body.user.id).toBe(user.id);
  });
});

describe('GET /v1/licence', () => {
  it('requires auth and returns a freshly signed licence', async () => {
    const ctx = await createTestContext();
    const unauthenticated = await ctx.app.request('/v1/licence');
    expect(unauthenticated.status).toBe(401);

    const registerRes = await ctx.app.request('/v1/auth/register', {
      method: 'POST',
      headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'Content-Type': 'application/json', 'X-CC-Auth': '1' },
      body: JSON.stringify(VALID_REGISTER),
    });
    const { accessToken } = await (registerRes.json() as Promise<any>);

    const res = await ctx.app.request('/v1/licence', { headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${accessToken}` } });
    expect(res.status).toBe(200);
    const body = await (res.json() as Promise<any>);
    expect(typeof body.licence).toBe('string');
  });
});
