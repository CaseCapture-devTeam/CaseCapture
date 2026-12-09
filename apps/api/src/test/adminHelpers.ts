import { randomUUID } from 'node:crypto';
import { verifyLicence, type Role } from '@casecapture/shared';
import { hashPassword } from '../lib/password.js';
import { signAccessToken } from '../lib/tokens.js';
import { staffRoleMarks, users } from '../db/schema.js';
import type { TestContext } from './helpers.js';

export const PASSWORD = 'Correct-horse-1';
let hashPromise: Promise<string> | undefined;
/** One Argon2 hash for the whole test file (hashing is slow; tests that do not log in never need more). */
export const passwordHash = () => (hashPromise ??= hashPassword(PASSWORD));

/**
 * The invite sizes the "both sides are paid" tests need: 2 credits for the inviter, 1 for the invited dentist. The shipped default
 * pays the inviter only (invitee 0), so these tests set this explicitly (through the owner settings API) instead of relying on it.
 */
export const BOTH_SIDES_PAID = { inviterCredits: 2, inviteeCredits: 1 } as const;

let counter = 0;

export interface TestUser {
  id: string;
  name: string;
  email: string;
  phone: string;
  token: string;
}

/** Insert an account straight into the database and mint an access token for it (no registration, no Argon2 cost). */
export async function makeUser(ctx: TestContext, role: Role = 'user', overrides: Partial<typeof users.$inferInsert> = {}): Promise<TestUser> {
  counter += 1;
  const email = overrides.email ?? `${role}${counter}@example.com`;
  const phone = overrides.phone ?? `+2010${String(10_000_000 + counter).slice(-8)}`;
  // A developer is a viewer account plus a mark (the users role CHECK cannot hold it; see services/staffRoles.ts).
  const name = overrides.name ?? `${role} ${counter}`;
  const [row] = await ctx.db
    .insert(users)
    .values({ name, email, phone, passwordHash: await passwordHash(), role: role === 'developer' ? 'viewer' : role, emailVerifiedAt: new Date(ctx.now()), ...overrides })
    .returning();
  if (role === 'developer') await ctx.db.insert(staffRoleMarks).values({ userId: row!.id, role: 'developer' });
  // The token is checked against the REAL clock (see createTestContext), so it is signed at the real time even when a test has moved the fake one to a fixed date.
  return { id: row!.id, name, email, phone, token: await signAccessToken(ctx.config, { sub: row!.id, role: row!.role as Role, name }, Date.now()) };
}

export function api(ctx: TestContext, token: string | null, path: string, init: { method?: string; body?: unknown } = {}) {
  return ctx.app.request(path, {
    method: init.method ?? (init.body !== undefined ? 'POST' : 'GET'),
    headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(path.startsWith('/v1/auth') ? { 'X-CC-Auth': '1' } : {}) },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
}

export async function json<T = any>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

export async function licenceOf(ctx: TestContext, token: string) {
  const res = await api(ctx, token, '/v1/licence');
  return verifyLicence((await json(res)).licence, ctx.config.LICENCE_PUBLIC_JWK!);
}

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4];
export const PNG_BYTES = Uint8Array.from(PNG);
export const JPEG_BYTES = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70]);
export const PDF_BYTES = new TextEncoder().encode('%PDF-1.4 test');

/** A dentist submits a payment request for a plan (multipart with a receipt). Returns the created request. */
export async function submitPlanRequest(ctx: TestContext, token: string, planCode = 'basic', billing = 'monthly', method = 'instapay') {
  const form = new FormData();
  const fields: Record<string, string> = { kind: 'plan', planCode, billing, method, senderPhone: '01011112222', transactionRef: `TX-${randomUUID().slice(0, 8)}`, clientRequestId: randomUUID() };
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  form.append('receipt', new File([PNG_BYTES as Uint8Array<ArrayBuffer>], 'receipt.png'));
  const res = await ctx.app.request('/v1/payment-requests', { method: 'POST', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${token}` }, body: form });
  if (res.status !== 201) throw new Error(`submit failed: ${res.status} ${await res.text()}`);
  return (await json(res)).request as { id: string; referenceCode: string };
}

/** Send anonymous usage events from a dentist's device. */
export async function syncEvents(ctx: TestContext, token: string, events: { type: string; data: unknown; at?: number }[]) {
  const body = { deviceId: randomUUID(), events: events.map((e) => ({ id: randomUUID(), type: e.type, at: e.at ?? ctx.now() - 1000, data: e.data })) };
  return api(ctx, token, '/v1/sync', { body });
}

export const exportedEvent = (specialty = 'ortho') => ({
  type: 'case_exported',
  data: { caseId: randomUUID(), specialty, caseTypeIndex: 1, formats: ['pptx'], slideCount: 5, photoCount: 10 },
});
export const countedEvent = (specialty = 'ortho') => ({ type: 'case_counted', data: { caseId: randomUUID(), specialty } });

/** A dentist submits a wallet top-up request (multipart with a receipt). Returns the created request. */
export async function submitTopupRequest(ctx: TestContext, token: string, topupAmount: number | string, method = 'instapay', extra: Record<string, string> = {}) {
  const form = new FormData();
  const fields: Record<string, string> = { kind: 'topup', topupAmount: String(topupAmount), method, senderPhone: '01011112222', transactionRef: `TX-${randomUUID().slice(0, 8)}`, clientRequestId: randomUUID(), ...extra };
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  form.append('receipt', new File([PNG_BYTES as Uint8Array<ArrayBuffer>], 'receipt.png'));
  const res = await ctx.app.request('/v1/payment-requests', { method: 'POST', headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${token}` }, body: form });
  if (res.status !== 201) throw new Error(`top-up submit failed: ${res.status} ${await res.text()}`);
  return (await json(res)).request as { id: string; referenceCode: string; topupAmount: number; topupBonus: number | null; status: string };
}
