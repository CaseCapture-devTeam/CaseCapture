// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '@/features/auth/api';
import { searchDentists, sendStageNotice } from './api';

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

describe('sendStageNotice', () => {
  const bodies: unknown[] = [];
  const stubPost = (answer: () => Response | Promise<Response>) =>
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        urls.push(`${init?.method} ${url}`);
        bodies.push(JSON.parse(String(init?.body ?? 'null')));
        return answer();
      }),
    );
  beforeEach(() => void (bodies.length = 0));

  it('POSTs the colleague id and ONLY the trimmed stage title, and answers whether a new notice was sent', async () => {
    stubPost(() => json(200, { sent: true }));
    expect(await sendStageNotice('0b8f3c1e-7a45-4d2b-9c1e-5f0a7d3b2c11', '  Orthodontics ')).toBe(true);
    expect(urls).toEqual(['POST /v1/dentists/0b8f3c1e-7a45-4d2b-9c1e-5f0a7d3b2c11/stage-notice']);
    expect(bodies).toEqual([{ stageTitle: 'Orthodontics' }]);
  });

  it('{ sent: false } (already told today) answers false; the title is cut to 80 characters and the id is escaped', async () => {
    stubPost(() => json(200, { sent: false }));
    expect(await sendStageNotice('a/b', 'x'.repeat(120))).toBe(false);
    expect(urls).toEqual(['POST /v1/dentists/a%2Fb/stage-notice']);
    expect(bodies).toEqual([{ stageTitle: 'x'.repeat(80) }]);
  });

  it('throws the API error (404 dentist_not_found, 429 stage_notice_limit) so the field can say it plainly', async () => {
    stubPost(() => json(404, { error: { code: 'dentist_not_found', message: 'x' } }));
    await expect(sendStageNotice('u1', 'Endo')).rejects.toMatchObject({ status: 404, code: 'dentist_not_found' });
    stubPost(() => json(429, { error: { code: 'stage_notice_limit', message: 'x' } }));
    await expect(sendStageNotice('u1', 'Endo')).rejects.toMatchObject({ status: 429, code: 'stage_notice_limit' });
  });

  it('network trouble throws too (the notice is not recorded as sent)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
    await expect(sendStageNotice('u1', 'Endo')).rejects.toMatchObject({ code: 'offline' });
  });
});
