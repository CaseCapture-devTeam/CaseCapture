import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { makeUser } from './adminHelpers.js';
import { addPayment, at, NOW } from './financeFixture.js';
import type { TestContext } from './helpers.js';

export { NOW };

/**
 * A small, hand-made world for the Marketing tests. "Now" is Thursday 15 Oct 2026 12:00 UTC; the default range is 3 months, so it starts on 1 Aug 2026.
 * Dentists (role user) and where they came from:
 *   in the range:  a1 share (5 Aug) | a2 share (10 Sep) | a3 file (12 Sep) | a4 invite code from a1 (1 Oct) | a5 team (3 Oct) | a6 portfolio (8 Oct) | a7 nobody (9 Oct)
 *                  a10 stage invite (11 Oct) | a11 share, brought by a1 (12 Oct)
 *   before it:     a8 nobody (20 Jul) | a9 share, brought by a8 (1 Jul)
 * Approved payments (piasters): a1 plan 10 000 (20 Aug) | a3 top-up 5 000 (1 Oct) | a8 plan 8 000 (10 Sep) | a11 pack 3 000 (14 Oct). A rejected one of a2 (7 000) and the owner's own never count.
 * Cases: a1 and a2 made one, a1 and a3 exported one. Export events: a1 twice on 6 Oct, a3 once on 7 Oct and twice on 13 Oct. a1 signed in on 10 Oct.
 * Expenses with a channel (Aug, Sep, Oct count): direct 100 000 a month from Sep (2 months), share 50 000 once in Oct, file 1 000 cents once in Sep (rate 50 EGP = 50 000)
 * and 2 000 cents in Aug (no rate for August: left out), one in June that is outside; 30 000 of marketing without a channel.
 */
export interface MarketingFixture {
  owner: Awaited<ReturnType<typeof makeUser>>;
  manager: Awaited<ReturnType<typeof makeUser>>;
  dentist: Awaited<ReturnType<typeof makeUser>>;
  ids: Record<'a1' | 'a2' | 'a3' | 'a4' | 'a5' | 'a6' | 'a7' | 'a8' | 'a9' | 'a10' | 'a11', string>;
}

