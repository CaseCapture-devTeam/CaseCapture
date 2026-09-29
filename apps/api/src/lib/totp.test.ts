import { describe, expect, it } from 'vitest';
import { base32Decode, base32Encode, hotp, generateTotpSecret, otpauthUrl, totp, verifyTotp } from './totp.js';

// RFC 4226 / RFC 6238 test secret: ASCII "12345678901234567890".
const RFC_SECRET = new TextEncoder().encode('12345678901234567890');
const RFC_SECRET_B32 = base32Encode(RFC_SECRET);

describe('base32', () => {
  it('encodes the RFC 4648 vectors', () => {
    const enc = (s: string) => base32Encode(new TextEncoder().encode(s));
    expect(enc('f')).toBe('MY');
    expect(enc('fo')).toBe('MZXQ');
    expect(enc('foo')).toBe('MZXW6');
    expect(enc('foobar')).toBe('MZXW6YTBOI');
  });

  it('round-trips and ignores case, spaces and padding', () => {
    expect(RFC_SECRET_B32).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect([...base32Decode('gezd gnbv gy3t qojq gezd gnbv gy3t qojq====')]).toEqual([...RFC_SECRET]);
  });

  it('rejects characters outside the alphabet', () => {
    expect(() => base32Decode('ABC1')).toThrow();
  });
});

describe('HOTP (RFC 4226 appendix D)', () => {
  const expected = ['755224', '287082', '359152', '969429', '338314', '254676', '287922', '162583', '399871', '520489'];
  it.each(expected.map((code, counter) => [counter, code] as const))('counter %i -> %s', (counter, code) => {
    expect(hotp(RFC_SECRET, counter)).toBe(code);
  });
});

describe('TOTP (RFC 6238 appendix B, SHA-1, last 6 digits)', () => {
  const vectors: [number, string][] = [
    [59, '287082'],
    [1111111109, '081804'],
    [1111111111, '050471'],
    [1234567890, '005924'],
    [2000000000, '279037'],
    [20000000000, '353130'],
  ];
  it.each(vectors)('t=%i -> %s', (seconds, code) => {
    expect(totp(RFC_SECRET_B32, seconds * 1000)).toBe(code);
  });
});

describe('verifyTotp', () => {
  const at = 1_700_000_000_000;

  it('accepts the current code and returns its step', () => {
    const code = totp(RFC_SECRET_B32, at);
    expect(verifyTotp(RFC_SECRET_B32, code, at)).toBe(Math.floor(at / 30000));
  });

  it('accepts one step either side (clock drift) but not two', () => {
    expect(verifyTotp(RFC_SECRET_B32, totp(RFC_SECRET_B32, at - 30_000), at)).not.toBeNull();
    expect(verifyTotp(RFC_SECRET_B32, totp(RFC_SECRET_B32, at + 30_000), at)).not.toBeNull();
    expect(verifyTotp(RFC_SECRET_B32, totp(RFC_SECRET_B32, at - 90_000), at)).toBeNull();
  });

  it('rejects wrong or malformed codes', () => {
    const good = totp(RFC_SECRET_B32, at);
    const wrong = good === '000000' ? '000001' : '000000';
    expect(verifyTotp(RFC_SECRET_B32, wrong, at)).toBeNull();
    expect(verifyTotp(RFC_SECRET_B32, '12345', at)).toBeNull();
    expect(verifyTotp(RFC_SECRET_B32, 'abcdef', at)).toBeNull();
  });
});

describe('helpers', () => {
  it('generates 32-character base32 secrets', () => {
    const s = generateTotpSecret();
    expect(s).toMatch(/^[A-Z2-7]{32}$/);
    expect(generateTotpSecret()).not.toBe(s);
  });

  it('builds an otpauth URL', () => {
    const url = otpauthUrl({ secret: 'ABC', account: 'a@b.co', issuer: 'CaseCapture' });
    expect(url).toBe('otpauth://totp/CaseCapture:a%40b.co?secret=ABC&issuer=CaseCapture&algorithm=SHA1&digits=6&period=30');
  });
});
