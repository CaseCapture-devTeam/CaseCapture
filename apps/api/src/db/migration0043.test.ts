import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as schema from './schema.js';

const DRIZZLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const TAG = '0043_case_video_clean';

type Db = ReturnType<typeof drizzle<typeof schema>>;
type Entry = { idx: number; tag: string };

const journal = () => JSON.parse(readFileSync(path.join(DRIZZLE, 'meta', '_journal.json'), 'utf8')) as { entries: Entry[] };
const idxOf = (tag: string) => journal().entries.find((e) => e.tag === tag)!.idx;

async function apply(db: Db, filter: (entry: Entry) => boolean): Promise<void> {
  for (const entry of journal().entries.filter(filter).sort((a, b) => a.idx - b.idx)) {
    const statements = readFileSync(path.join(DRIZZLE, `${entry.tag}.sql`), 'utf8')
      .split('--> statement-breakpoint')
      .map((part) => part.trim())
      .filter(Boolean);
    const items = statements.map((statement) => db.run(sql.raw(statement)));
    await db.batch(items as [(typeof items)[number], ...(typeof items)[number][]]);
  }
}

/** A database with every migration BEFORE the clean video one, or up to and including it. */
async function fresh(which: 'before' | 'after'): Promise<{ db: Db; close: () => void }> {
  const client = createClient({ url: ':memory:' });
  await client.execute('PRAGMA foreign_keys = ON');
  const db = drizzle(client, { schema });
  const at = idxOf(TAG);
  await apply(db, (e) => (which === 'before' ? e.idx < at : e.idx <= at));
  return { db, close: () => client.close() };
}

const addUser = (db: Db, id: string) =>
  db.run(sql`insert into users (id, name, email, phone, password_hash, role) values (${id}, 'Dr ' || ${id}, ${id + '@example.com'}, ${'+2010000' + [...id].map((ch) => ch.charCodeAt(0)).join('')}, 'x', 'user')`);
