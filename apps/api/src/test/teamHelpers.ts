import { randomBytes, randomUUID } from 'node:crypto';
import { TEAM_ACCOUNT_DEVICE_ID } from '@casecapture/shared';
import { sql } from 'drizzle-orm';
import type { TestContext } from './helpers.js';
import { json, makeUser, type TestUser } from './adminHelpers.js';

/**
 * Helpers for the team-case tests. The server never decrypts anything, so "ciphertext" in a test is any opaque base64url text or random bytes.
 */

export const DAY = 86_400_000;
export const HOUR = 3_600_000;

/** Opaque base64url "ciphertext" of about `n` bytes (a "CCS1" frame is at least 32 bytes, so the default is comfortably above the 40-character minimum). */
export const ct = (n = 60): string => randomBytes(n).toString('base64url');
/** Opaque "ciphertext" bytes. */
export const ctBytes = (n = 64): Uint8Array<ArrayBuffer> => new Uint8Array(randomBytes(n));
/** A 12-character entry id. */
export const entryId = (): string => randomBytes(9).toString('base64url');

type Body = unknown | Uint8Array;

export function call(ctx: TestContext, token: string | null, method: string, path: string, body?: Body, headers: Record<string, string> = {}): Promise<Response> {
  const isBytes = body instanceof Uint8Array;
  return Promise.resolve(
    ctx.app.request(path, {
      method,
      headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { 'Content-Type': isBytes ? 'application/octet-stream' : 'application/json' } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : isBytes ? (body as RequestInit['body']) : JSON.stringify(body),
    }),
  );
}

/** A dentist who has paid for a team case (a `team_case` ledger row for `ref`). */
export async function makeLead(ctx: TestContext): Promise<{ user: TestUser; ref: string }> {
  const user = await makeUser(ctx, 'user');
  return { user, ref: await payFor(ctx, user) };
}

