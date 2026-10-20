import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as schema from './schema.js';
import { errorText } from './atomic.js';

const DRIZZLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const TAG = '0046_issues_reports';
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
const fails = async (p: PromiseLike<unknown>, re: RegExp) => {
  let text = '';
  try {
    await p;
  } catch (err) {
    text = errorText(err);
  }
  expect(text).toMatch(re);
};
const names = async (db: Db) => (await db.all<{ name: string }>(sql.raw("select name from sqlite_master where type = 'table' and name not like 'sqlite_%' order by name"))).map((t) => t.name);
const user = (id: string) => sql.raw(`insert into users (id, name, email, phone, password_hash, role) values ('${id}', 'Dr', '${id}@example.com', '+2010${id.padEnd(8, '0').slice(0, 8)}', 'x', 'user')`);
const reportSql = (id: string, userId: string) =>
  sql.raw(`insert into issue_reports (id, user_id, device_id, kind, signature, device_json, facts_json, occurred_at, created_at) values ('${id}', '${userId}', 'dev1', 'sync_slow', 'sync.slow.send', '{}', '{}', 1, 2)`);

describe('migration 0046 (issues: reports, groups, request tallies)', () => {
  it('is in the journal right after 0045, and its snapshot chains to the one before', () => {
    const entries = journal().entries;
    const i = entries.findIndex((e: { tag: string }) => e.tag === TAG);
    expect(entries[i]).toMatchObject({ idx: 46, tag: TAG });
    expect(entries[i - 1]).toMatchObject({ idx: 45 });
    const read = (n: string) => JSON.parse(readFileSync(path.join(DRIZZLE, 'meta', `${n}_snapshot.json`), 'utf8')) as { id: string; prevId: string };
    expect(read('0046').prevId).toBe(read('0045').id);
    expect(read('0046').id).not.toBe(read('0045').id);
  });

  it('only adds three tables and keeps every existing row', async () => {
    const { db, close } = await fresh(46);
    await db.run(user('u1'));
    await db.run(sql`insert into notifications (id, user_id, type, data, created_at) values ('n1', 'u1', 'shared_turn', '{}', 1)`);
    const had = new Set(await names(db));
    await apply(db, (e) => e.idx === 46);
    expect((await names(db)).filter((n) => !had.has(n))).toEqual(['issue_reports', 'issue_request_stats', 'issues']);
    expect(await db.all(sql`select id from notifications`)).toHaveLength(1);
    close();
  });

  it('issue_reports: network and device columns, checks on kind and form factor, gone with the account', async () => {
    const { db, close } = await fresh(47);
    await db.run(user('u1'));
    await db.run(reportSql('r1', 'u1'));
    await db.run(sql`update issue_reports set country = 'EG', asn = 36935, as_org = 'Vodafone Egypt', colo = 'CAI', http = 'h2', net_type = '4g', region = 'Cairo' where id = 'r1'`);
    const row = (await db.all<Record<string, unknown>>(sql`select * from issue_reports`))[0]!;
    expect(row).toMatchObject({ country: 'EG', asn: 36935, as_org: 'Vodafone Egypt', colo: 'CAI', http: 'h2', net_type: '4g', region: 'Cairo', form_factor: 'unknown' });
    await fails(db.run(sql`insert into issue_reports (id, user_id, device_id, kind, signature, device_json, facts_json, occurred_at, created_at) values ('r2', 'u1', 'd', 'made_up', 's', '{}', '{}', 1, 2)`), /CHECK/);
    await fails(db.run(sql`insert into issue_reports (id, user_id, device_id, kind, signature, form_factor, device_json, facts_json, occurred_at, created_at) values ('r3', 'u1', 'd', 'sync_slow', 's', 'toaster', '{}', '{}', 1, 2)`), /CHECK/);
    await fails(db.run(sql`insert into issue_reports (id, user_id, device_id, kind, signature, device_json, facts_json, occurred_at, created_at) values ('r4', 'nobody', 'd', 'sync_slow', 's', '{}', '{}', 1, 2)`), /FOREIGN KEY/);
    await fails(db.run(reportSql('r1', 'u1')), /UNIQUE|PRIMARY/);
    const indexes = (await db.all<{ name: string }>(sql.raw("select name from pragma_index_list('issue_reports')"))).map((i) => i.name).filter((n) => !n.startsWith('sqlite_'));
    expect(indexes.sort()).toEqual(['issue_reports_asn_idx', 'issue_reports_colo_idx', 'issue_reports_created_idx', 'issue_reports_device_idx', 'issue_reports_signature_idx', 'issue_reports_user_idx']);
    await db.run(sql`delete from users where id = 'u1'`);
    expect(await db.all(sql`select 1 from issue_reports`)).toHaveLength(0);
    close();
  });

  it('issues: one row per signature, status checked, defaults', async () => {
    const { db, close } = await fresh(47);
    await db.run(sql`insert into issues (signature, kind, first_seen, last_seen, updated_at) values ('sync.slow.send', 'sync_slow', 1, 2, 3)`);
    expect((await db.all<Record<string, unknown>>(sql`select * from issues`))[0]).toMatchObject({ status: 'new', count_reports: 0, count_users: 0, count_devices: 0, fixed_build: null, reopened_at: null });
    await fails(db.run(sql`insert into issues (signature, kind, first_seen, last_seen, updated_at) values ('sync.slow.send', 'sync_slow', 1, 2, 3)`), /UNIQUE|PRIMARY/);
    await fails(db.run(sql`update issues set status = 'solved'`), /CHECK/);
    await fails(db.run(sql`insert into issues (signature, kind, first_seen, last_seen, updated_at) values ('x.y.z', 'nothing', 1, 2, 3)`), /CHECK/);
    close();
  });

  it('issue_request_stats: one row per device, day and kind; kind checked; gone with the account', async () => {
    const { db, close } = await fresh(47);
    await db.run(user('u1'));
    const ins = (kind: string, day = '2026-10-19') =>
      db.run(sql.raw(`insert into issue_request_stats (device_id, day, kind, user_id, n, failed, slow, hist, codes, updated_at) values ('d1', '${day}', '${kind}', 'u1', 5, 1, 0, '[]', '{}', 1)`));
    await ins('upload');
    await ins('list');
    await ins('upload', '2026-10-20');
    await fails(ins('upload'), /UNIQUE|PRIMARY/);
    await fails(ins('lock'), /CHECK/);
    await db.run(sql`delete from users where id = 'u1'`);
    expect(await db.all(sql`select 1 from issue_request_stats`)).toHaveLength(0);
    close();
  });
});
