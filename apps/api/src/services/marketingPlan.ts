import { sql } from 'drizzle-orm';
import type { MarketingSettingsPut, MarketingTaskState } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { queryRows, runAtomic } from '../db/atomic.js';
import { num } from '../db/sql.js';
import { auditStmt, type AuditCtx } from './audit.js';

/** The owner's ticks on the growth plan and his two Marketing settings. Both are PER OWNER; every change is ONE guarded batch with its audit line. */

export async function setTask(db: Db, ctx: AuditCtx, ownerId: string, taskId: string, done: boolean): Promise<MarketingTaskState> {
  const [before] = await queryRows<{ done_at: number }>(db, sql`select done_at from marketing_tasks where owner_id = ${ownerId} and task_id = ${taskId}`);
  // Ticking an already ticked task keeps the first time; un-ticking something not ticked changes nothing (and writes no audit line).
  if (done === !!before) return { id: taskId, doneAt: before ? new Date(num(before.done_at)).toISOString() : null };
  await runAtomic(db, [
    done
      ? db.run(sql`insert into marketing_tasks (owner_id, task_id, done_at) values (${ownerId}, ${taskId}, ${ctx.now}) on conflict (owner_id, task_id) do nothing`)
      : db.run(sql`delete from marketing_tasks where owner_id = ${ownerId} and task_id = ${taskId}`),
    auditStmt(db, ctx, 'marketing.task.set', { type: 'marketing_task', id: taskId }, { done: !!before }, { done }),
  ]);
  return { id: taskId, doneAt: done ? new Date(ctx.now).toISOString() : null };
}

export async function getMarketingSettings(db: Db, ownerId: string): Promise<MarketingSettingsPut> {
  const [row] = await queryRows<{ beta_start: string | null; weekly_export_target: number | null }>(db, sql`select beta_start, weekly_export_target from marketing_settings where owner_id = ${ownerId}`);
  return { betaStart: row?.beta_start ?? null, weeklyExportTarget: row?.weekly_export_target == null ? null : num(row.weekly_export_target) };
}

export async function putMarketingSettings(db: Db, ctx: AuditCtx, ownerId: string, input: MarketingSettingsPut): Promise<MarketingSettingsPut> {
  const before = await getMarketingSettings(db, ownerId);
  await runAtomic(db, [
    db.run(
      sql`insert into marketing_settings (owner_id, beta_start, weekly_export_target, updated_at) values (${ownerId}, ${input.betaStart}, ${input.weeklyExportTarget}, ${ctx.now})
          on conflict (owner_id) do update set beta_start = excluded.beta_start, weekly_export_target = excluded.weekly_export_target, updated_at = excluded.updated_at`,
    ),
    auditStmt(db, ctx, 'marketing.settings.set', { type: 'marketing_settings', id: ownerId }, before, input),
  ]);
  return getMarketingSettings(db, ownerId);
}
