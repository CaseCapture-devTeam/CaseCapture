import { sql } from 'drizzle-orm';
import { MESSAGING_SETTINGS_KEY } from '@casecapture/shared';
import { guard, optimistic, queryRows, RETRY, runAtomic, type BatchItem } from '../db/atomic.js';
import type { Db } from '../db/client.js';
import { setSettingStmt } from './settings.js';

export function messagingRowObject(raw: unknown): Record<string, unknown> {
  let value: unknown = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      value = undefined;
    }
  }
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? { ...(value as Record<string, unknown>) } : {};
}

export async function writeMessagingRow(
  db: Db,
  now: number,
  build: (current: Record<string, unknown>) => { next: Record<string, unknown>; audit: BatchItem<'sqlite'> },
): Promise<void> {
  await optimistic(async () => {
    const rows = await queryRows<{ value: string }>(db, sql`select value from app_settings where key = ${MESSAGING_SETTINGS_KEY}`);
    const text = rows[0]?.value ?? null;
    const { next, audit } = build(messagingRowObject(text));
    const done = await runAtomic(db, [guard(db, sql`(select value from app_settings where key = ${MESSAGING_SETTINGS_KEY}) is ${text}`), setSettingStmt(db, MESSAGING_SETTINGS_KEY, next, now), audit]);
    return done ? true : RETRY;
  });
}