/** Write the `team_case` charge row of `user` for a new case and return its proof handle. */
export async function payFor(ctx: TestContext, user: TestUser): Promise<string> {
  const ref = randomUUID();
  await ctx.db.run(sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, counted_at, kind) values (${randomUUID()}, ${user.id}, ${ref}, ${randomUUID()}, 'free_team', 1, 'team_case')`);
  return ref;
}

export interface SharedCase {
  id: string;
  lead: TestUser;
  ref: string;
  rev: number;
}

/** Create a team case (POST) and publish its first body (PUT), as a lead's device does. */
export async function startCase(ctx: TestContext, lead?: { user: TestUser; ref: string }, opts: { teaser?: string; published?: boolean } = {}): Promise<SharedCase> {
  const l = lead ?? (await makeLead(ctx));
  const res = await call(ctx, l.user.token, 'POST', '/v1/team-cases', { chargeFor: l.ref, ...(opts.teaser ? { teaser: opts.teaser } : {}) });
  if (res.status !== 201) throw new Error(`create failed: ${res.status} ${await res.text()}`);
  const id = (await json(res)).case.id as string;
  let rev = 0;
  if (opts.published !== false) rev = await publish(ctx, l.user, id, 0);
  return { id, lead: l.user, ref: l.ref, rev };
}

/** Publish a body with `If-Match: "<rev>"`; returns the new revision. */
export async function publish(ctx: TestContext, user: TestUser, id: string, rev: number, bytes: Uint8Array = ctBytes(80)): Promise<number> {
  const res = await call(ctx, user.token, 'PUT', `/v1/team-cases/${id}/body`, bytes, { 'If-Match': `"${rev}"` });
  if (res.status !== 200) throw new Error(`publish failed: ${res.status} ${await res.text()}`);
  return (await json(res)).rev as number;
}

/** An invite made by the lead; returns its id. */
export async function invite(ctx: TestContext, c: SharedCase, body: { role?: 'contributor' | 'viewer'; stageGrant?: string; forUserId?: string } = {}): Promise<string> {
  const res = await call(ctx, c.lead.token, 'POST', `/v1/team-cases/${c.id}/invites`, { role: body.role ?? 'contributor', ...body });
  if (res.status !== 201) throw new Error(`invite failed: ${res.status} ${await res.text()}`);
  return (await json(res)).invite.id as string;
}

export const accept = (ctx: TestContext, user: TestUser, inviteId: string) => call(ctx, user.token, 'POST', `/v1/team-invites/${inviteId}/accept`);

/** A new dentist who joins the case with a fresh invite. */
export async function addMember(ctx: TestContext, c: SharedCase, role: 'contributor' | 'viewer' = 'contributor'): Promise<TestUser> {
  const user = await makeUser(ctx, 'user');
  const res = await accept(ctx, user, await invite(ctx, c, { role }));
  if (res.status !== 200) throw new Error(`accept failed: ${res.status} ${await res.text()}`);
  return user;
}

export const appendEntry = (ctx: TestContext, user: TestUser, id: string, kind: string, data: string = ct(), eid: string = entryId()) =>
  call(ctx, user.token, 'POST', `/v1/team-cases/${id}/entries`, { id: eid, kind, data });

export const openCase = (ctx: TestContext, user: TestUser | null, id: string, after?: number) =>
  call(ctx, user?.token ?? null, 'GET', `/v1/team-cases/${id}${after !== undefined ? `?after=${after}` : ''}`);

export const uploadBlob = (ctx: TestContext, user: TestUser, id: string, bytes: Uint8Array = ctBytes(100)) => call(ctx, user.token, 'POST', `/v1/team-cases/${id}/blobs`, bytes);

export const rows = <T = Record<string, unknown>>(ctx: TestContext, query: ReturnType<typeof sql>) => ctx.db.all<T>(query);

/** Insert `n` filler entries straight into the database (a cap test must not need `n` requests). */
export async function seedEntries(ctx: TestContext, caseId: string, authorId: string, n: number, at: number, kind = 'comment'): Promise<void> {
  for (let i = 0; i < n; i += 100) {
    const batch = Array.from({ length: Math.min(100, n - i) }, () => sql`(${caseId}, ${entryId()}, ${authorId}, ${kind}, ${ct(40)}, ${at})`);
    await ctx.db.run(sql`insert into team_entries (team_case_id, id, author_id, kind, data, created_at) values ${sql.join(batch, sql`, `)}`);
  }
  await ctx.db.run(sql`update team_cases set entry_count = (select count(*) from team_entries where team_case_id = ${caseId}) where id = ${caseId}`);
}

// ---------------------------------------------------------------- device locks

/** A 12-character device id. */
export const deviceId = (): string => randomBytes(9).toString('base64url');
/** An opaque stand-in for an RSA-2048 SPKI public key: 294 bytes, which is exactly the 392 base64url characters of the real thing. */
export const pubKey = (): string => randomBytes(294).toString('base64url');
/** An opaque stand-in for a box: 256 bytes, exactly 342 base64url characters. */
export const boxOf = (): string => randomBytes(256).toString('base64url');

export interface TestDevice {
  deviceId: string;
  publicKey: string;
}

/** `PUT /v1/me/team-device` for `user`; returns the response. */
export const putDevice = (ctx: TestContext, user: TestUser, device: Partial<TestDevice> = {}): Promise<Response> =>
  call(ctx, user.token, 'PUT', '/v1/me/team-device', { deviceId: device.deviceId ?? deviceId(), publicKey: device.publicKey ?? pubKey() });

/** Register a new device of `user` (must succeed) and return it. */
export async function registerDevice(ctx: TestContext, user: TestUser, device: Partial<TestDevice> = {}): Promise<TestDevice> {
  const d = { deviceId: device.deviceId ?? deviceId(), publicKey: device.publicKey ?? pubKey() };
  const res = await putDevice(ctx, user, d);
  if (res.status !== 200) throw new Error(`device failed: ${res.status} ${await res.text()}`);
  return d;
}

export const asDevice = (d: TestDevice | string): Record<string, string> => ({ 'X-Team-Device': typeof d === 'string' ? d : d.deviceId });

/**
 * Join a named colleague through the real flow: the lead invites them by name, the colleague accepts, and the lead stores any boxes. Success is reported as
 * 201 so the old "added" assertions keep working; a refusal of any step is returned unchanged.
 */
export async function addByName(
  ctx: TestContext,
  c: SharedCase,
  user: TestUser,
  opts: { role?: 'contributor' | 'viewer'; stageGrant?: string; boxes?: { userId: string; deviceId: string; box: string }[]; by?: TestUser; suggestionId?: string } = {},
): Promise<Response> {
  const by = opts.by ?? c.lead;
  const invited = await call(ctx, by.token, 'POST', `/v1/team-cases/${c.id}/invites`, {
    role: opts.role ?? 'contributor',
    forUserId: user.id,
    ...(opts.stageGrant ? { stageGrant: opts.stageGrant } : {}),
    ...(opts.suggestionId ? { suggestionId: opts.suggestionId } : {}),
  });
  if (invited.status !== 201) return invited;
  const inviteId = (await json(invited)).invite.id as string;
  const accepted = await accept(ctx, user, inviteId);
  if (accepted.status !== 200) return accepted;
  if (opts.boxes?.length) {
    const boxed = await putBoxes(ctx, by, c.id, opts.boxes);
    if (boxed.status !== 200) return boxed;
  }
  return new Response(await accepted.text(), { status: 201, headers: accepted.headers });
}

/** `PUT /v1/team-cases/:id/boxes`. */
export const putBoxes = (ctx: TestContext, by: TestUser, caseId: string, boxes: { userId: string; deviceId: string; box: string }[]): Promise<Response> =>
  call(ctx, by.token, 'PUT', `/v1/team-cases/${caseId}/boxes`, { boxes });

// ---------------------------------------------------------------- the account lock

/** The reserved device id of the account lock. */
export const ACCOUNT = TEAM_ACCOUNT_DEVICE_ID;

export interface TestAccountLock {
  publicKey: string;
  wrappedKey: string;
  salt: string;
  iterations: number;
}

/** An opaque stand-in for an account lock: a public key, a locked private key (1245 bytes = 1660 characters), a salt (16 bytes = 22 characters). */
export const accountLock = (over: Partial<TestAccountLock> = {}): TestAccountLock => ({
  publicKey: pubKey(),
  wrappedKey: randomBytes(1245).toString('base64url'),
  salt: randomBytes(16).toString('base64url'),
  iterations: 600_000,
  ...over,
});

/** `PUT /v1/me/team-account` for `user`. */
export const putAccount = (ctx: TestContext, user: TestUser, lock: Partial<TestAccountLock> | TestAccountLock = accountLock()): Promise<Response> =>
  call(ctx, user.token, 'PUT', '/v1/me/team-account', lock);

/** Make the account lock of `user` (must succeed) and return it. */
export async function registerAccount(ctx: TestContext, user: TestUser, lock: TestAccountLock = accountLock()): Promise<TestAccountLock> {
  const res = await putAccount(ctx, user, lock);
  if (res.status !== 200) throw new Error(`account lock failed: ${res.status} ${await res.text()}`);
  return lock;
}

/** The box shape for the account lock of `userId`. */
export const accountBoxFor = (userId: string, box: string = boxOf()) => ({ userId, deviceId: ACCOUNT, box });
