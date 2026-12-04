import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as schema from './schema.js';

const DRIZZLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const TAG = '0059_share_signup_reward';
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

describe('migration 0059 (share signup rewards: referral_rewards gains source, defaulting to invite)', () => {
  it('is in the journal as idx 59 after 0058, its snapshot chains to the 0058 snapshot, and referral_rewards gains source', () => {
    const entries = journal().entries;
    const i = entries.findIndex((e) => e.tag === TAG);
    expect(entries[i]).toMatchObject({ idx: 59, tag: TAG });
    expect(entries[i - 1]!.tag).toBe('0058_sorter_extras');
    expect(entries[i]!.when).toBeGreaterThan(entries[i - 1]!.when);
    const read = (n: string) => JSON.parse(readFileSync(path.join(DRIZZLE, 'meta', `${n}_snapshot.json`), 'utf8')) as { id: string; prevId: string; tables: Record<string, { columns: Record<string, unknown> }> };
    expect(read('0059').prevId).toBe(read('0058').id);
    expect(read('0059').id).not.toBe(read('0058').id);
    expect(read('0059').tables['referral_rewards']!.columns).toHaveProperty('source');
    expect(read('0058').tables['referral_rewards']!.columns).not.toHaveProperty('source');
  });

  it('back-fills every existing reward as an invite reward and keeps the default on new rows', async () => {
    const { db, close } = await fresh(58);
    try {
      await db.run(sql.raw(`insert into users (id, name, email, phone, password_hash, role) values ('u1', 'Dr u1', 'u1@example.com', '+201000000001', 'x', 'user')`));
      await db.run(sql.raw(`insert into users (id, name, email, phone, password_hash, role) values ('u2', 'Dr u2', 'u2@example.com', '+201000000002', 'x', 'user')`));
      await db.run(sql.raw(`insert into referral_rewards (id, inviter_id, invitee_id, inviter_amount, invitee_amount, created_at) values ('r1', 'u1', 'u2', 5, 5, 1)`));
      for (const s of readFileSync(path.join(DRIZZLE, `${TAG}.sql`), 'utf8').split('--> statement-breakpoint').map((x) => x.trim()).filter(Boolean)) await db.run(sql.raw(s));
      const [old] = await db.all<{ source: string }>(sql.raw(`select source from referral_rewards where id = 'r1'`));
      expect(old).toEqual({ source: 'invite' });
      await db.run(sql.raw(`insert into referral_rewards (id, inviter_id, invitee_id, inviter_amount, invitee_amount, created_at) values ('r2', 'u1', 'u2', 5, 5, 1)`))
        .then(() => expect.unreachable('one reward per invitee, ever'))
        .catch((e: unknown) => expect(String(e)).toMatch(/Failed query/i));
      await db.run(sql.raw(`insert into referral_rewards (id, inviter_id, invitee_id, inviter_amount, invitee_amount, created_at, source) values ('r3', 'u2', 'u1', 5, 5, 2, 'share')`));
      const [share] = await db.all<{ source: string }>(sql.raw(`select source from referral_rewards where id = 'r3'`));
      expect(share).toEqual({ source: 'share' });
    } finally {
      close();
    }
  });
});
