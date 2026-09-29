import { randomBytes, createHash } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import type { Config } from '../config.js';

export interface AccessTokenClaims {
  sub: string;
  role: 'user' | 'admin';
}

const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;

export async function signAccessToken(config: Config, claims: AccessTokenClaims, now: number): Promise<string> {
  const secret = new TextEncoder().encode(config.ACCESS_TOKEN_SECRET);
  const iat = Math.floor(now / 1000);
  return new SignJWT({ sub: claims.sub, role: claims.role })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt(iat)
    .setExpirationTime(iat + ACCESS_TOKEN_TTL_SECONDS)
    .sign(secret);
}

export async function verifyAccessToken(config: Config, token: string): Promise<AccessTokenClaims> {
  const secret = new TextEncoder().encode(config.ACCESS_TOKEN_SECRET);
  const { payload } = await jwtVerify(token, secret);
  return { sub: payload.sub as string, role: payload.role as 'user' | 'admin' };
}

/** A random opaque token plus its sha256 hex digest, for refresh/reset/verification tokens. */
export function generateOpaqueToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashToken(token) };
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
