import { webcrypto } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { PUSH_TTL_SECONDS } from '@casecapture/shared';
import { createDb } from '../db/node.js';
import { runMigrations } from '../db/migrate.js';
import { appSettings } from '../db/schema.js';
import { fakePushService, makePhone } from '../test/pushHelpers.js';
import {
  PUSH_VAPID_KEY,
  b64urlDecode,
  b64urlEncode,
  encryptPayload,
  ensureVapid,
  isPushEndpointAllowed,
  pushTopic,
  sendPush,
  vapidHeader,
  vapidSubject,
} from './webPush.js';
import { getSetting } from './settings.js';

const subtle = webcrypto.subtle;

async function freshDb() {
  const handle = await createDb(':memory:');
  await runMigrations(handle);
  return handle;
}

describe('RFC 8291 aes128gcm', () => {
  // Section 5 / Appendix A of RFC 8291: every value below is copied from the RFC.
  const AUTH = 'BTBZMqHH6r4Tts7J_aSIgg';
  const UA_PUBLIC = 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';
  const AS_PRIVATE = 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw';
  const AS_PUBLIC = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8';
  const SALT = 'DGv6ra1nlYgDCS1FRnbzlw';
  const EXPECTED =
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN';

  async function rfcEphemeral(): Promise<webcrypto.CryptoKeyPair> {
    const pub = b64urlDecode(AS_PUBLIC);
    const privateKey = await subtle.importKey(
      'jwk',
      { kty: 'EC', crv: 'P-256', d: AS_PRIVATE, x: b64urlEncode(pub.slice(1, 33)), y: b64urlEncode(pub.slice(33, 65)) },
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      ['deriveBits'],
    );
    const publicKey = await subtle.importKey('raw', pub as Uint8Array<ArrayBuffer>, { name: 'ECDH', namedCurve: 'P-256' }, true, []);
    return { privateKey, publicKey };
  }

  it('reproduces the example of the RFC exactly (the body it prints, byte for byte)', async () => {
    const body = await encryptPayload({ p256dh: UA_PUBLIC, auth: AUTH }, new TextEncoder().encode('When I grow up, I want to be a watermelon'), {
      ephemeral: await rfcEphemeral(),
      salt: b64urlDecode(SALT),
    });
    // (the RFC's example request says Content-Length: 145, but the body it prints is 86 header + 41 + 1 + 16 = 144 bytes, as here)
    expect(body.length).toBe(144);
    expect(b64urlEncode(body)).toBe(EXPECTED);
  });

  it('the phone side opens what the server made (random key and salt each time), and two pushes never share salt or key', async () => {
    const phone = await makePhone();
    const message = { type: 'shared_turn', teamCaseId: 'abc', fromName: 'Dr Sara', lang: 'ar' };
    const a = await encryptPayload(phone.keys, new TextEncoder().encode(JSON.stringify(message)));
    const b = await encryptPayload(phone.keys, new TextEncoder().encode(JSON.stringify(message)));
    expect(await phone.decrypt(a)).toEqual(message);
    expect(await phone.decrypt(b)).toEqual(message);
    expect(b64urlEncode(a.slice(0, 16))).not.toBe(b64urlEncode(b.slice(0, 16)));
    expect(b64urlEncode(a.slice(21, 86))).not.toBe(b64urlEncode(b.slice(21, 86)));
  });

  it('refuses a bad subscription key and a too large message', async () => {
    const phone = await makePhone();
    await expect(encryptPayload({ p256dh: b64urlEncode(new Uint8Array(65)), auth: phone.keys.auth }, new Uint8Array(5))).rejects.toThrow();
    await expect(encryptPayload({ p256dh: 'AAAA', auth: phone.keys.auth }, new Uint8Array(5))).rejects.toThrow();
    await expect(encryptPayload(phone.keys, new Uint8Array(4100))).rejects.toThrow();
  });
});

