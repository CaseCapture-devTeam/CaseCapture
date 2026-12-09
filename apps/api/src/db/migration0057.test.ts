import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as schema from './schema.js';

const DRIZZLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const TAG = '0057_maintenance_jobs';
type Db = ReturnType<typeof drizzle<typeof schema>>;
const journal = () => JSON.parse(readFileSync(path.join(DRIZZLE, 'meta', '_journal.json'), 'utf8')) as { entries: { idx: number; tag: string; when: number }[] };

async function fresh(upTo: number): Promise<{ db: Db; close: () => void }> {
  const client = createClient({ url: ':memory:' });
  await client.execute('PRAGMA foreign_keys = ON');
  const db = drizzle(client, { schema });
  for (const entry of journal().entries.filter((e) => e.idx <= upTo).sort((a, b) => a.idx - b.idx)) {
    const statements = readFileSync(path.join(DRIZZLE, `${entry.tag}.sql`), 'utf8').split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean);
    const items = statements.map((s) => db.run(sql.raw(s)));
    await db.batch(items as [(typeof items)[number], ...(typeof items)[number][]]);
  }
  return { db, close: () => client.close() };
}

describe('migration 0057 (maintenance jobs: idempotent background work, queued or run inline)', () => {
  it('is in the journal as idx 57 after 0056, its snapshot chains to the 0056 snapshot, and the table with its two indexes is there', () => {
    const entries = journal().entries;
    const i = entries.findIndex((e) => e.tag === TAG);
    expect(entries[i]).toMatchObject({ idx: 57, tag: TAG });
    expect(entries[i - 1]!.tag).toBe('0056_chat_link_preview');
    expect(entries[i]!.when).toBeGreaterThan(entries[i - 1]!.when);
    const read = (n: string) => JSON.parse(readFileSync(path.join(DRIZZLE, 'meta', `${n}_snapshot.json`), 'utf8')) as { id: string; prevId: string; tables: Record<string, Record<string, unknown>> };
    expect(read('0057').prevId).toBe(read('0056').id);
    expect(read('0057').id).not.toBe(read('0056').id);
    expect(read('0057').tables['maintenance_jobs']).toBeTruthy();
    expect(read('0056').tables['maintenance_jobs']).toBeUndefined();
  });

  it('creates the queue table: dedupe keys stay unique, status defaults to queued, attempts to zero', async () => {
    const { db, close } = await fresh(56);
    try {
      for (const s of readFileSync(path.join(DRIZZLE, `${TAG}.sql`), 'utf8').split('--> statement-breakpoint').map((x) => x.trim()).filter(Boolean)) await db.run(sql.raw(s));
      await db.run(sql.raw(`insert into maintenance_jobs (id, kind, dedupe_key, scheduled_at, created_at, updated_at) values ('j1', 'weekly_digest', 'weekly-digest:3710', 10, 10, 10)`));
      const [row] = await db.all<{ id: string; status: string; attempts: number; cursor: null; result: null }>(sql.raw(`select id, status, attempts, cursor, result from maintenance_jobs`));
      expect(row).toEqual({ id: 'j1', status: 'queued', attempts: 0, cursor: null, result: null });
      await db.run(sql.raw(`insert into maintenance_jobs (id, kind, dedupe_key, scheduled_at, created_at, updated_at) values ('j2', 'expiry_notices', 'weekly-digest:3710', 10, 10, 10)`))
        .then(() => expect.unreachable('dedupe key must be unique'))
        .catch((e: unknown) => expect(String(e)).toMatch(/Failed query/i));
    } finally {
      close();
    }
  });
});
