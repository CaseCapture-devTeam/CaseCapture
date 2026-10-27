import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { hasNativeEd25519, resetNativeEd25519Probe, verifyLicence } from './licence.js';
import { verifyJwtWithPureJs } from './licenceFallback.js';

// The pure-JavaScript verifier is wrapped so the tests can see whether it was used at all.
const fallbackCalls = vi.hoisted(() => ({ count: 0 }));
vi.mock('./licenceFallback.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('./licenceFallback.js')>();
  return {
    ...real,
    verifyJwtWithPureJs: (...args: Parameters<typeof real.verifyJwtWithPureJs>) => {
      fallbackCalls.count++;
      return real.verifyJwtWithPureJs(...args);
    },
  };
});

const b64u = (value: string | Uint8Array) => {
  const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value;
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromB64u = (value: string) => atob(value.replace(/-/g, '+').replace(/_/g, '/'));

async function makeKeys() {
  const { publicKey, privateKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true });
  return { publicJwk: await exportJWK(publicKey), privateKey };
}

type Tweaks = { iss?: string; aud?: string; exp?: number; nbf?: number };

async function sign(privateKey: CryptoKey, tweaks: Tweaks = {}) {
  const now = Math.floor(Date.now() / 1000);
  const jwt = new SignJWT({
    sub: 'user-1',
    name: 'Dr Mona',
    v: 2,
    plan: { id: 'trial', name: 'Free trial', billing: null },
    features: { formats: ['pptx', 'pdf', 'html'], watermark: false, branding: true, driveBackup: false, templates: true },
    quota: {
      monthlyLimit: null,
      usedThisPeriod: 0,
      periodStart: 0,
      periodEnd: 0,
      bonusRemaining: 0,
      trialLimit: 3,
      trialUsed: 0,
      isTrial: true,
    },
    subscriptionEnd: null,
    countRule: 'export',
    offlineUntil: (now + 14 * 24 * 60 * 60) * 1000,
    serverTime: now * 1000,
  })
    .setProtectedHeader({ alg: 'EdDSA' })
    .setIssuer(tweaks.iss ?? 'casecapture')
    .setAudience(tweaks.aud ?? 'casecapture-app')
    .setIssuedAt()
    .setExpirationTime(tweaks.exp ?? now + 3600);
  if (tweaks.nbf !== undefined) jwt.setNotBefore(tweaks.nbf);
  return jwt.sign(privateKey);
}

/** Make this runtime behave like Safari 16: WebCrypto refuses Ed25519 with NotSupportedError. */
function simulateOldBrowser(onlyFormat?: string) {
  const real = crypto.subtle.importKey.bind(crypto.subtle) as (...a: unknown[]) => Promise<CryptoKey>;
  vi.spyOn(crypto.subtle, 'importKey').mockImplementation(((format: string, data: unknown, algorithm: { name?: string } | string, ...rest: unknown[]) => {
    const name = typeof algorithm === 'string' ? algorithm : algorithm?.name;
    if (name === 'Ed25519' && (!onlyFormat || format === onlyFormat)) {
      return Promise.reject(new DOMException('Unrecognized name.', 'NotSupportedError'));
    }
    return real(format, data, algorithm, ...rest);
  }) as typeof crypto.subtle.importKey);
  resetNativeEd25519Probe();
}

beforeEach(() => {
  fallbackCalls.count = 0;
  resetNativeEd25519Probe();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  resetNativeEd25519Probe();
});

