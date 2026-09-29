import { and, eq } from 'drizzle-orm';
import type { PaymentsSettings, SettingsGroup } from '@casecapture/shared';
import type { AppDeps } from '../app.js';
import { runTx } from '../db/tx.js';
import { files } from '../db/schema.js';
import { audit, type AuditCtx } from './audit.js';
import { auditSnapshot, getSettingsGroup, writeSettingsGroup } from './consoleSettings.js';

/**
 * Save one settings group and record before -> after in the audit log, in one transaction.
 * If the payments QR image was removed or replaced by another one, the old file is deleted too.
 */
export async function updateSettingsGroup(deps: Pick<AppDeps, 'db' | 'storage'>, ctx: AuditCtx, group: SettingsGroup, input: unknown): Promise<unknown> {
  const { db, storage } = deps;
  const { value, oldKey } = await runTx(db, async (tx) => {
    const before = await getSettingsGroup(tx, group);
    const written = await writeSettingsGroup(tx, group, input, ctx.now);

    let oldKey: string | null = null;
    if (group === 'payments') {
      const oldId = (before as PaymentsSettings).instapay.qrFileId;
      if (oldId && oldId !== (written as PaymentsSettings).instapay.qrFileId) {
        const [old] = await tx.delete(files).where(and(eq(files.id, oldId), eq(files.purpose, 'qr'))).returning({ key: files.storageKey });
        oldKey = old?.key ?? null;
      }
    }
    await audit(tx, ctx, 'settings.update', { type: 'settings', id: group }, await auditSnapshot(group, before), await auditSnapshot(group, written));
    return { value: written, oldKey };
  });
  if (oldKey) await storage.delete(oldKey).catch((err) => console.error('Could not delete the old QR file', err));
  return value;
}