describe('VAPID (RFC 8292)', () => {
  it('signs an ES256 JWT for the origin of the endpoint that verifies with the public key, valid for 12 hours', async () => {
    const handle = await freshDb();
    const vapid = await ensureVapid(handle.db, 1_000);
    const now = 1_800_000_000_000;
    const header = await vapidHeader('https://fcm.googleapis.com/fcm/send/abc123?x=1', vapid, 'mailto:owner@casecapture.test', now);
    const match = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(header);
    expect(match).not.toBeNull();
    const [, h, c, s, k] = match!;
    expect(k).toBe(vapid.publicKey);
    expect(b64urlDecode(vapid.publicKey)).toHaveLength(65);
    expect(JSON.parse(Buffer.from(h!, 'base64url').toString())).toEqual({ typ: 'JWT', alg: 'ES256' });
    expect(JSON.parse(Buffer.from(c!, 'base64url').toString())).toEqual({ aud: 'https://fcm.googleapis.com', exp: now / 1000 + 12 * 3600, sub: 'mailto:owner@casecapture.test' });
    const publicKey = await subtle.importKey('raw', b64urlDecode(vapid.publicKey) as Uint8Array<ArrayBuffer>, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    const signature = b64urlDecode(s!);
    expect(signature).toHaveLength(64);
    const signed = new TextEncoder().encode(`${h}.${c}`);
    expect(await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, publicKey, signature as Uint8Array<ArrayBuffer>, signed)).toBe(true);
    signed[0] = signed[0]! ^ 1;
    expect(await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, publicKey, signature as Uint8Array<ArrayBuffer>, signed)).toBe(false);
    await handle.close();
  });

  it('the subject is the owner address, else the address inside MAIL_FROM', () => {
    expect(vapidSubject({ ADMIN_EMAIL: 'owner@casecapture.app', MAIL_FROM: 'CaseCapture <no-reply@casecapture.app>' })).toBe('mailto:owner@casecapture.app');
    expect(vapidSubject({ ADMIN_EMAIL: undefined, MAIL_FROM: 'CaseCapture <no-reply@casecapture.app>' })).toBe('mailto:no-reply@casecapture.app');
    expect(vapidSubject({ ADMIN_EMAIL: 'not an address', MAIL_FROM: 'no-reply@casecapture.app' })).toBe('mailto:no-reply@casecapture.app');
  });
});

describe('ensureVapid', () => {
  it('makes the key pair once, keeps it in app_settings and returns the same one afterwards (and after the memory is gone)', async () => {
    const handle = await freshDb();
    const first = await ensureVapid(handle.db, 5);
    expect(await ensureVapid(handle.db, 6)).toBe(first);
    const stored = (await getSetting(handle.db, PUSH_VAPID_KEY)) as { publicKey: string; privateJwk: { d?: string; kty?: string } };
    expect(stored.publicKey).toBe(first.publicKey);
    expect(stored.privateJwk.kty).toBe('EC');
    expect(stored.privateJwk.d).toBeTruthy();
    await handle.close();
  });

  it('two requests at once end with ONE key pair', async () => {
    const handle = await freshDb();
    const [a, b, c] = await Promise.all([ensureVapid(handle.db, 1), ensureVapid(handle.db, 1), ensureVapid(handle.db, 1)]);
    expect(b.publicKey).toBe(a.publicKey);
    expect(c.publicKey).toBe(a.publicKey);
    expect((await handle.db.select().from(appSettings)).filter((r) => r.key === PUSH_VAPID_KEY)).toHaveLength(1);
    await handle.close();
  });

  it('two isolates (separate memory) racing on an empty database both end with the row that won', async () => {
    const handle = await freshDb();
    const isolateA = handle.db;
    const isolateB = Object.create(handle.db) as typeof handle.db; // another object over the same database = another isolate's memory
    const [a, b] = await Promise.all([ensureVapid(isolateA, 1), ensureVapid(isolateB, 1)]);
    expect(b.publicKey).toBe(a.publicKey);
    expect(b.privateJwk.d).toBe(a.privateJwk.d);
    expect((await handle.db.select().from(appSettings)).filter((r) => r.key === PUSH_VAPID_KEY)).toHaveLength(1);
    // a later isolate reads it
    expect((await ensureVapid(Object.create(handle.db) as typeof handle.db, 9)).publicKey).toBe(a.publicKey);
    await handle.close();
  });
});

describe('the endpoint guard', () => {
  it('accepts real push services', () => {
    for (const url of [
      'https://fcm.googleapis.com/fcm/send/abc',
      'https://updates.push.services.mozilla.com/wpush/v2/gAAAA',
      'https://web.push.apple.com/QGxx',
      'https://wns2-par02p.notify.windows.com/w/?token=abc',
      'https://push.example.net:443/x',
    ]) {
      expect(isPushEndpointAllowed(url), url).toBe(true);
    }
  });

  it('refuses everything that is not a public https address', () => {
    for (const url of [
      'http://fcm.googleapis.com/fcm/send/abc',
      'ftp://fcm.googleapis.com/x',
      'https://localhost/x',
      'https://localhost:8443/x',
      'https://api.localhost/x',
      'https://127.0.0.1/x',
      'https://127.1/x',
      'https://2130706433/x',
      'https://0x7f.0.0.1/x',
      'https://10.0.0.5/x',
      'https://172.16.4.4/x',
      'https://172.31.255.1/x',
      'https://192.168.1.1/x',
      'https://169.254.169.254/latest/meta-data',
      'https://100.64.0.1/x',
      'https://0.0.0.0/x',
      'https://[::1]/x',
      'https://[fd00::1]/x',
      'https://[::ffff:127.0.0.1]/x',
      'https://printer/x',
      'https://nas.local/x',
      'https://db.internal/x',
      'https://user:pass@fcm.googleapis.com/x',
      'https://fcm.googleapis.com:8443/x',
      'not a url',
      '',
    ]) {
      expect(isPushEndpointAllowed(url), url).toBe(false);
    }
  });

  it('a test flag lets a fake service on a private name through (https still required)', () => {
    expect(isPushEndpointAllowed('https://localhost:9/x', true)).toBe(true);
    expect(isPushEndpointAllowed('http://localhost/x', true)).toBe(false);
  });
});

