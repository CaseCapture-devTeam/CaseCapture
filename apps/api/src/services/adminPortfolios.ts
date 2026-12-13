import { sql } from 'drizzle-orm';
import type { AdminPortfolioRow } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { guardExists, optimistic, RETRY, runAtomic, selectBatch } from '../db/atomic.js';
import { num } from '../db/sql.js';
import { ApiError } from '../lib/errors.js';
import { auditStmt, type AuditCtx } from './audit.js';
import { notificationStmt } from './notifications.js';

/**
 * The Owner Console's "Portfolios": who has a public page, how many cases it holds, how often it was opened, the reports nobody has looked at, and the staff actions
 * (take a page down, allow it again, dismiss its reports). Staff see a dentist's page only through the same public fields the visitors see plus the account's name and e-mail.
 */

export async function listAdminPortfolios(db: Db): Promise<AdminPortfolioRow[]> {
  const [rows] = await selectBatch(db, [
    sql`select p.user_id, u.name, u.email, p.handle, p.open_count, p.published, p.taken_down_at, p.updated_at,
        (select count(*) from portfolio_cases c where c.user_id = p.user_id) as cases,
        (select count(*) from portfolio_reports r where r.user_id = p.user_id and r.dismissed_at is null) as reports
      from portfolio_pages p join users u on u.id = p.user_id
      order by reports desc, p.updated_at desc limit 500`,
  ]);
  return (rows ?? []).map((r) => ({
    userId: String(r.user_id),
    name: String(r.name),
    email: String(r.email),
    handle: String(r.handle),
    cases: num(r.cases),
    openCount: num(r.open_count),
    reports: num(r.reports),
    published: num(r.published) === 1,
    takenDown: r.taken_down_at !== null && r.taken_down_at !== undefined,
    updatedAt: num(r.updated_at),
  }));
}

const gone = () => new ApiError(404, 'not_found', 'Portfolio not found.');

/** Unpublish the page, remember that staff did it (the dentist cannot publish it again until staff allow it), tell the dentist with a bell notice, and write the audit line. */
export async function takeDownPortfolio(db: Db, ctx: AuditCtx, userId: string): Promise<void> {
  await optimistic(async () => {
    const done = await runAtomic(db, [
      guardExists(db, sql`select 1 from portfolio_pages where user_id = ${userId}`),
      db.run(sql`update portfolio_pages set published = 0, taken_down_at = ${ctx.now}, updated_at = ${ctx.now}, rating_on = 0, rating_avg10 = null, rating_count = null where user_id = ${userId}`),
      // The patients' comments go with the page.
      db.run(sql`delete from portfolio_testimonials where user_id = ${userId}`),
      notificationStmt(db, userId, 'portfolio_taken_down', {}, ctx.now),
      auditStmt(db, ctx, 'portfolio.take_down', { type: 'user', id: userId }, { published: true }, { published: false }),
    ]);
    if (done) return true;
    const [still] = await selectBatch(db, [sql`select 1 as x from portfolio_pages where user_id = ${userId}`]);
    if (!still?.[0]) throw gone();
    return RETRY;
  });
}

/** Clear the take-down: the dentist may publish again (the page stays unpublished until they do). */
export async function allowPortfolio(db: Db, ctx: AuditCtx, userId: string): Promise<void> {
  await optimistic(async () => {
    const done = await runAtomic(db, [
      guardExists(db, sql`select 1 from portfolio_pages where user_id = ${userId}`),
      db.run(sql`update portfolio_pages set taken_down_at = null, updated_at = ${ctx.now} where user_id = ${userId}`),
      auditStmt(db, ctx, 'portfolio.allow', { type: 'user', id: userId }),
    ]);
    if (done) return true;
    const [still] = await selectBatch(db, [sql`select 1 as x from portfolio_pages where user_id = ${userId}`]);
    if (!still?.[0]) throw gone();
    return RETRY;
  });
}

/** Mark every open report of the page as looked at. */
export async function dismissPortfolioReports(db: Db, ctx: AuditCtx, userId: string): Promise<void> {
  await optimistic(async () => {
    const done = await runAtomic(db, [
      guardExists(db, sql`select 1 from portfolio_pages where user_id = ${userId}`),
      db.run(sql`update portfolio_reports set dismissed_at = ${ctx.now} where user_id = ${userId} and dismissed_at is null`),
      auditStmt(db, ctx, 'portfolio.reports_dismissed', { type: 'user', id: userId }),
    ]);
    if (done) return true;
    const [still] = await selectBatch(db, [sql`select 1 as x from portfolio_pages where user_id = ${userId}`]);
    if (!still?.[0]) throw gone();
    return RETRY;
  });
}
