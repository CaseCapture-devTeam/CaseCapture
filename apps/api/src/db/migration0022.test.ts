import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as schema from './schema.js';

const DRIZZLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const TAG = '0022_patient_page_charge';

type Db = ReturnType<typeof drizzle<typeof schema>>;

const journal = () => JSON.parse(readFileSync(path.join(DRIZZLE, 'meta', '_journal.json'), 'utf8')) as { entries: { idx: number; tag: string }[] };

async function apply(db: Db, filter: (entry: { idx: number; tag: string }) => boolean): Promise<void> {
  for (const entry of journal().entries.filter(filter).sort((a, b) => a.idx - b.idx)) {
    const statements = readFileSync(path.join(DRIZZLE, `${entry.tag}.sql`), 'utf8')
      .split('--> statement-breakpoint')
      .map((part) => part.trim())
      .filter(Boolean);
    const items = statements.map((statement) => db.run(sql.raw(statement)));
    await db.batch(items as [(typeof items)[number], ...(typeof items)[number][]]);
  }
}

async function freshAtVersion(maxIdxExclusive: number): Promise<{ db: Db; close: () => void }> {
  const client = createClient({ url: ':memory:' });
  await client.execute('PRAGMA foreign_keys = ON');
  const db = drizzle(client, { schema });
  await apply(db, (e) => e.idx < maxIdxExclusive);
  return { db, close: () => client.close() };
}

const addUser = (db: Db, id: string) =>
  db.run(sql`insert into users (id, name, email, phone, password_hash, role) values (${id}, 'Dr ' || ${id}, ${id + '@example.com'}, ${'+2010000' + [...id].map((ch) => ch.charCodeAt(0)).join('')}, 'x', 'user')`);
const addExport = (db: Db, id: string, userId: string, caseUuid: string, cycle = 1, source = 'plan') =>
  db.run(
    sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, counted_at, overage, cycle, reason, charged, event_at) values (${id}, ${userId}, ${caseUuid}, ${'e-' + id}, ${source}, 5000, 0, ${cycle}, ${cycle === 1 ? 'first' : 'window_expired'}, 0, 4000)`,
  );
const addPageCharge = (db: Db, id: string, userId: string, caseUuid: string, source = 'plan', cycle = 1) =>
  db.run(sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, counted_at, cycle, kind) values (${id}, ${userId}, ${caseUuid}, ${'e-' + id}, ${source}, 6000, ${cycle}, 'patient_page')`);

