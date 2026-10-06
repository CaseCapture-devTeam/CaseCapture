// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '@/features/auth/api';
import { searchDentists } from './api';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const SARA = { id: 'u-sara', name: 'Dr Sara Hassan', specialty: 'endo', governorate: 'cairo' };

let urls: string[];
const stub = (answer: () => Response | Promise<Response>) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      urls.push(url);
      return answer();
    }),
  );

beforeEach(() => {
  urls = [];
  setAccessToken('pass');
});
afterEach(() => {
  vi.unstubAllGlobals();
  setAccessToken(null);
});

describe('searchDentists', () => {
  it('asks GET /v1/dentists/search with the text (trimmed and escaped) and returns the colleagues', async () => {
    stub(() => json(200, { dentists: [SARA] }));
    expect(await searchDentists('  Sara & co ')).toEqual([SARA]);
    expect(urls).toEqual(['/v1/dentists/search?q=Sara%20%26%20co']);
  });

  it('asks nothing for fewer than 2 characters', async () => {
    stub(() => json(200, { dentists: [SARA] }));
    expect(await searchDentists('S')).toEqual([]);
    expect(await searchDentists('   ')).toEqual([]);
    expect(urls).toEqual([]);
  });

  it('keeps only well-formed colleagues with exactly the four fields: anything else in the answer is dropped, never shown', async () => {
    stub(() => json(200, { dentists: [SARA, { ...SARA, id: 'u2', phone: '+2010' }, { id: 'u3' }, 'x', null, { ...SARA, id: 'u4', specialty: null, governorate: null }] }));
    expect((await searchDentists('Sara')).map((d) => d.id)).toEqual(['u-sara', 'u4']);
  });

  it('shows at most 8 even if a server sent more', async () => {
    stub(() => json(200, { dentists: Array.from({ length: 12 }, (_, i) => ({ ...SARA, id: `u${i}` })) }));
    expect(await searchDentists('Sara')).toHaveLength(8);
  });

  it('an answer that is not the expected shape is nobody', async () => {
    stub(() => json(200, { nope: true }));
    expect(await searchDentists('Sara')).toEqual([]);
  });

  it('a failure (rate limit, server error, no network) throws, so the field stays plain text', async () => {
    stub(() => json(429, { error: { code: 'rate_limited', message: 'x' } }));
    await expect(searchDentists('Sara')).rejects.toMatchObject({ status: 429 });
    stub(() => {
      throw new TypeError('network');
    });
    await expect(searchDentists('Sara')).rejects.toBeTruthy();
  });
});
