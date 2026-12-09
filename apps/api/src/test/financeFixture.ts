import { randomUUID } from 'node:crypto';
import { wallToUtc } from '@casecapture/shared';
import { sql } from 'drizzle-orm';
import { files, packs, paymentRequests, plans } from '../db/schema.js';
import type { TestContext } from './helpers.js';
import { makeUser } from './adminHelpers.js';

/** "Now" of the Finance tests: Thursday 15 Oct 2026, 12:00 UTC. The 3-month window is Aug, Sep, Oct 2026. */
export const NOW = Date.UTC(2026, 9, 15, 12, 0, 0);
export const at = (month: number, day: number, hour = 12, minute = 0, year = 2026) => Date.UTC(year, month - 1, day, hour, minute);
/** A moment as the wall clock of Cairo shows it (the owner's calendar: summer time is UTC+3, winter UTC+2). */
export const cairoAt = (month: number, day: number, hour = 12, minute = 0, year = 2026) => wallToUtc(year, month, day, hour, minute, 0, 0, 'Africa/Cairo');

let serial = 0;

/** One payment request, written straight into the database. `decidedAt` is when the owner approved (or rejected) it. */
export async function addPayment(
  ctx: TestContext,
  userId: string,
  values: { kind: 'plan' | 'pack' | 'topup'; amount: number; status: 'approved' | 'rejected' | 'pending'; decidedAt?: number; topupBonus?: number },
): Promise<void> {
  serial += 1;
  const fileId = randomUUID();
  await ctx.db.insert(files).values({ id: fileId, ownerUserId: userId, purpose: 'receipt', mime: 'image/png', size: 1, sha256: 'x', storageKey: `finance-fixture-${serial}-${randomUUID()}` });
  const [plan] = await ctx.db.select({ id: plans.id }).from(plans).limit(1);
  let [pack] = await ctx.db.select({ id: packs.id }).from(packs).limit(1);
  if (!pack) [pack] = await ctx.db.insert(packs).values({ code: 'fin-extra', nameEn: 'Extra', nameAr: 'إضافية', cases: 5, price: 3000 }).returning({ id: packs.id });
  await ctx.db.insert(paymentRequests).values({
    userId,
    kind: values.kind,
    planId: values.kind === 'plan' ? plan!.id : null,
    billing: values.kind === 'plan' ? 'monthly' : null,
    packId: values.kind === 'pack' ? pack!.id : null,
    topupAmount: values.kind === 'topup' ? values.amount : null,
    topupBonus: values.topupBonus ?? null,
    amount: values.amount,
    method: 'instapay',
    referenceCode: `CC-FIN-${serial}-${randomUUID().slice(0, 6)}`,
    senderPhone: '01011112222',
    transactionRef: `TX-FIN-${serial}`,
    receiptFileId: fileId,
    status: values.status,
    decidedAt: values.decidedAt ? new Date(values.decidedAt) : null,
    currentPlanSnapshot: {},
    preview: {},
  });
}

export async function addEvent(ctx: TestContext, userId: string, occurredAt: number): Promise<void> {
  serial += 1;
  await ctx.db.run(sql`insert into usage_events (id, user_id, event_id, type, occurred_at, received_at, device_id, data) values (${randomUUID()}, ${userId}, ${'fin-' + serial}, 'app_opened', ${occurredAt}, ${occurredAt}, 'd', '{}')`);
}

export interface FinanceFixture {
  owner: Awaited<ReturnType<typeof makeUser>>;
  manager: Awaited<ReturnType<typeof makeUser>>;
  support: Awaited<ReturnType<typeof makeUser>>;
  dentist: Awaited<ReturnType<typeof makeUser>>;
  d1: string;
  d2: string;
  d3: string;
}

/**
 * Three dentists and these approved payments (piasters):
 *   Aug: d1 plan 10 000                                             -> 1 payer, 1 new
 *   Sep: d1 plan 10 000, d2 top-up 5 000, d2 pack 3 000 (30 Sep 23:30 in Cairo) -> 2 payers, 1 new (d2)
 *   Oct: d3 plan 20 000 (1 Oct 00:30 in Cairo)                      -> 1 payer, 1 new
 * (the months are the owner's months, on Egypt's calendar: 23:30 on 30 Sep in Cairo is 20:30 UTC, 00:30 on 1 Oct is 21:30 UTC, which is still 30 Sep in UTC)
 * and ones that must NOT count: a rejected plan (99 999), a pending plan (77 777), an approved one in July (1 111, before the window; d4's first payment).
 * Active dentists: Aug d3 (event); Sep d1 + d2 (events); Oct d1 (signed in).
 * Call BEFORE moving the fake clock (tokens are checked against the real one); the caller then sets the clock to NOW.
 */
export async function seedFinanceFixture(ctx: TestContext): Promise<FinanceFixture> {
  const owner = await makeUser(ctx, 'owner');
  const manager = await makeUser(ctx, 'manager');
  const support = await makeUser(ctx, 'support');
  const dentist = await makeUser(ctx, 'user');
  const d1 = (await makeUser(ctx, 'user', { lastLoginAt: new Date(at(10, 5)) })).id;
  const d2 = (await makeUser(ctx, 'user')).id;
  const d3 = (await makeUser(ctx, 'user')).id;
  const d4 = (await makeUser(ctx, 'user')).id;

  await addPayment(ctx, d1, { kind: 'plan', amount: 10_000, status: 'approved', decidedAt: at(8, 10) });
  await addPayment(ctx, d1, { kind: 'plan', amount: 10_000, status: 'approved', decidedAt: at(9, 10) });
  await addPayment(ctx, d2, { kind: 'topup', amount: 5000, topupBonus: 700, status: 'approved', decidedAt: at(9, 12) });
  await addPayment(ctx, d2, { kind: 'pack', amount: 3000, status: 'approved', decidedAt: cairoAt(9, 30, 23, 30) });
  await addPayment(ctx, d3, { kind: 'plan', amount: 20_000, status: 'approved', decidedAt: cairoAt(10, 1, 0, 30) });
  await addPayment(ctx, d3, { kind: 'plan', amount: 99_999, status: 'rejected', decidedAt: at(9, 14) });
  await addPayment(ctx, d1, { kind: 'plan', amount: 77_777, status: 'pending' });
  await addPayment(ctx, d4, { kind: 'plan', amount: 1111, status: 'approved', decidedAt: at(7, 20) });

  await addEvent(ctx, d3, at(8, 3));
  await addEvent(ctx, d1, at(9, 5));
  await addEvent(ctx, d2, at(9, 6));
  await addEvent(ctx, d2, at(9, 7));
  await addEvent(ctx, owner.id, at(9, 7)); // staff never count as active dentists
  return { owner, manager, support, dentist, d1, d2, d3 };
}
