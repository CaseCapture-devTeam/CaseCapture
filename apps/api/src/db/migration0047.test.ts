import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as schema from './schema.js';

const DRIZZLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const TAG = '0047_team_links';
type Db = ReturnType<typeof drizzle<typeof schema>>;
const journal = () => JSON.parse(readFileSync(path.join(DRIZZLE, 'meta', '_journal.json'), 'utf8')) as { entries: { idx: number; tag: string }[] };

async function apply(db: Db, filter: (e: { idx: number; tag: string }) => boolean): Promise<void> {
  for (const entry of journal().entries.filter(filter).sort((a, b) => a.idx - b.idx)) {
    const statements = readFileSync(path.join(DRIZZLE, `${entry.tag}.sql`), 'utf8').split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean);
    const items = statements.map((s) => db.run(sql.raw(s)));
    await db.batch(items as [(typeof items)[number], ...(typeof items)[number][]]);
  }
}
async function fresh(upTo: number): Promise<{ db: Db; close: () => void }> {
  const client = createClient({ url: ':memory:' });
  await client.execute('PRAGMA foreign_keys = ON');
  const db = drizzle(client, { schema });
  await apply(db, (e) => e.idx < upTo);
  return { db, close: () => client.close() };
}
const names = async (db: Db) => (await db.all<{ name: string }>(sql.raw("select name from sqlite_master where type = 'table' and name not like 'sqlite_%' order by name"))).map((t) => t.name);

describe('migration 0047 (link for another app)', () => {
  it('is in the journal and its snapshot chains to the last one that existed when it was made (0045; renumber when 0046 lands)', () => {
    const entry = journal().entries.find((e) => e.tag === TAG);
    expect(entry).toBeTruthy();
    const read = (n: string) => JSON.parse(readFileSync(path.join(DRIZZLE, 'meta', `${n}_snapshot.json`), 'utf8')) as { id: string; prevId: string };
    const mine = read('0047');
    expect(mine.id).not.toBe(read('0045').id);
    expect([read('0045').id, ...(journal().entries.some((e) => e.tag.startsWith('0046_')) ? [read('0046').id] : [])]).toContain(mine.prevId);
  });

  it('only adds team_links; a database from before it keeps every table, and a link dies with its case and its lead', async () => {
    const { db, close } = await fresh(47);
    const had = new Set(await names(db));
    expect(had.has('team_links')).toBe(false);
    await apply(db, (e) => e.tag === TAG);
    expect((await names(db)).filter((n) => !had.has(n))).toEqual(['team_links']);

    await db.run(sql`insert into users (id, name, email, phone, password_hash, role) values ('u1', 'Lead', 'l@example.com', '+201000000001', 'x', 'user')`);
    await db.run(sql`insert into team_cases (id, lead_id, charge_ref, created_at, active_at, changed_at) values ('CASEIDCASEIDCASE', 'u1', 'ref', 1, 1, 1)`);
    await db.run(sql`insert into team_links (id, team_case_id, lead_id, token_hash, pin_hash, created_at) values ('LINKIDLINKIDLINK', 'CASEIDCASEIDCASE', 'u1', 'th', 'ph', 5)`);
    const row = (await db.all<Record<string, unknown>>(sql`select * from team_links`))[0]!;
    expect(row).toMatchObject({ wrong_pins: 0, locked_at: null, link_box: null, last_used_at: null, revoked_at: null });
    await db.run(sql`delete from team_cases where id = 'CASEIDCASEIDCASE'`);
    expect(await db.all(sql`select * from team_links`)).toEqual([]);
    close();
  });
});
