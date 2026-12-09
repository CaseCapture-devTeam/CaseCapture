import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { TEAM_BOX_CHARS } from '@casecapture/shared';
import type { TestContext } from './helpers.js';
import type { TestUser } from './adminHelpers.js';
import { accountLock, pubKey } from './teamHelpers.js';

/** Helpers for the "patient page that brings patients back" tests: a live page, the dentist's account key, a locked answer box, and plain public requests. */

let counter = 0;
/** A random 16-character page id (the shape of a real one). */
export const newPageId = (): string => randomBytes(12).toString('base64url');

/** A box of the right SHAPE (the server never opens it): `<342 characters>.<sealed text>`, a different one every time. */
export const answerBox = (sealedChars = 160): string =>
  `${randomBytes(300).toString('base64url').slice(0, TEAM_BOX_CHARS)}.${randomBytes(Math.ceil((sealedChars * 3) / 4)).toString('base64url').slice(0, sealedChars)}`;

/** Make this dentist's ACCOUNT lock (the public key a page needs to lock an answer). */
export async function giveAccountKey(ctx: TestContext, user: TestUser): Promise<string> {
  const lock = accountLock({ publicKey: pubKey() });
  const at = ctx.now();
  await ctx.db.run(
    sql`insert into team_account_keys (user_id, public_key, wrapped_key, salt, iterations, created_at, updated_at) values (${user.id}, ${lock.publicKey}, ${lock.wrappedKey}, ${lock.salt}, ${lock.iterations}, ${at}, ${at})`,
  );
  return lock.publicKey;
}

/** A live page of this dentist (inserted straight into the database; the bytes are not needed here). */
export async function makePage(ctx: TestContext, user: TestUser, over: { id?: string; updatedAt?: number; revokedAt?: number | null; caseRef?: string | null } = {}): Promise<string> {
  const id = over.id ?? newPageId();
  counter += 1;
  await ctx.db.run(
    sql`insert into patient_pages (id, user_id, storage_key, size, created_at, updated_at, revoked_at, case_ref) values (${id}, ${user.id}, ${`key-${counter}-${id}`}, 10, ${ctx.now()}, ${over.updatedAt ?? ctx.now()}, ${over.revokedAt ?? null}, ${over.caseRef ?? null})`,
  );
  return id;
}

export const publicCall = (ctx: TestContext, method: string, path: string, body?: unknown, ip = '203.0.113.7'): Promise<Response> | Response =>
  ctx.app.request(path, {
    method,
    headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'cf-connecting-ip': ip, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
