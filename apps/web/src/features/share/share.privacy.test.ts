import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { setAccessToken } from '@/features/auth/api';
import { fixtureCase } from '@/features/export/preview/fixtures';
import { buildShareHtml } from './build';
import { decryptHtml, encryptHtml, generateKey, type ShareCrypto } from './crypto';
import { createShare } from './api';
import { shareUrl } from './store';

vi.setConfig({ testTimeout: 60000 });

/**
 * The promise to the dentist: the server never learns the case. The whole path a link takes on the device (build the page, encrypt it, upload it) runs here
 * with a stand-in for the network, and everything that would leave the device is searched for the patient's name, the page's HTML, pictures and the case id.
 */

const c = webcrypto as unknown as ShareCrypto;
const NAME = 'Mona Hassan Ali';
const ORIGIN = 'https://casecapture.test';

interface Sent {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: Uint8Array | null;
}
let sent: Sent[];

const readBytes = (b: Blob) =>
  new Promise<Uint8Array>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(new Uint8Array(r.result as ArrayBuffer));
    r.onerror = () => rej(r.error);
    r.readAsArrayBuffer(b);
  });

beforeEach(() => {
  sent = [];
  setAccessToken('pass');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const body = init.body instanceof Blob ? await readBytes(init.body) : null;
      sent.push({ method: init.method ?? 'GET', url: String(url), headers: { ...(init.headers as Record<string, string>) }, body });
      if (init.method === 'POST') {
        const share = { id: 'AAAAAAAAAAAAAAAA', createdAt: 1, firstOpenedAt: null, diesAt: 2, size: body?.length ?? 0, openCount: 0, lastOpenedAt: null };
        return new Response(JSON.stringify({ share }), { status: 201, headers: { 'Content-Type': 'application/json' } });
      }
      // the app's own wordmark and font files, read while the page is built
      return { blob: async () => new Blob(['asset']) } as unknown as Response;
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  setAccessToken(null);
});

const has = (haystack: Uint8Array, needle: string) => Buffer.from(haystack).includes(Buffer.from(needle, 'utf8'));

describe('what leaves the device when a link is made', () => {
  for (const hidePatient of [false, true]) {
    for (const scope of ['full', 'highlights'] as const) {
      it(`only unreadable bytes go to the server (hidePatient ${hidePatient}, ${scope})`, async () => {
        const f = fixtureCase('ortho', { photoCount: 4 });
        f.c.patient.name = NAME;
        f.c.patient.cc = 'Wants a straighter smile';
        f.c.doctor = 'Sara Nabil';
        f.photos.forEach((p) => (p.blob = new Blob(['not-a-real-jpeg'], { type: 'image/jpeg' })));

        const built = await buildShareHtml(f.c, f.sp, f.photos, { hidePatient, scope, origin: ORIGIN });
        // the control: the page itself IS readable, and with the name when the dentist did not hide it
        expect(built.html).toContain('<html');
        expect(built.html).toContain('data:image');
        expect(built.html.includes(NAME)).toBe(!hidePatient);
        expect(built.html).toContain('content="Dr. Sara Nabil"'); // the doctor's tag is on the readable page only

        const { key, keyB64 } = await generateKey(c);
        const bytes = await encryptHtml(built.html, key, c);
        const share = await createShare(bytes);

        const posts = sent.filter((s) => s.method === 'POST');
        expect(posts).toHaveLength(1);
        const post = posts[0]!;
        expect(post.url).toBe('/v1/share');
        const body = post.body!;
        expect(body.length).toBe(bytes.length);
        expect(has(body, NAME)).toBe(false);
        expect(has(body, 'Mona')).toBe(false);
        expect(has(body, 'Sara Nabil')).toBe(false);
        expect(has(body, 'cc-doctor')).toBe(false);
        expect(has(body, '<html')).toBe(false);
        expect(has(body, 'data:image')).toBe(false);
        expect(has(body, f.c.patient.cc)).toBe(false);
        expect(has(body, f.c.id)).toBe(false);
        expect(new TextDecoder().decode(body.subarray(0, 4))).toBe('CCS1');

        // nothing that names the case or the key travels in the address or the headers of ANY request
        const url = shareUrl(ORIGIN, share.id, keyB64);
        for (const s of sent) {
          const where = `${s.url} ${JSON.stringify(s.headers)}`;
          expect(where, s.url).not.toContain(f.c.id);
          expect(where, s.url).not.toContain(keyB64);
          expect(where, s.url).not.toContain('Mona');
          expect(where, s.url).not.toContain('Sara');
          expect(where, s.url).not.toContain(f.sp.name);
          expect(where, s.url).not.toContain(f.c.specialty);
        }
        // the key stays in the link's fragment, which a browser never sends
        expect(url).toBe(`${ORIGIN}/s/AAAAAAAAAAAAAAAA#${keyB64}`);
        expect(new URL(url).search).toBe('');
        expect(new URL(url).hash).toBe(`#${keyB64}`);

        // and the dentist's own link still opens it
        expect(await decryptHtml(body, key, c)).toBe(built.html);
      });
    }
  }

  it('hides the typed chief complaint from Highlights unless the dentist chooses to include it', async () => {
    const f = fixtureCase('ortho', { photoCount: 1 });
    f.c.patient.cc = 'Wants a straighter smile';
    f.photos.forEach((p) => (p.blob = new Blob(['not-a-real-jpeg'], { type: 'image/jpeg' })));
    const hidden = await buildShareHtml(f.c, f.sp, f.photos, { hidePatient: true, scope: 'highlights', origin: ORIGIN });
    expect(hidden.html).not.toContain(f.c.patient.cc);
    const shown = await buildShareHtml(f.c, f.sp, f.photos, { hidePatient: true, scope: 'highlights', includeFreeText: true, origin: ORIGIN });
    expect(shown.html).toContain(f.c.patient.cc);
    const full = await buildShareHtml(f.c, f.sp, f.photos, { hidePatient: true, scope: 'full', origin: ORIGIN });
    expect(full.html).toContain(f.c.patient.cc);
  });
});
