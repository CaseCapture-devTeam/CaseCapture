import { randomBytes, createHash } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import type { Role } from '@casecapture/shared';
import type { Config } from '../config.js';

export interface AccessTokenClaims {
  sub: string;
  role: Role;
  /** Account display name, used for readable request logs. */
  name?: string;
  /** Set on a staff token issued before two-step login was set up (informational; the server re-checks in the database). */
  mfa?: 'setup_required';
}

/** Dentists stay signed in longer than staff: staff tokens are short-lived. */
export const USER_ACCESS_TTL_SECONDS = 15 * 60;
export const STAFF_ACCESS_TTL_SECONDS = 10 * 60;
export const MFA_TOKEN_TTL_SECONDS = 5 * 60;

export async function signAccessToken(config: Config, claims: AccessTokenClaims, now: number): Promise<string> {
  const secret = new TextEncoder().encode(config.ACCESS_TOKEN_SECRET);
  const iat = Math.floor(now / 1000);
  const ttl = claims.role === 'user' ? USER_ACCESS_TTL_SECONDS : STAFF_ACCESS_TTL_SECONDS;
  return new SignJWT({ sub: claims.sub, role: claims.role, ...(claims.name ? { name: claims.name } : {}), ...(claims.mfa ? { mfa: claims.mfa } : {}) })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt(iat)
    .setExpirationTime(iat + ttl)
    .sign(secret);
}

export async function verifyAccessToken(config: Config, token: string): Promise<AccessTokenClaims> {
  const secret = new TextEncoder().encode(config.ACCESS_TOKEN_SECRET);
  const { payload } = await jwtVerify(token, secret, { algorithms: ['HS256'] });
  // A token minted for another purpose (e.g. the two-step login token) is never an access token.
  if (payload.purpose !== undefined) throw new Error('Not an access token.');
  return {
    sub: payload.sub as string,
    role: payload.role as Role,
    ...(typeof payload.name === 'string' ? { name: payload.name } : {}),
    ...(payload.mfa === 'setup_required' ? { mfa: 'setup_required' as const } : {}),
  };
}

/** Short-lived proof that the password step of a staff login succeeded; only good for POST /v1/auth/mfa. */
export async function signMfaToken(config: Config, userId: string, now: number): Promise<string> {
  const secret = new TextEncoder().encode(config.ACCESS_TOKEN_SECRET);
  const iat = Math.floor(now / 1000);
  return new SignJWT({ sub: userId, purpose: 'mfa' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt(iat)
    .setExpirationTime(iat + MFA_TOKEN_TTL_SECONDS)
    .sign(secret);
}

/** Returns the user id, or throws when the token is invalid, expired or not an MFA token. */
export async function verifyMfaToken(config: Config, token: string): Promise<string> {
  const secret = new TextEncoder().encode(config.ACCESS_TOKEN_SECRET);
  const { payload } = await jwtVerify(token, secret, { algorithms: ['HS256'] });
  if (payload.purpose !== 'mfa' || typeof payload.sub !== 'string') throw new Error('Not an MFA token.');
  return payload.sub;
}

/** A random opaque token plus its sha256 hex digest, for refresh/reset/verification tokens. */
export function generateOpaqueToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashToken(token) };
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