describe('migration 0022 (the patient page charge)', () => {
  it('comes right after the stage-specialist migration (0021)', () => {
    expect(journal().entries[21]).toMatchObject({ idx: 21, tag: '0021_stage_specialist_notice' });
    expect(journal().entries[22]).toMatchObject({ idx: 22, tag: TAG });
  });

  it('keeps every existing charge unchanged (all become exports), and both indexes', async () => {
    const { db, close } = await freshAtVersion(22);
    await addUser(db, 'u1');
    await addExport(db, 'q1', 'u1', 'case-a', 1, 'trial');
    await addExport(db, 'q2', 'u1', 'case-a', 2, 'wallet');
    await db.run(sql`update quota_ledger set charged = 1000 where id = 'q2'`);
    await db.run(sql`update quota_ledger set period_start = 123 where id = 'q1'`);
    await apply(db, (e) => e.tag === TAG);
    expect(await db.all(sql`select id, user_id, case_uuid, event_id, source, period_start, counted_at, overage, cycle, reason, charged, event_at, kind from quota_ledger order by id`)).toEqual([
      { id: 'q1', user_id: 'u1', case_uuid: 'case-a', event_id: 'e-q1', source: 'trial', period_start: 123, counted_at: 5000, overage: 0, cycle: 1, reason: 'first', charged: 0, event_at: 4000, kind: 'export' },
      { id: 'q2', user_id: 'u1', case_uuid: 'case-a', event_id: 'e-q2', source: 'wallet', period_start: null, counted_at: 5000, overage: 0, cycle: 2, reason: 'window_expired', charged: 1000, event_at: 4000, kind: 'export' },
    ]);
    const names = (await db.all<{ name: string }>(sql`select name from pragma_index_list('quota_ledger')`)).map((i) => i.name);
    expect(names).toContain('quota_ledger_user_case_kind_cycle_unique');
    expect(names).toContain('quota_ledger_user_counted_idx');
    expect(names).not.toContain('quota_ledger_user_case_cycle_unique');
    close();
  });

  it('one case can hold its export charge AND its page charge; a duplicate of either is refused', async () => {
    const { db, close } = await freshAtVersion(23);
    await addUser(db, 'u1');
    await addExport(db, 'q1', 'u1', 'case-a');
    await addPageCharge(db, 'p1', 'u1', 'case-a');
    await expect(addExport(db, 'q2', 'u1', 'case-a')).rejects.toThrow();
    await expect(addPageCharge(db, 'p2', 'u1', 'case-a', 'wallet')).rejects.toThrow();
    // Another export cycle of the same case is still fine, another dentist's case with the same id too.
    await addExport(db, 'q3', 'u1', 'case-a', 2);
    await addUser(db, 'u2');
    await addPageCharge(db, 'p3', 'u2', 'case-a');
    close();
  });

  it('accepts the new sources, still refuses an unknown source or kind, and a row that omits kind is an export', async () => {
    const { db, close } = await freshAtVersion(23);
    await addUser(db, 'u1');
    await addPageCharge(db, 'p1', 'u1', 'c1', 'free_page');
    await addPageCharge(db, 'p2', 'u1', 'c2', 'grandfathered');
    await expect(addPageCharge(db, 'p3', 'u1', 'c3', 'made_up')).rejects.toThrow();
    await expect(db.run(sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, counted_at, kind) values ('x', 'u1', 'c4', 'e', 'plan', 1, 'made_up')`)).rejects.toThrow();
    await db.run(sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, counted_at) values ('y', 'u1', 'c5', 'e5', 'plan', 1)`);
    expect(await db.all(sql`select kind from quota_ledger where id = 'y'`)).toEqual([{ kind: 'export' }]);
    close();
  });

  it("a dentist's charges still go with the account", async () => {
    const { db, close } = await freshAtVersion(23);
    await addUser(db, 'u1');
    await addExport(db, 'q1', 'u1', 'case-a');
    await addPageCharge(db, 'p1', 'u1', 'case-a');
    await db.run(sql`delete from users where id = 'u1'`);
    expect(await db.all(sql`select id from quota_ledger`)).toEqual([]);
    close();
  });

  it('writes one grandfathered token per patient page that exists (live or stopped), none for a dentist without a page, and nothing else', async () => {
    const { db, close } = await freshAtVersion(22);
    await addUser(db, 'u1');
    await addUser(db, 'u2');
    await db.run(sql`insert into patient_pages (id, user_id, storage_key, size, created_at, updated_at) values ('pg1', 'u1', 'k1', 10, 1000, 1000)`);
    await db.run(sql`insert into patient_pages (id, user_id, storage_key, size, created_at, updated_at, revoked_at) values ('pg2', 'u1', 'k2', 10, 1000, 1000, 2000)`);
    await apply(db, (e) => e.tag === TAG);
    const rows = await db.all<{ user_id: string; case_uuid: string; source: string; kind: string; cycle: number; charged: number; overage: number }>(
      sql`select user_id, case_uuid, source, kind, cycle, charged, overage from quota_ledger order by case_uuid`,
    );
    expect(rows).toEqual([
      { user_id: 'u1', case_uuid: 'legacy:pg1', source: 'grandfathered', kind: 'patient_page', cycle: 1, charged: 0, overage: 0 },
      { user_id: 'u1', case_uuid: 'legacy:pg2', source: 'grandfathered', kind: 'patient_page', cycle: 1, charged: 0, overage: 0 },
    ]);
    // The tokens cost nothing and touch no wallet.
    expect(await db.all(sql`select count(*) as n from wallet_ledger`)).toEqual([{ n: 0 }]);
    close();
  });
});