export async function seedMarketingFixture(ctx: TestContext): Promise<MarketingFixture> {
  const owner = await makeUser(ctx, 'owner');
  const manager = await makeUser(ctx, 'manager');
  const dentist = await makeUser(ctx, 'user');
  // The accounts above were made "now"; push the dentist out of every range so he is not a new dentist.
  await ctx.db.run(sql`update users set created_at = ${at(1, 1)} where id in (${owner.id}, ${manager.id}, ${dentist.id})`);
  const d = async (created: number, extra: Record<string, unknown> = {}) => (await makeUser(ctx, 'user', { createdAt: new Date(created), ...extra })).id;

  const a8 = await d(at(7, 20));
  const a1 = await d(at(8, 5, 10), { signupSource: 'share', lastLoginAt: new Date(at(10, 10)) });
  const a9 = await d(at(7, 1), { signupSource: 'share', signupShareOwner: a8 });
  const ids = {
    a1,
    a2: await d(at(9, 10), { signupSource: 'share' }),
    a3: await d(at(9, 12), { signupSource: 'file' }),
    a4: await d(at(10, 1), { referredBy: a1 }),
    a5: await d(at(10, 3), { signupSource: 'team' }),
    a6: await d(at(10, 8), { signupSource: 'portfolio' }),
    a7: await d(at(10, 9)),
    a8,
    a9,
    a10: await d(at(10, 11), { signupSource: 'invite_step' }),
    a11: await d(at(10, 12), { signupSource: 'share', signupShareOwner: a1 }),
  };
  await addPayment(ctx, ids.a1, { kind: 'plan', amount: 10_000, status: 'approved', decidedAt: at(8, 20) });
  await addPayment(ctx, ids.a3, { kind: 'topup', amount: 5000, topupBonus: 500, status: 'approved', decidedAt: at(10, 1) });
  await addPayment(ctx, ids.a8, { kind: 'plan', amount: 8000, status: 'approved', decidedAt: at(9, 10) });
  await addPayment(ctx, ids.a11, { kind: 'pack', amount: 3000, status: 'approved', decidedAt: at(10, 14) });
  await addPayment(ctx, ids.a2, { kind: 'plan', amount: 7000, status: 'rejected', decidedAt: at(9, 20) });
  await addPayment(ctx, owner.id, { kind: 'plan', amount: 55_555, status: 'approved', decidedAt: at(10, 2) });

  const event = (user: string, type: string, ms: number, data: unknown = {}) =>
    ctx.db.run(sql`insert into usage_events (id, user_id, event_id, type, occurred_at, received_at, device_id, data) values (${randomUUID()}, ${user}, ${randomUUID()}, ${type}, ${ms}, ${ms}, 'd', ${JSON.stringify(data)})`);
  const feature = (user: string, name: string, ms: number) => event(user, 'feature_used', ms, { feature: name });
  const fingerprint = (user: string, exported: boolean) =>
    ctx.db.run(sql`insert into case_fingerprints (user_id, case_uuid, status, created_at, first_exported_at, updated_at) values (${user}, ${randomUUID()}, 'active', ${at(10, 1)}, ${exported ? at(10, 6) : null}, ${at(10, 6)})`);
  await fingerprint(ids.a1, true);
  await fingerprint(ids.a3, true);
  await event(ids.a2, 'case_created', at(9, 11));
  await event(ids.a1, 'case_exported', at(10, 6, 9));
  await event(ids.a1, 'case_exported', at(10, 6, 10));
  await event(ids.a3, 'case_exported', at(10, 7, 9));
  await event(ids.a3, 'case_exported', at(10, 13, 9));
  await event(ids.a3, 'case_exported', at(10, 13, 10));
  await event(owner.id, 'case_exported', at(10, 13, 11)); // staff never count
  await feature(ids.a1, 'share_link', at(10, 6, 11));
  await feature(ids.a1, 'share_link', at(10, 7, 11));
  await feature(ids.a1, 'case_video_made', at(10, 8, 11));
  await feature(ids.a3, 'portfolio_publish', at(10, 9, 11));
  await feature(ids.a3, 'ocr', at(10, 9, 12)); // not a spreading feature
  await feature(ids.a8, 'share_link', at(5, 9)); // before the range

  const expense = (id: string, kind: string, amount: number, currency: string, startsOn: string, category: string, channel: string | null) =>
    ctx.db.run(sql`insert into finance_expenses (id, title, category, kind, amount, currency, starts_on, channel, source) values (${id}, ${id}, ${category}, ${kind}, ${amount}, ${currency}, ${startsOn}, ${channel}, 'owner')`);
  await expense('e-direct', 'monthly', 100_000, 'EGP', '2026-09-01', 'marketing', 'direct');
  await expense('e-share', 'once', 50_000, 'EGP', '2026-10-05', 'marketing', 'share');
  await expense('e-file-usd', 'once', 1000, 'USD', '2026-09-10', 'marketing', 'file');
  await expense('e-file-nr', 'once', 2000, 'USD', '2026-08-20', 'marketing', 'file');
  await expense('e-old', 'once', 99_999, 'EGP', '2026-06-01', 'marketing', 'share');
  await expense('e-none', 'once', 30_000, 'EGP', '2026-10-02', 'marketing', null);
  await expense('e-server', 'once', 12_345, 'EGP', '2026-10-02', 'server', null);
  await ctx.db.run(sql`insert into finance_rates (month, egp_per_usd) values ('2026-09', 5000)`);

  // campaigns: an e-mail one sent to a1 and a2 (one failed), a WhatsApp list with one contacted dentist, an in-app message shown to a1 (seen and clicked) and a3 (not seen)
  const campaign = async (kind: string, name: string) => {
    const id = randomUUID();
    await ctx.db.run(sql`insert into campaigns (id, kind, name, status, content, starts_at) values (${id}, ${kind}, ${name}, 'active', '{}', ${at(10, 1)})`);
    return id;
  };
  const delivery = (campaignId: string, user: string, cols: { sent?: number; failed?: number; contacted?: number; seen?: number; clicked?: number }) =>
    ctx.db.run(
      sql`insert into campaign_deliveries (id, campaign_id, user_id, delivered_at, sent_at, failed_at, contacted_at, seen_at, clicked_at) values (${randomUUID()}, ${campaignId}, ${user}, ${at(10, 3)}, ${cols.sent ?? null}, ${cols.failed ?? null}, ${cols.contacted ?? null}, ${cols.seen ?? null}, ${cols.clicked ?? null})`,
    );
  const mail = await campaign('email', 'Mail');
  await delivery(mail, ids.a1, { sent: at(10, 3) });
  await delivery(mail, ids.a2, { sent: at(10, 3, 13) });
  await delivery(mail, ids.a3, { failed: at(10, 3, 14) });
  const wa = await campaign('whatsapp', 'WhatsApp');
  await delivery(wa, ids.a4, { contacted: at(10, 4) });
  await delivery(wa, ids.a5, {});
  const app = await campaign('announcement', 'In app');
  await delivery(app, ids.a1, { seen: at(10, 3, 15), clicked: at(10, 3, 16) });
  await delivery(app, ids.a3, {});

  await ctx.db.run(sql`insert into portfolio_pages (user_id, handle, name, published, open_count, created_at, updated_at) values (${ids.a1}, 'dr-a1', 'A', 1, 7, ${at(10, 2)}, ${at(10, 2)})`);
  await ctx.db.run(sql`insert into portfolio_pages (user_id, handle, name, published, open_count, created_at, updated_at) values (${ids.a3}, 'dr-a3', 'C', 0, 99, ${at(10, 2)}, ${at(10, 2)})`);
  return { owner, manager, dentist, ids };
}