describe('sendPush', () => {
  async function setup() {
    const handle = await freshDb();
    const vapid = await ensureVapid(handle.db, 1);
    return { handle, vapid };
  }

  it('POSTs the encrypted body with the standard headers and answers sent / gone / failed', async () => {
    const { handle, vapid } = await setup();
    const phone = await makePhone();
    const status = new Map<string, number>();
    const service = fakePushService((url) => status.get(url) ?? 201);
    const deps = { fetch: service.fetch, vapid, subject: 'mailto:o@casecapture.test', now: () => 1_800_000_000_000 };
    const payload = { type: 'shared_activity', teamCaseId: 'CaseId_1234567890', fromName: 'Dr Sara', kind: 'comment', lang: 'en' };

    expect(await sendPush({ endpoint: phone.endpoint, ...phone.keys }, payload, deps)).toBe('sent');
    const req = service.sent[0]!;
    expect(req.url).toBe(phone.endpoint);
    expect(req.headers['content-encoding']).toBe('aes128gcm');
    expect(req.headers['content-type']).toBe('application/octet-stream');
    expect(req.headers.ttl).toBe(String(PUSH_TTL_SECONDS));
    expect(req.headers.urgency).toBe('high');
    expect(req.headers.topic).toMatch(/^[A-Za-z0-9_-]{1,32}$/);
    expect(req.headers.topic).toBe(await pushTopic('CaseId_1234567890'));
    expect(req.headers.topic).not.toBe(await pushTopic('Other_1234567890ab'));
    expect(req.headers.authorization).toMatch(/^vapid t=.+, k=.+$/);
    expect(await phone.decrypt(req.body)).toEqual(payload);

    for (const [code, want] of [[404, 'gone'], [410, 'gone'], [400, 'failed'], [403, 'failed'], [413, 'failed'], [429, 'failed'], [500, 'failed'], [503, 'failed'], [302, 'failed']] as const) {
      status.set(phone.endpoint, code);
      expect(await sendPush({ endpoint: phone.endpoint, ...phone.keys }, payload, deps), String(code)).toBe(want);
    }
    await handle.close();
  });

  it('a network error, a timeout, a broken key and a refused address are all just "failed", and nothing is sent to a refused address', async () => {
    const { handle, vapid } = await setup();
    const phone = await makePhone();
    const down = fakePushService(() => new Error('connection reset'));
    const base = { vapid, subject: 'mailto:o@casecapture.test', now: () => 1_800_000_000_000 };
    const payload = { type: 'shared_turn', teamCaseId: 'CaseId_1234567890' };
    expect(await sendPush({ endpoint: phone.endpoint, ...phone.keys }, payload, { ...base, fetch: down.fetch })).toBe('failed');

    const hangs = (async (_url: unknown, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        // on a busy machine the 20 ms may be over before this is called: the signal is then already aborted and 'abort' never fires again
        if (init?.signal?.aborted) reject(new Error('aborted'));
        else init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      })) as unknown as typeof fetch;
    expect(await sendPush({ endpoint: phone.endpoint, ...phone.keys }, payload, { ...base, fetch: hangs, timeoutMs: 20 })).toBe('failed');

    const ok = fakePushService();
    expect(await sendPush({ endpoint: phone.endpoint, p256dh: 'AAAA', auth: phone.keys.auth }, payload, { ...base, fetch: ok.fetch })).toBe('failed');
    for (const endpoint of ['https://127.0.0.1/x', 'https://169.254.169.254/latest', 'http://fcm.googleapis.com/x', 'https://intranet/x']) {
      expect(await sendPush({ endpoint, ...phone.keys }, payload, { ...base, fetch: ok.fetch }), endpoint).toBe('failed');
    }
    expect(ok.sent).toHaveLength(0);
    // a redirect is never followed
    const redirect = fakePushService(() => 301);
    expect(await sendPush({ endpoint: phone.endpoint, ...phone.keys }, payload, { ...base, fetch: redirect.fetch })).toBe('failed');
    await handle.close();
  });
});
