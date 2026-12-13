import { and, eq } from 'drizzle-orm';
import type { PaymentsSettings, SettingsGroup } from '@casecapture/shared';
import type { AppDeps } from '../ports.js';
import { optimistic, RETRY, runAtomic, type BatchItem } from '../db/atomic.js';
import { files } from '../db/schema.js';
import { auditStmt, type AuditCtx } from './audit.js';
import { auditSnapshot, getSettingsGroup, prepareSettingsWrite } from './consoleSettings.js';

/** Extra statements that must succeed or fail WITH a write: guards run before it, items after it, all in the same batch (a scheduled price change marks itself applied this way). */
export interface AlsoInBatch {
  guards: BatchItem<'sqlite'>[];
  items: BatchItem<'sqlite'>[];
}

/**
 * Save one settings group and record before -> after in the audit log, as one atomic batch.
 * If the payments QR image was removed or replaced by another one, the old file is deleted too.
 */
export async function updateSettingsGroup(deps: Pick<AppDeps, 'db' | 'storage'>, ctx: AuditCtx, group: SettingsGroup, input: unknown, also?: AlsoInBatch): Promise<unknown> {
  const { db, storage } = deps;
  const { value, oldKey } = await optimistic(async () => {
    // Order matters: the guards inside `prepare` capture the stored values first, then `before` is read.
    const { value: written, statements } = await prepareSettingsWrite(db, group, input, ctx.now);
    const before = await getSettingsGroup(db, group);
    const items: BatchItem<'sqlite'>[] = [...(also?.guards ?? []), ...statements];

    let oldKey: string | null = null;
    if (group === 'payments') {
      const oldId = (before as PaymentsSettings).instapay.qrFileId;
      if (oldId && oldId !== (written as PaymentsSettings).instapay.qrFileId) {
        const [old] = await db.select({ key: files.storageKey }).from(files).where(and(eq(files.id, oldId), eq(files.purpose, 'qr'))).limit(1);
        if (old) {
          oldKey = old.key;
          items.push(db.delete(files).where(and(eq(files.id, oldId), eq(files.purpose, 'qr'))));
        }
      }
    }
    items.push(auditStmt(db, ctx, 'settings.update', { type: 'settings', id: group }, await auditSnapshot(group, before), await auditSnapshot(group, written)));
    items.push(...(also?.items ?? []));
    const done = await runAtomic(db, items);
    return done ? { value: written, oldKey } : RETRY;
  });
  if (oldKey) await storage.delete(oldKey).catch((err) => console.error('Could not delete the old QR file', err));
  return value;
}
