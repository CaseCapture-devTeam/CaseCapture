import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { isUniqueViolation } from './atomic.js';
import * as schema from './schema.js';

const DRIZZLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const TAG = '0030_patient_page_case';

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
const indexNames = async (db: Db, table: string) => (await db.all<{ name: string }>(sql.raw(`select name from pragma_index_list('${table}')`))).map((i) => i.name);

const addPage = (db: Db, id: string, userId: string, extra: { caseRef?: string | null; keyBox?: string | null } = {}) =>
  db.run(sql`insert into patient_pages (id, user_id, storage_key, size, created_at, updated_at, case_ref, key_box) values (${id}, ${userId}, ${'k-' + id}, 10, 1000, 1000, ${extra.caseRef ?? null}, ${extra.keyBox ?? null})`);

describe('migration 0030 (one patient, one link: the case and the locked key of a patient page)', () => {
  it('comes right after the team chart entries migration (0029)', () => {
    expect(journal().entries[29]).toMatchObject({ idx: 29, tag: '0029_team_chart_entries' });
    expect(journal().entries[30]).toMatchObject({ idx: 30, tag: TAG });
  });

  it('keeps every existing page unchanged (no case, no box) and only adds two nullable columns and the partial unique index', async () => {
    const { db, close } = await freshAtVersion(30);
    await addUser(db, 'u1');
    await db.run(sql`insert into patient_pages (id, user_id, storage_key, size, created_at, updated_at, revoked_at, open_count, last_opened_at) values ('AAAAAAAAAAAAAAAA', 'u1', 'key-a', 10, 1000, 2000, 3000, 4, 5000)`);
    const before = await db.all(sql`select * from patient_pages`);
    await apply(db, (e) => e.tag === TAG);
    expect(await db.all(sql`select * from patient_pages`)).toEqual([{ ...before[0]!, case_ref: null, key_box: null }]);
    const cols = await db.all<{ name: string; type: string; notnull: number }>(sql`select name, type, "notnull" from pragma_table_info('patient_pages') where name in ('case_ref', 'key_box')`);
    expect(cols.map((c) => ({ ...c, type: c.type.toLowerCase() }))).toEqual([
      { name: 'case_ref', type: 'text', notnull: 0 },
      { name: 'key_box', type: 'text', notnull: 0 },
    ]);
    expect(await indexNames(db, 'patient_pages')).toEqual(expect.arrayContaining(['patient_pages_storage_key_unique', 'patient_pages_user_updated_idx', 'patient_pages_user_case_unique']));
    close();
  });

  it('allows any number of pages without a case, and one page per dentist and case (another dentist may use the same case)', async () => {
    const { db, close } = await freshAtVersion(31);
    await addUser(db, 'u1');
    await addUser(db, 'u2');
    await addPage(db, 'P1', 'u1');
    await addPage(db, 'P2', 'u1');
    await addPage(db, 'P3', 'u1', { caseRef: 'case-a' });
    const twice = await addPage(db, 'P4', 'u1', { caseRef: 'case-a' }).then(
      () => null,
      (err: unknown) => err,
    );
    expect(isUniqueViolation(twice, 'patient_pages.user_id')).toBe(true);
    await addPage(db, 'P5', 'u2', { caseRef: 'case-a' });
    await addPage(db, 'P6', 'u1', { caseRef: 'case-b', keyBox: 'box' });
    // Letting go of a case (null) frees it for another page.
    await db.run(sql`update patient_pages set case_ref = null where id = 'P3'`);
    await addPage(db, 'P7', 'u1', { caseRef: 'case-a' });
    expect((await db.all<{ n: number }>(sql`select count(*) as n from patient_pages`))[0]!.n).toBe(6);
    close();
  });
});
