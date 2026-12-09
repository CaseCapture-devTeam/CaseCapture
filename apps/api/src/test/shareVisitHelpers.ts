import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { ShareCta } from '@casecapture/shared';
import { files, paymentRequests, plans } from '../db/schema.js';
import type { TestContext } from './helpers.js';
import type { TestUser } from './adminHelpers.js';
import { json } from './adminHelpers.js';

/** Helpers for the share-visit funnel tests (anonymous visits to a shared page, the beacons, and what the console shows of them). */

const bytes = new Uint8Array(64).fill(7);

/** A dentist creates a share link through the real endpoint. Returns its id. */
export async function makeShare(ctx: TestContext, owner: TestUser): Promise<string> {
  const res = await ctx.app.request('/v1/share', {
    method: 'POST',
    headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', Authorization: `Bearer ${owner.token}`, 'Content-Type': 'application/octet-stream' },
    body: bytes,
  });
  if (res.status !== 201) throw new Error(`share create failed: ${res.status} ${await res.text()}`);
  return (await json(res)).share.id as string;
}

/** A 16..32 character visit id, as a browser would draw it. */
let counter = 0;
export const newVisitor = (): string => {
  counter += 1;
  return `v${String(counter).padStart(6, '0')}${randomUUID().replace(/-/g, '').slice(0, 12)}`;
};

export function postVisit(ctx: TestContext, shareId: string, body: unknown, ip = '203.0.113.9') {
  return ctx.app.request(`/v1/public/share/${shareId}/visit`, {
    method: 'POST',
    headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', 'Content-Type': 'application/json', 'cf-connecting-ip': ip },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

/** `navigator.sendBeacon` sends a string as text/plain; JSON is the other accepted form. */
export function postBeacon(ctx: TestContext, shareId: string, body: unknown, opts: { contentType?: string | null; ip?: string } = {}) {
  const contentType = opts.contentType === undefined ? 'text/plain;charset=UTF-8' : opts.contentType;
  return ctx.app.request(`/v1/public/share/${shareId}/beacon`, {
    method: 'POST',
    headers: { 'X-CC-Auth': '1',  'X-CC-Auth': '1', ...(contentType ? { 'Content-Type': contentType } : {}), 'cf-connecting-ip': opts.ip ?? '203.0.113.9' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

export const visitRows = (ctx: TestContext) => ctx.db.all<Record<string, unknown>>(sql`select * from share_visits order by opened_at, visitor, share_id`);

/** Put a visit row straight into the table (for ranges and ages the endpoints cannot produce). */
export async function insertVisit(
  ctx: TestContext,
  v: { shareId?: string; visitor?: string; ownerUserId?: string | null; openedAt: number; seconds?: number; scroll?: number; cta?: ShareCta | null; signupUserId?: string | null },
): Promise<string> {
  const visitor = v.visitor ?? newVisitor();
  await ctx.db.run(sql`insert into share_visits (id, share_id, visitor, owner_user_id, opened_at, last_seen_at, seconds, scroll_pct, cta, signup_user_id)
    values (${randomUUID()}, ${v.shareId ?? 'AAAAAAAAAAAAAAAA'}, ${visitor}, ${v.ownerUserId ?? null}, ${v.openedAt}, ${v.openedAt}, ${v.seconds ?? 0}, ${v.scroll ?? 0}, ${v.cta ?? null}, ${v.signupUserId ?? null})`);
  return visitor;
}

/** An approved payment request for this user (what the console calls "paid"). */
export async function addApprovedPayment(ctx: TestContext, userId: string): Promise<void> {
  const [monthly] = await ctx.db.select().from(plans).limit(1);
  const fileId = randomUUID();
  await ctx.db.insert(files).values({ id: fileId, ownerUserId: userId, purpose: 'receipt', mime: 'image/png', size: 1, sha256: 'x', storageKey: `paid-${fileId}` });
  await ctx.db.insert(paymentRequests).values({
    userId,
    kind: 'plan',
    planId: monthly!.id,
    billing: 'monthly',
    amount: 10_000,
    method: 'instapay',
    referenceCode: `CC-PAID-${fileId.slice(0, 8)}`,
    senderPhone: '01011112222',
    transactionRef: `TX-${fileId.slice(0, 8)}`,
    receiptFileId: fileId,
    status: 'approved',
    decidedAt: new Date(ctx.now()),
    currentPlanSnapshot: {},
    preview: {},
  });
}

/** The device says it created a case (a usage event, as /v1/sync stores it). */
export async function addCaseCreated(ctx: TestContext, userId: string, at = ctx.now()): Promise<void> {
  await ctx.db.run(sql`insert into usage_events (id, user_id, event_id, type, occurred_at, received_at, device_id, data)
    values (${randomUUID()}, ${userId}, ${randomUUID()}, 'case_created', ${at}, ${at}, 'device-1', ${JSON.stringify({ caseId: randomUUID(), specialty: 'ortho', caseTypeIndex: 1 })})`);
}

/** The device says the dentist used a feature. */
export async function addFeature(ctx: TestContext, userId: string, feature: string, at = ctx.now()): Promise<void> {
  await ctx.db.run(sql`insert into usage_events (id, user_id, event_id, type, occurred_at, received_at, device_id, data)
    values (${randomUUID()}, ${userId}, ${randomUUID()}, 'feature_used', ${at}, ${at}, 'device-1', ${JSON.stringify({ feature })})`);
}
