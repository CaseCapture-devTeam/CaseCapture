import type { Context } from 'hono';
import type { Config } from '../config.js';
import type { Db, DbExecutor } from '../db/client.js';
import { exec } from '../db/tx.js';
import { authEvents, AUTH_EVENT_TYPES } from '../db/schema.js';
import { keyedHash } from '../lib/crypto.js';
import { clientIp } from '../lib/rateLimit.js';

export type AuthEventType = (typeof AUTH_EVENT_TYPES)[number];

/** A short human label such as "Chrome on Windows" from a User-Agent header. No fingerprinting: just the browser and OS family. */
export function deviceLabelFromUserAgent(userAgent: string | null | undefined): string | null {
  if (!userAgent) return null;
  const ua = userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : null;
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad|iOS/.test(ua) ? 'iOS' : /Mac OS X|Macintosh/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : null;
  if (browser && os) return `${browser} on ${os}`;
  return browser ?? os ?? null;
}

export interface AuthEventMeta {
  ip: string;
  userAgent: string | null;
  deviceLabel: string | null;
}

export function requestMeta(c: Context): AuthEventMeta {
  const userAgent = c.req.header('user-agent') ?? null;
  return { ip: clientIp(c), userAgent, deviceLabel: deviceLabelFromUserAgent(userAgent) };
}

/** Write a sign-in event. `identifier` (login_failed for an unknown account) is stored only as a keyed hash. */
export async function logAuthEvent(
  conn: Db | DbExecutor,
  config: Config,
  input: { userId: string | null; type: AuthEventType; meta: AuthEventMeta; now: number; identifier?: string },
): Promise<void> {
  await exec(conn)
    .insert(authEvents)
    .values({
      userId: input.userId,
      type: input.type,
      ip: input.meta.ip,
      userAgent: input.meta.userAgent,
      deviceLabel: input.meta.deviceLabel,
      identifierHash: input.identifier ? keyedHash(config, 'login-identifier', input.identifier) : null,
      createdAt: new Date(input.now),
    });
}
