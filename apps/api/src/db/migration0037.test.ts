import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { SHARE_CTAS } from '@casecapture/shared';
import * as schema from './schema.js';

const DRIZZLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const TAG = '0037_share_cta_places';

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

const addVisit = (db: Db, id: string, visitor: string, opts: { shareId?: string; owner?: string | null; cta?: string | null; signup?: string | null; seconds?: number; scroll?: number } = {}) =>
  db.run(sql`insert into share_visits (id, share_id, visitor, owner_user_id, opened_at, last_seen_at, seconds, scroll_pct, cta, signup_user_id)
    values (${id}, ${opts.shareId ?? 'SHARE0000000001A'}, ${visitor}, ${opts.owner ?? null}, 1000, 2000, ${opts.seconds ?? 0}, ${opts.scroll ?? 0}, ${opts.cta ?? null}, ${opts.signup ?? null})`);

const indexNames = async (db: Db, table: string) => (await db.all<{ name: string }>(sql.raw(`select name from pragma_index_list('${table}')`))).map((i) => i.name);
const ROWS = sql`select id, share_id, visitor, owner_user_id, opened_at, last_seen_at, seconds, scroll_pct, cta, signup_user_id from share_visits order by id`;

describe('migration 0037 (the sign-up invitation has three places: share_visits.cta accepts signup_end and signup_nudge)', () => {
  it('is number 37 in the journal, right after 0036, and its snapshot chains to the one before', () => {
    expect(journal().entries[36]).toMatchObject({ idx: 36, tag: '0036_recharge_ai_read' });
    expect(journal().entries[37]).toMatchObject({ idx: 37, tag: TAG });
    const read = (n: string) => JSON.parse(readFileSync(path.join(DRIZZLE, 'meta', `${n}_snapshot.json`), 'utf8')) as { id: string; prevId: string };
    expect(read('0037').prevId).toBe(read('0036').id);
    expect(read('0037').id).not.toBe(read('0036').id);
  });

  it('keeps every visit with every column (rows before = rows after), and the five indexes', async () => {
    const { db, close } = await freshAtVersion(37);
    await addUser(db, 'u1');
    await addUser(db, 'u2');
    await addVisit(db, 'a', 'visitor-aaaaaaaaaaaa', { owner: 'u1', cta: 'signup', signup: 'u2', seconds: 95, scroll: 80 });
    await addVisit(db, 'b', 'visitor-bbbbbbbbbbbb', { owner: 'u1', cta: 'login', seconds: 3, scroll: 10 });
    await addVisit(db, 'c', 'visitor-cccccccccccc', { owner: null });
    await addVisit(db, 'd', 'visitor-aaaaaaaaaaaa', { shareId: 'SHARE0000000002B', owner: 'u1' }); // the same browser on another link
    const before = await db.all(ROWS);
    const indexesBefore = (await indexNames(db, 'share_visits')).map((n) => n.replace(/_\d+$/, '')).sort();
    expect(before).toHaveLength(4);
    await apply(db, (e) => e.tag === TAG);
    expect(await db.all(ROWS)).toEqual(before);
    const names = await indexNames(db, 'share_visits');
    for (const name of ['share_visits_share_visitor_unique', 'share_visits_opened_idx', 'share_visits_signup_user_idx', 'share_visits_visitor_idx', 'share_visits_owner_idx']) {
      expect(names).toContain(name);
    }
    expect(names.map((n) => n.replace(/_\d+$/, '')).sort()).toEqual(indexesBefore); // the same set as before (the five named ones and the automatic one of the text primary key)
    // the unique (link, browser) still holds; the same browser on another link is fine
    await expect(addVisit(db, 'e', 'visitor-aaaaaaaaaaaa')).rejects.toThrow();
    await addVisit(db, 'f', 'visitor-aaaaaaaaaaaa', { shareId: 'SHARE0000000003C' });
    // the lookups the app makes are still indexed
    const plan = await db.all<{ detail: string }>(sql`explain query plan select id from share_visits where share_id = 'SHARE0000000001A' and visitor = 'visitor-aaaaaaaaaaaa'`);
    expect(plan.map((p) => p.detail).join(' ')).toContain('share_visits_share_visitor_unique');
    const range = await db.all<{ detail: string }>(sql`explain query plan select id from share_visits where opened_at >= 0 and opened_at <= 5000`);
    expect(range.map((p) => p.detail).join(' ')).toContain('share_visits_opened_idx');
    close();
  });

  it('before the migration the new words are refused (so the rebuild is what widens the check)', async () => {
    const { db, close } = await freshAtVersion(37);
    await expect(addVisit(db, 'a', 'visitor-aaaaaaaaaaaa', { cta: 'signup_end' })).rejects.toThrow();
    await expect(addVisit(db, 'b', 'visitor-bbbbbbbbbbbb', { cta: 'signup_nudge' })).rejects.toThrow();
    close();
  });

  it('after it, every word of the shared list is accepted (null too), an unknown word is refused, and the other checks still hold', async () => {
    const { db, close } = await freshAtVersion(38);
    // the words of this migration: the four of that time (0038 added a fifth, `forward`, which this version of the table still refuses)
    const WORDS = ['signup', 'login', 'signup_end', 'signup_nudge'] as const;
    expect(SHARE_CTAS.slice(0, 4)).toEqual([...WORDS]);
    await expect(addVisit(db, 'fwd', 'visitor-fwd-00000000', { cta: 'forward' })).rejects.toThrow();
    for (const [i, cta] of WORDS.entries()) await addVisit(db, `ok${i}`, `visitor-ok-${String(i).padStart(8, '0')}`, { cta });
    await addVisit(db, 'null', 'visitor-null-00000000', { cta: null });
    await expect(addVisit(db, 'bad1', 'visitor-bad1-0000000', { cta: 'signup_top' })).rejects.toThrow();
    await expect(addVisit(db, 'bad2', 'visitor-bad2-0000000', { cta: 'Signup_End' })).rejects.toThrow();
    await expect(addVisit(db, 'bad3', 'visitor-bad3-0000000', { cta: '' })).rejects.toThrow();
    await expect(addVisit(db, 'bad4', 'visitor-bad4-0000000', { scroll: 101 })).rejects.toThrow();
    await expect(addVisit(db, 'bad5', 'visitor-bad5-0000000', { seconds: -1 })).rejects.toThrow();
    // a widening update of an old row works too
    await db.run(sql`update share_visits set cta = 'signup_nudge' where id = 'null'`);
    expect(await db.all(sql`select cta from share_visits where id = 'null'`)).toEqual([{ cta: 'signup_nudge' }]);
    close();
  });

  it('the foreign keys to users still hold (a deleted dentist leaves the visit with an empty owner), and no other table changed', async () => {
    const { db, close } = await freshAtVersion(38);
    await addUser(db, 'u1');
    await addUser(db, 'u2');
    await addVisit(db, 'a', 'visitor-aaaaaaaaaaaa', { owner: 'u1', signup: 'u2', cta: 'signup_end' });
    await expect(addVisit(db, 'x', 'visitor-xxxxxxxxxxxx', { owner: 'nobody' })).rejects.toThrow();
    await expect(addVisit(db, 'y', 'visitor-yyyyyyyyyyyy', { signup: 'nobody' })).rejects.toThrow();
    await db.run(sql`delete from users where id = 'u1'`);
    await db.run(sql`delete from users where id = 'u2'`);
    expect(await db.all(sql`select owner_user_id, signup_user_id, cta from share_visits`)).toEqual([{ owner_user_id: null, signup_user_id: null, cta: 'signup_end' }]);
    const leftovers = (await db.all<{ name: string }>(sql`select name from sqlite_master where name like '\\_\\_new%' escape '\\'`)).map((t) => t.name);
    expect(leftovers).toEqual([]);
    close();
  });

  it('an empty table is rebuilt too', async () => {
    const { db, close } = await freshAtVersion(37);
    await apply(db, (e) => e.tag === TAG);
    expect(await db.all(sql`select count(*) as n from share_visits`)).toEqual([{ n: 0 }]);
    await addVisit(db, 'a', 'visitor-aaaaaaaaaaaa', { cta: 'signup_end' });
    close();
  });
});