const addCharge = (db: Db, id: string, userId: string, caseUuid: string, kind: string, source: string, cycle = 1) =>
  db.run(sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, counted_at, cycle, kind) values (${id}, ${userId}, ${caseUuid}, ${'e-' + id}, ${source}, 6000, ${cycle}, ${kind})`);

describe('migration 0043 (the clean video charge)', () => {
  it('is the last entry of the journal and comes right after the case video migration (0042)', () => {
    const entries = journal().entries;
    expect(entries.find((e) => e.tag === '0040_portfolio')).toBeTruthy();
    expect(entries.find((e) => e.tag === '0042_case_video')).toBeTruthy();
    expect(entries[entries.length - 1]).toMatchObject({ idx: 43, tag: TAG });
  });

  it('keeps every existing charge unchanged (every column, every kind and source), and both indexes', async () => {
    const { db, close } = await fresh('before');
    await addUser(db, 'u1');
    await db.run(sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, period_start, counted_at, overage, cycle, reason, charged, event_at) values ('q1', 'u1', 'case-a', 'e-q1', 'trial', 123, 5000, 0, 1, 'first', 0, 4000)`);
    await db.run(sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, counted_at, overage, cycle, reason, charged, event_at) values ('q2', 'u1', 'case-a', 'e-q2', 'wallet', 5000, 1, 2, 'window_expired', 1000, 4000)`);
    await addCharge(db, 'q3', 'u1', 'case-a', 'patient_page', 'free_page');
    await addCharge(db, 'q4', 'u1', 'legacy:pg1', 'patient_page', 'grandfathered');
    await addCharge(db, 'q5', 'u1', 'case-a', 'team_case', 'free_team');
    await addCharge(db, 'q6', 'u1', 'case-a', 'video', 'free_video');
    await apply(db, (e) => e.tag === TAG);
    expect(await db.all(sql`select id, user_id, case_uuid, event_id, source, period_start, counted_at, overage, cycle, reason, charged, event_at, kind from quota_ledger order by id`)).toEqual([
      { id: 'q1', user_id: 'u1', case_uuid: 'case-a', event_id: 'e-q1', source: 'trial', period_start: 123, counted_at: 5000, overage: 0, cycle: 1, reason: 'first', charged: 0, event_at: 4000, kind: 'export' },
      { id: 'q2', user_id: 'u1', case_uuid: 'case-a', event_id: 'e-q2', source: 'wallet', period_start: null, counted_at: 5000, overage: 1, cycle: 2, reason: 'window_expired', charged: 1000, event_at: 4000, kind: 'export' },
      { id: 'q3', user_id: 'u1', case_uuid: 'case-a', event_id: 'e-q3', source: 'free_page', period_start: null, counted_at: 6000, overage: 0, cycle: 1, reason: null, charged: 0, event_at: null, kind: 'patient_page' },
      { id: 'q4', user_id: 'u1', case_uuid: 'legacy:pg1', event_id: 'e-q4', source: 'grandfathered', period_start: null, counted_at: 6000, overage: 0, cycle: 1, reason: null, charged: 0, event_at: null, kind: 'patient_page' },
      { id: 'q5', user_id: 'u1', case_uuid: 'case-a', event_id: 'e-q5', source: 'free_team', period_start: null, counted_at: 6000, overage: 0, cycle: 1, reason: null, charged: 0, event_at: null, kind: 'team_case' },
      { id: 'q6', user_id: 'u1', case_uuid: 'case-a', event_id: 'e-q6', source: 'free_video', period_start: null, counted_at: 6000, overage: 0, cycle: 1, reason: null, charged: 0, event_at: null, kind: 'video' },
    ]);
    const names = (await db.all<{ name: string }>(sql`select name from pragma_index_list('quota_ledger')`)).map((i) => i.name);
    expect(names).toContain('quota_ledger_user_case_kind_cycle_unique');
    expect(names).toContain('quota_ledger_user_counted_idx');
    expect(await db.all(sql`select name, "unique" as u from pragma_index_list('quota_ledger') where name = 'quota_ledger_user_case_kind_cycle_unique'`)).toEqual([{ name: 'quota_ledger_user_case_kind_cycle_unique', u: 1 }]);
    close();
  });

  it('refuses a video_clean row BEFORE the migration (that is what it widens) and accepts it after, still refusing unknown words', async () => {
    const before = await fresh('before');
    await addUser(before.db, 'u1');
    await expect(addCharge(before.db, 'v0', 'u1', 'c1', 'video_clean', 'plan')).rejects.toThrow();
    await addCharge(before.db, 'v00', 'u1', 'c1', 'video', 'free_video');
    before.close();

    const { db, close } = await fresh('after');
    await addUser(db, 'u1');
    for (const [i, source] of ['trial', 'plan', 'bonus', 'wallet'].entries()) await addCharge(db, 'v-' + source, 'u1', 'c-' + i, 'video_clean', source);
    await expect(addCharge(db, 'x1', 'u1', 'c9', 'video_clean', 'made_up')).rejects.toThrow();
    await expect(addCharge(db, 'x2', 'u1', 'c9', 'video_cleans', 'plan')).rejects.toThrow();
    await expect(addCharge(db, 'x3', 'u1', 'c9', 'made_up', 'plan')).rejects.toThrow();
    // The old words still go with the old kinds.
    await addCharge(db, 'o1', 'u1', 'c1', 'video', 'free_video');
    await addCharge(db, 'o2', 'u1', 'c1', 'patient_page', 'free_page');
    await addCharge(db, 'o3', 'u1', 'c1', 'team_case', 'free_team');
    await addCharge(db, 'o4', 'u1', 'c1', 'export', 'plan');
    close();
  });

  it('one case holds its export, page, team, video AND clean video charge; a duplicate of any is refused; another cycle of the export is fine', async () => {
    const { db, close } = await fresh('after');
    await addUser(db, 'u1');
    await addCharge(db, 'q1', 'u1', 'case-a', 'export', 'plan');
    await addCharge(db, 'q2', 'u1', 'case-a', 'patient_page', 'plan');
    await addCharge(db, 'q3', 'u1', 'case-a', 'team_case', 'plan');
    await addCharge(db, 'q4', 'u1', 'case-a', 'video', 'free_video');
    await addCharge(db, 'q4b', 'u1', 'case-a', 'video_clean', 'plan');
    await expect(addCharge(db, 'q4c', 'u1', 'case-a', 'video_clean', 'wallet')).rejects.toThrow();
    await expect(addCharge(db, 'q5', 'u1', 'case-a', 'video', 'wallet')).rejects.toThrow();
    await expect(addCharge(db, 'q6', 'u1', 'case-a', 'export', 'wallet')).rejects.toThrow();
    await addCharge(db, 'q7', 'u1', 'case-a', 'export', 'plan', 2);
    await addUser(db, 'u2');
    await addCharge(db, 'q8', 'u2', 'case-a', 'video_clean', 'plan');
    close();
  });

  it('is safe for the older Worker: its insert statements and conflict target still work, a row omitting kind is an export, cycle and reason rules are unchanged', async () => {
    const { db, close } = await fresh('after');
    await addUser(db, 'u1');
    const old = (id: string, caseUuid: string, cycle: number, reason: string) =>
      db.run(sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, period_start, counted_at, overage, cycle, reason, charged, event_at) values (${id}, 'u1', ${caseUuid}, ${'e-' + id}, 'plan', null, 1, 0, ${cycle}, ${reason}, 0, 1)
        on conflict (user_id, case_uuid, kind, cycle) do nothing`);
    await old('a1', 'case-a', 1, 'first');
    await old('a2', 'case-a', 1, 'first'); // the retry writes nothing
    await old('a3', 'case-a', 2, 'window_expired');
    expect(await db.all(sql`select id, kind, cycle from quota_ledger order by id`)).toEqual([
      { id: 'a1', kind: 'export', cycle: 1 },
      { id: 'a3', kind: 'export', cycle: 2 },
    ]);
    await expect(db.run(sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, counted_at, cycle) values ('z1', 'u1', 'c', 'e', 'plan', 1, 0)`)).rejects.toThrow();
    await expect(db.run(sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, counted_at, reason) values ('z2', 'u1', 'c', 'e', 'plan', 1, 'made_up')`)).rejects.toThrow();
    await expect(db.run(sql`insert into quota_ledger (id, user_id, case_uuid, event_id, source, counted_at, charged) values ('z3', 'u1', 'c', 'e', 'plan', 1, -1)`)).rejects.toThrow();
    close();
  });

  it('a dentist keeps no charge after the account is deleted', async () => {
    const { db, close } = await fresh('after');
    await addUser(db, 'u1');
    await addCharge(db, 'q1', 'u1', 'case-a', 'export', 'plan');
    await addCharge(db, 'q2', 'u1', 'case-a', 'video_clean', 'plan');
    await db.run(sql`delete from users where id = 'u1'`);
    expect(await db.all(sql`select id from quota_ledger`)).toEqual([]);
    close();
  });
});