describe('verifyLicence on a device WITH native Ed25519 (Node, current browsers)', () => {
  it('detects native support and never loads the pure-JavaScript path', async () => {
    const { publicJwk, privateKey } = await makeKeys();
    expect(await hasNativeEd25519()).toBe(true);
    const verify = vi.spyOn(crypto.subtle, 'verify');
    const claims = await verifyLicence(await sign(privateKey), publicJwk);
    expect(claims.sub).toBe('user-1');
    expect(verify).toHaveBeenCalled();
    expect(fallbackCalls.count).toBe(0);
  });

  it('rejects a genuinely wrong signature and does NOT fall through to the fallback', async () => {
    const { publicJwk, privateKey } = await makeKeys();
    const [h, p, s] = (await sign(privateKey)).split('.');
    const flipped = s.slice(0, 10) + (s[10] === 'A' ? 'B' : 'A') + s.slice(11);
    await expect(verifyLicence([h, p, flipped].join('.'), publicJwk)).rejects.toMatchObject({ code: 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED' });
    expect(fallbackCalls.count).toBe(0);
  });

  it('reports an expired card with the code the app looks for', async () => {
    const { publicJwk, privateKey } = await makeKeys();
    const old = await sign(privateKey, { exp: Math.floor(Date.now() / 1000) - 10 });
    await expect(verifyLicence(old, publicJwk)).rejects.toMatchObject({ code: 'ERR_JWT_EXPIRED' });
    expect(fallbackCalls.count).toBe(0);
  });

  it('falls back only if the platform refuses this key (NotSupportedError), and still verifies fully', async () => {
    const { publicJwk, privateKey } = await makeKeys();
    const good = await sign(privateKey);
    simulateOldBrowser('jwk'); // raw import works (probe says yes) but the JWK import used by jose is refused
    expect(await hasNativeEd25519()).toBe(true);
    expect((await verifyLicence(good, publicJwk)).sub).toBe('user-1');
    expect(fallbackCalls.count).toBe(1);
    const [h, p] = good.split('.');
    await expect(verifyLicence(`${h}.${p}.${b64u(new Uint8Array(64))}`, publicJwk)).rejects.toMatchObject({ code: 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED' });
  });
});

describe('verifyLicence on a device WITHOUT Ed25519 (Safari before 17 and similar)', () => {
  beforeEach(() => simulateOldBrowser());

  it('detects that the device cannot do Ed25519', async () => {
    expect(await hasNativeEd25519()).toBe(false);
  });

  it('verifies a genuinely signed card in plain JavaScript and returns the same claims as the native path', async () => {
    const { publicJwk, privateKey } = await makeKeys();
    const token = await sign(privateKey);
    const viaFallback = await verifyLicence(token, publicJwk);
    expect(fallbackCalls.count).toBe(1);
    vi.restoreAllMocks();
    resetNativeEd25519Probe();
    const viaNative = await verifyLicence(token, publicJwk);
    expect(fallbackCalls.count).toBe(1);
    expect(viaFallback).toEqual(viaNative);
    expect(viaFallback).toMatchObject({ sub: 'user-1', name: 'Dr Mona', v: 2, iss: 'casecapture', aud: 'casecapture-app' });
  });

  it('rejects a tampered payload', async () => {
    const { publicJwk, privateKey } = await makeKeys();
    const [h, p, s] = (await sign(privateKey)).split('.');
    const evil = b64u(JSON.stringify({ ...JSON.parse(fromB64u(p)), sub: 'someone-else' }));
    await expect(verifyLicence([h, evil, s].join('.'), publicJwk)).rejects.toMatchObject({ code: 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED' });
  });

  it('rejects a tampered signature', async () => {
    const { publicJwk, privateKey } = await makeKeys();
    const [h, p, s] = (await sign(privateKey)).split('.');
    const flipped = s.slice(0, 5) + (s[5] === 'A' ? 'B' : 'A') + s.slice(6);
    await expect(verifyLicence([h, p, flipped].join('.'), publicJwk)).rejects.toMatchObject({ code: 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED' });
    await expect(verifyLicence([h, p, ''].join('.'), publicJwk)).rejects.toMatchObject({ code: 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED' });
    await expect(verifyLicence([h, p, s.slice(0, -4)].join('.'), publicJwk)).rejects.toMatchObject({ code: 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED' });
  });

  it('rejects a card signed by a different key', async () => {
    const { privateKey } = await makeKeys();
    const { publicJwk: other } = await makeKeys();
    await expect(verifyLicence(await sign(privateKey), other)).rejects.toMatchObject({ code: 'ERR_JWS_SIGNATURE_VERIFICATION_FAILED' });
  });

  it('rejects the wrong issuer and the wrong audience', async () => {
    const { publicJwk, privateKey } = await makeKeys();
    await expect(verifyLicence(await sign(privateKey, { iss: 'someone-else' }), publicJwk)).rejects.toMatchObject({ code: 'ERR_JWT_CLAIM_VALIDATION_FAILED', claim: 'iss' });
    await expect(verifyLicence(await sign(privateKey, { aud: 'another-app' }), publicJwk)).rejects.toMatchObject({ code: 'ERR_JWT_CLAIM_VALIDATION_FAILED', claim: 'aud' });
  });

  it('rejects an expired card with ERR_JWT_EXPIRED (what the app turns into "connect to continue")', async () => {
    const { publicJwk, privateKey } = await makeKeys();
    const old = await sign(privateKey, { exp: Math.floor(Date.now() / 1000) - 1 });
    await expect(verifyLicence(old, publicJwk)).rejects.toMatchObject({ code: 'ERR_JWT_EXPIRED' });
  });

  it('applies exp and nbf with no clock tolerance, like jose', async () => {
    const { publicJwk, privateKey } = await makeKeys();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-06-01T12:00:00Z'));
    const now = Math.floor(Date.now() / 1000);
    expect((await verifyLicence(await sign(privateKey, { exp: now + 1 }), publicJwk)).sub).toBe('user-1');
    await expect(verifyLicence(await sign(privateKey, { exp: now }), publicJwk)).rejects.toMatchObject({ code: 'ERR_JWT_EXPIRED' });
    expect((await verifyLicence(await sign(privateKey, { nbf: now }), publicJwk)).sub).toBe('user-1');
    await expect(verifyLicence(await sign(privateKey, { nbf: now + 1 }), publicJwk)).rejects.toMatchObject({ code: 'ERR_JWT_CLAIM_VALIDATION_FAILED', claim: 'nbf' });
  });

  it('rejects any alg other than EdDSA: none, HS256, ES256', async () => {
    const { publicJwk } = await makeKeys();
    const claims = { iss: 'casecapture', aud: 'casecapture-app', sub: 'user-1', exp: Math.floor(Date.now() / 1000) + 3600 };
    const none = `${b64u(JSON.stringify({ alg: 'none' }))}.${b64u(JSON.stringify(claims))}.`;
    const hs = await new SignJWT(claims).setProtectedHeader({ alg: 'HS256' }).sign(new TextEncoder().encode('0123456789abcdef0123456789abcdef'));
    const es = await new SignJWT(claims).setProtectedHeader({ alg: 'ES256' }).sign((await generateKeyPair('ES256')).privateKey);
    // The same bytes with the header swapped for "EdDSA" would not match the signature, so also try a header-only attack:
    const [, p, s] = hs.split('.');
    const swapped = `${b64u(JSON.stringify({ alg: 'HS256' }))}.${p}.${s}`;
    for (const token of [none, hs, es, swapped]) {
      await expect(verifyLicence(token, publicJwk)).rejects.toMatchObject({ code: 'ERR_JWS_INVALID' });
    }
    // A header that says EdDSA but carries an extension we do not understand is refused too.
    const signer = await makeKeys();
    const privateKey = signer.privateKey;
    const head = `${b64u(JSON.stringify({ alg: 'EdDSA', crit: ['exp'] }))}.${b64u(JSON.stringify(claims))}`;
    const sig = new Uint8Array(await crypto.subtle.sign('Ed25519', privateKey, new TextEncoder().encode(head)));
    await expect(verifyLicence(`${head}.${b64u(sig)}`, signer.publicJwk)).rejects.toMatchObject({ code: 'ERR_JWS_INVALID' });
  });

  it('rejects malformed tokens', async () => {
    const { publicJwk, privateKey } = await makeKeys();
    const [h, p, s] = (await sign(privateKey)).split('.');
    const bad = [
      '',
      'abc',
      `${h}.${p}`, // 2 parts
      `${h}.${p}.${s}.extra`, // 4 parts
      `${h}.${p}.${s}=`, // padding is not base64url
      `${h}.${p}.${s}+/`, // standard base64 characters
      `!!!.${p}.${s}`,
      `${h}.${p}.!!!`,
      `${h}.a.${s}`, // length 4n+1
      `${b64u('not json')}.${p}.${s}`,
      `${b64u('[]')}.${p}.${s}`,
      `${b64u('null')}.${p}.${s}`,
    ];
    for (const token of bad) {
      await expect(verifyLicence(token, publicJwk), token).rejects.toThrow();
    }
  });

  it('rejects a good signature over a payload that is not a JSON object', async () => {
    const { publicJwk, privateKey } = await makeKeys();
    const { FlattenedSign } = await import('jose');
    const jws = await new FlattenedSign(new TextEncoder().encode('"just a string"')).setProtectedHeader({ alg: 'EdDSA' }).sign(privateKey);
    const token = `${jws.protected}.${jws.payload}.${jws.signature}`;
    await expect(verifyLicence(token, publicJwk)).rejects.toMatchObject({ code: 'ERR_JWT_INVALID' });
  });

  it('refuses a public key that is not an Ed25519 JWK', async () => {
    const { publicJwk, privateKey } = await makeKeys();
    const token = await sign(privateKey);
    await expect(verifyJwtWithPureJs(token, { ...publicJwk, crv: 'Ed448' }, { issuer: 'casecapture', audience: 'casecapture-app' })).rejects.toThrow();
    await expect(verifyJwtWithPureJs(token, { kty: 'RSA' }, { issuer: 'casecapture', audience: 'casecapture-app' })).rejects.toThrow();
    await expect(verifyJwtWithPureJs(token, { ...publicJwk, x: b64u(new Uint8Array(31)) }, { issuer: 'casecapture', audience: 'casecapture-app' })).rejects.toThrow();
  });
});
