import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as schema from './schema.js';

const DRIZZLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const TAG = '0019_share_visits';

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
const addVisit = (db: Db, id: string, extra: { shareId?: string; visitor?: string; scroll?: number; seconds?: number; cta?: string | null; owner?: string | null; signup?: string | null } = {}) =>
  db.run(sql`insert into share_visits (id, share_id, visitor, owner_user_id, opened_at, last_seen_at, seconds, scroll_pct, cta, signup_user_id)
    values (${id}, ${extra.shareId ?? 'AAAAAAAAAAAAAAAA'}, ${extra.visitor ?? 'visitor-' + id + '-0123456789'}, ${extra.owner ?? null}, 1000, 1000, ${extra.seconds ?? 0}, ${extra.scroll ?? 0}, ${extra.cta ?? null}, ${extra.signup ?? null})`);

describe('migration 0019 (share visits)', () => {
  it('comes right after the team-promoted migration (0018)', () => {
    expect(journal().entries[18]).toMatchObject({ idx: 18, tag: '0018_team_promoted_notice' });
    expect(journal().entries[19]).toMatchObject({ idx: 19, tag: TAG });
  });

  it('adds a nullable users.signup_visitor and leaves every existing account untouched', async () => {
    const { db, close } = await freshAtVersion(19);
    await addUser(db, 'u1');
    await db.run(sql`update users set signup_source = 'share' where id = 'u1'`);
    await apply(db, (e) => e.tag === TAG);
    expect(await db.all(sql`select id, signup_source, signup_visitor from users`)).toEqual([{ id: 'u1', signup_source: 'share', signup_visitor: null }]);
    const col = (await db.all<{ name: string; notnull: number }>(sql`select name, \"notnull\" from pragma_table_info('users')`)).find((c) => c.name === 'signup_visitor');
    expect(col).toEqual({ name: 'signup_visitor', notnull: 0 });
    close();
  });

  it('creates share_visits with the documented columns and defaults (no address, name or case column)', async () => {
    const { db, close } = await freshAtVersion(20);
    const cols = await db.all<{ name: string; type: string; notnull: number; dflt_value: string | null }>(sql`select name, type, \"notnull\", dflt_value from pragma_table_info('share_visits')`);
    expect(cols.map((c) => c.name)).toEqual(['id', 'share_id', 'visitor', 'owner_user_id', 'opened_at', 'last_seen_at', 'seconds', 'scroll_pct', 'cta', 'signup_user_id']);
    expect(cols.find((c) => c.name === 'seconds')).toMatchObject({ notnull: 1, dflt_value: '0' });
    expect(cols.find((c) => c.name === 'scroll_pct')).toMatchObject({ notnull: 1, dflt_value: '0' });
    expect(cols.find((c) => c.name === 'cta')).toMatchObject({ notnull: 0 });
    expect(cols.find((c) => c.name === 'signup_user_id')).toMatchObject({ notnull: 0 });
    await addVisit(db, 'v1');
    expect(await db.all(sql`select seconds, scroll_pct, cta, signup_user_id, owner_user_id from share_visits`)).toEqual([{ seconds: 0, scroll_pct: 0, cta: null, signup_user_id: null, owner_user_id: null }]);
    close();
  });

  it('has the unique (share, visitor) index and the opened-at and signup-user indexes', async () => {
    const { db, close } = await freshAtVersion(20);
    const idx = await db.all<{ name: string; unique: number }>(sql`select name, \"unique\" from pragma_index_list('share_visits')`);
    expect(idx.find((i) => i.name === 'share_visits_share_visitor_unique')?.unique).toBe(1);
    expect(idx.map((i) => i.name)).toEqual(expect.arrayContaining(['share_visits_opened_idx', 'share_visits_signup_user_idx', 'share_visits_visitor_idx', 'share_visits_owner_idx']));
    await addVisit(db, 'v1', { shareId: 'AAAAAAAAAAAAAAAA', visitor: 'same-visitor-0123456' });
    await expect(addVisit(db, 'v2', { shareId: 'AAAAAAAAAAAAAAAA', visitor: 'same-visitor-0123456' })).rejects.toThrow();
    await addVisit(db, 'v3', { shareId: 'BBBBBBBBBBBBBBBB', visitor: 'same-visitor-0123456' }); // another link is fine
    close();
  });

  it('refuses a scroll outside 0..100, negative seconds and an unknown button, and accepts the edges', async () => {
    const { db, close } = await freshAtVersion(20);
    await addVisit(db, 'v1', { scroll: 0, seconds: 0 });
    await addVisit(db, 'v2', { scroll: 100, seconds: 86_400, cta: 'signup' });
    await addVisit(db, 'v3', { cta: 'login' });
    await expect(addVisit(db, 'v4', { scroll: 101 })).rejects.toThrow();
    await expect(addVisit(db, 'v5', { scroll: -1 })).rejects.toThrow();
    await expect(addVisit(db, 'v6', { seconds: -1 })).rejects.toThrow();
    await expect(addVisit(db, 'v7', { cta: 'buy' })).rejects.toThrow();
    close();
  });

  it('does not need the share to exist (it may be purged) but a user id must exist; deleting a user empties the reference and keeps the visit', async () => {
    const { db, close } = await freshAtVersion(20);
    await addUser(db, 'owner1');
    await addUser(db, 'joiner1');
    await addVisit(db, 'v1', { shareId: 'NOSUCHSHARE00000', owner: 'owner1', signup: 'joiner1' });
    await expect(addVisit(db, 'v2', { owner: 'nobody' })).rejects.toThrow();
    await expect(addVisit(db, 'v3', { signup: 'nobody' })).rejects.toThrow();
    await db.run(sql`delete from users where id = 'joiner1'`);
    expect(await db.all(sql`select owner_user_id, signup_user_id from share_visits`)).toEqual([{ owner_user_id: 'owner1', signup_user_id: null }]);
    await db.run(sql`delete from users where id = 'owner1'`);
    expect(await db.all(sql`select owner_user_id, signup_user_id from share_visits`)).toEqual([{ owner_user_id: null, signup_user_id: null }]);
    close();
  });
});
