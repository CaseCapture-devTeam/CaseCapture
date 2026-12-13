/**
 * Pure-JavaScript Ed25519 check of a signed JWT, for devices whose browser cannot do Ed25519 itself
 * (Safari / iOS before 17, Firefox before 129, older Chrome and Android WebViews).
 *
 * This file is only ever loaded through a dynamic import from `licence.ts`, and only when the device has no
 * native Ed25519 — so devices that can do it natively never download it (nor the library inside it).
 *
 * It is a complete, independent verifier: it repeats the checks `jose`'s `jwtVerify` does for the options the app
 * uses (compact form, `alg` must be EdDSA, signature, issuer, audience, `nbf`/`exp` with no clock tolerance) and
 * throws the same error classes, so callers cannot tell the two paths apart (e.g. `ERR_JWT_EXPIRED`).
 */
import { verifyAsync } from '@noble/ed25519';
import { errors, type JWK, type JWTPayload } from 'jose';

const { JWSInvalid, JWSSignatureVerificationFailed, JWTClaimValidationFailed, JWTExpired, JWTInvalid } = errors;

export interface FallbackVerifyOptions {
  issuer: string;
  audience: string;
}

const BASE64URL = /^[A-Za-z0-9_-]*$/;
const textEncoder = new TextEncoder();
const strictDecoder = new TextDecoder('utf-8', { fatal: true });

function fromBase64Url(value: string): Uint8Array {
  // Canonical unpadded base64url only (like jose): no "+", "/", "=", whitespace; a length of 4n+1 is never valid.
  if (!BASE64URL.test(value) || value.length % 4 === 1) throw new TypeError('Invalid base64url');
  const bin = atob(value.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function parseJsonObject(bytes: Uint8Array): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(strictDecoder.decode(bytes));
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

function publicKeyBytes(jwk: JWK): Uint8Array {
  if (jwk.kty !== 'OKP' || jwk.crv !== 'Ed25519' || typeof jwk.x !== 'string') {
    throw new TypeError('The licence public key must be an Ed25519 key');
  }
  const bytes = fromBase64Url(jwk.x);
  if (bytes.length !== 32) throw new TypeError('The licence public key has the wrong length');
  return bytes;
}

/** Verify `token` (compact JWS signed with EdDSA/Ed25519) against `publicJwk` and return its claims, or throw like `jose` does. */
export async function verifyJwtWithPureJs(token: string, publicJwk: JWK, options: FallbackVerifyOptions): Promise<JWTPayload> {
  if (typeof token !== 'string') throw new JWSInvalid('Compact JWS must be a string');
  const parts = token.split('.');
  if (parts.length !== 3) throw new JWSInvalid('Invalid Compact JWS');
  const [encodedHeader, encodedPayload, encodedSignature] = parts;

  let header: Record<string, unknown> | undefined;
  try {
    header = parseJsonObject(fromBase64Url(encodedHeader));
  } catch {
    throw new JWSInvalid('JWS Protected Header is invalid');
  }
  if (!header) throw new JWSInvalid('JWS Protected Header is invalid');
  // Only EdDSA. Never "none", never a different family (HS256 / ES256 ...). Extensions we do not understand are refused.
  if (header.alg !== 'EdDSA') throw new JWSInvalid('Unexpected "alg" header parameter value');
  if (header.crit !== undefined || header.b64 === false) throw new JWSInvalid('Unsupported JWS header extension');

  let signature: Uint8Array;
  try {
    signature = fromBase64Url(encodedSignature);
  } catch {
    throw new JWSInvalid('Failed to base64url decode the signature');
  }
  let payloadBytes: Uint8Array;
  try {
    payloadBytes = fromBase64Url(encodedPayload);
  } catch {
    throw new JWSInvalid('Failed to base64url decode the payload');
  }

  const key = publicKeyBytes(publicJwk);
  const signedData = textEncoder.encode(`${encodedHeader}.${encodedPayload}`);
  // zip215: false = the strict RFC 8032 rules (what native WebCrypto applies), not the more permissive consensus rules.
  let valid = false;
  if (signature.length === 64) {
    try {
      valid = await verifyAsync(signature, signedData, key, { zip215: false });
    } catch (e) {
      // A bad signature is "false"; anything thrown here is the platform failing (e.g. no SHA-512), which must not look like a pass.
      if (e instanceof TypeError || e instanceof RangeError) valid = false;
      else throw e;
    }
  }
  if (!valid) throw new JWSSignatureVerificationFailed();

  // The signature is good: now the claims, in the same order and with the same rules as jose (clock tolerance 0).
  const payload = parseJsonObject(payloadBytes);
  if (!payload) throw new JWTInvalid('JWT Claims Set must be a top-level JSON object');

  for (const claim of ['iss', 'aud']) {
    // Not Object.hasOwn: this file exists for old browsers, and Safari before 15.4 does not have it.
    if (!Object.prototype.hasOwnProperty.call(payload, claim)) throw new JWTClaimValidationFailed(`missing required "${claim}" claim`, payload, claim, 'missing');
  }
  if (payload.iss !== options.issuer) throw new JWTClaimValidationFailed('unexpected "iss" claim value', payload, 'iss', 'check_failed');
  const aud = payload.aud;
  const audOk = typeof aud === 'string' ? aud === options.audience : Array.isArray(aud) && aud.includes(options.audience);
  if (!audOk) throw new JWTClaimValidationFailed('unexpected "aud" claim value', payload, 'aud', 'check_failed');

  const numeric = (claim: 'iat' | 'nbf' | 'exp'): number | undefined => {
    const value = payload[claim];
    if (value === undefined) return undefined;
    if (typeof value !== 'number') throw new JWTClaimValidationFailed(`"${claim}" claim must be a number`, payload, claim, 'invalid');
    return value;
  };
  const now = Math.floor(Date.now() / 1000);
  numeric('iat');
  const nbf = numeric('nbf');
  if (nbf !== undefined && nbf > now) throw new JWTClaimValidationFailed('"nbf" claim timestamp check failed', payload, 'nbf', 'check_failed');
  const exp = numeric('exp');
  if (exp !== undefined && exp <= now) throw new JWTExpired('"exp" claim timestamp check failed', payload, 'exp', 'check_failed');

  return payload as JWTPayload;
}
