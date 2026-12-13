import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as schema from './schema.js';

const DRIZZLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const TAG = '0048_share_revenue';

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
const addLink = (db: Db, id: string, userId: string, extra = '') =>
  db.run(sql.raw(`insert into share_links (id, user_id, storage_key, size, created_at${extra ? ', ' + extra.split('=')[0] : ''}) values ('${id}', '${userId}', 'k-${id}', 10, 1000${extra ? ', ' + extra.split('=')[1] : ''})`));

describe('migration 0048 (shared links as income)', () => {
  it('is in the journal, after the link for another app (0047)', () => {
    const entries = journal().entries;
    expect(entries.find((e) => e.tag === '0047_team_links')).toBeTruthy();
    expect(entries.find((e) => e.idx === 48)).toMatchObject({ tag: TAG });
  });

  it('keeps every existing link, follow, visit, charge and notice unchanged, and every index', async () => {
    const { db, close } = await fresh('before');
    await addUser(db, 'u1');
    await addUser(db, 'u2');
    await db.run(sql`insert into share_links (id, user_id, storage_key, size, created_at, open_count, case_ref, key_box, scope, hide_patient, rev) values ('LINKLINKLINKLINK', 'u1', 'k1', 10, 1000, 4, 'ref', 'box', 'full', 1, 2)`);
    await db.run(sql`insert into share_follows (share_id, user_id, created_at) values ('LINKLINKLINKLINK', 'u2', 5)`);
    await db.run(sql`insert into share_visits (id, share_id, visitor, owner_user_id, opened_at, last_seen_at, seconds, scroll_pct, cta, signup_user_id) values ('v1', 'LINKLINKLINKLINK', 'VISITORVISITORVISITOR', 'u1', 10, 20, 33, 80, 'signup_end', 'u2')`);
    await addCharge(db, 'q1', 'u1', 'case-a', 'video_clean', 'plan');
    await db.run(sql`insert into notifications (id, user_id, type, data, created_at, actor_id) values ('n1', 'u1', 'share_updated', '{"a":1}', 7, 'u2')`);
    await apply(db, (e) => e.tag === TAG);
    expect(await db.all(sql`select id, user_id, storage_key, size, created_at, open_count, case_ref, key_box, scope, hide_patient, rev from share_links`)).toEqual([
      { id: 'LINKLINKLINKLINK', user_id: 'u1', storage_key: 'k1', size: 10, created_at: 1000, open_count: 4, case_ref: 'ref', key_box: 'box', scope: 'full', hide_patient: 1, rev: 2 },
    ]);
    // the new columns of a link start empty (a Worker that does not know them writes none)
    expect(await db.all(sql`select slug, no_expiry, pw_box, pdf_key, pdf_size from share_links`)).toEqual([{ slug: null, no_expiry: 0, pw_box: null, pdf_key: null, pdf_size: null }]);
    // the follow survived (share_links is not rebuilt, so its children are untouched)
    expect(await db.all(sql`select share_id, user_id from share_follows`)).toEqual([{ share_id: 'LINKLINKLINKLINK', user_id: 'u2' }]);
    expect(await db.all(sql`select id, share_id, visitor, owner_user_id, opened_at, last_seen_at, seconds, scroll_pct, cta, signup_user_id, device, country, region, city, asked, downloaded from share_visits`)).toEqual([
      { id: 'v1', share_id: 'LINKLINKLINKLINK', visitor: 'VISITORVISITORVISITOR', owner_user_id: 'u1', opened_at: 10, last_seen_at: 20, seconds: 33, scroll_pct: 80, cta: 'signup_end', signup_user_id: 'u2', device: null, country: null, region: null, city: null, asked: 0, downloaded: 0 },
    ]);
    expect(await db.all(sql`select id, kind, source from quota_ledger`)).toEqual([{ id: 'q1', kind: 'video_clean', source: 'plan' }]);
    expect(await db.all(sql`select id, user_id, type, actor_id, read_at from notifications`)).toEqual([{ id: 'n1', user_id: 'u1', type: 'share_updated', actor_id: 'u2', read_at: null }]);
    for (const [table, names] of [
      ['share_visits', ['share_visits_share_visitor_unique', 'share_visits_opened_idx', 'share_visits_signup_user_idx', 'share_visits_visitor_idx', 'share_visits_owner_idx']],
      ['quota_ledger', ['quota_ledger_user_case_kind_cycle_unique', 'quota_ledger_user_counted_idx']],
      ['notifications', ['notifications_user_read_idx', 'notifications_actor_idx']],
      ['share_links', ['share_links_user_slug_unique', 'share_links_storage_key_unique', 'share_links_user_created_idx', 'share_links_user_case_idx']],
    ] as const) {
      const have = (await db.all<{ name: string }>(sql.raw(`select name from pragma_index_list('${table}')`))).map((i) => i.name);
      for (const n of names) expect(have, `${table} keeps ${n}`).toContain(n);
    }
    close();
  });

  it('widens the three CHECKs: share_extra / share_download charges, the ask notice and the ask / download taps, and nothing else', async () => {
    const before = await fresh('before');
    await addUser(before.db, 'u1');
    await expect(addCharge(before.db, 'x', 'u1', 'c1', 'share_extra', 'plan')).rejects.toThrow();
    await expect(before.db.run(sql`insert into notifications (id, user_id, type, data) values ('n', 'u1', 'share_ask', '{}')`)).rejects.toThrow();
    before.close();

    const { db, close } = await fresh('after');
    await addUser(db, 'u1');
    for (const [i, source] of ['trial', 'plan', 'bonus', 'wallet'].entries()) {
      await addCharge(db, 'e-' + source, 'u1', 'extra-' + i, 'share_extra', source);
      await addCharge(db, 'd-' + source, 'u1', 'link-' + i, 'share_download', source);
    }
    await expect(addCharge(db, 'bad1', 'u1', 'c9', 'share_extras', 'plan')).rejects.toThrow();
    // one extra is charged once per id, and one link once for its download
    await expect(addCharge(db, 'dup', 'u1', 'extra-0', 'share_extra', 'wallet')).rejects.toThrow();
    await db.run(sql`insert into notifications (id, user_id, type, data) values ('n', 'u1', 'share_ask', '{}')`);
    await expect(db.run(sql`insert into notifications (id, user_id, type, data) values ('n2', 'u1', 'share_asks', '{}')`)).rejects.toThrow();
    for (const [i, cta] of ['signup', 'login', 'signup_end', 'signup_nudge', 'forward', 'ask', 'download'].entries()) {
      await db.run(sql`insert into share_visits (id, share_id, visitor, owner_user_id, opened_at, last_seen_at, cta) values (${'v' + i}, 'S', ${'V' + i}, 'u1', 1, 1, ${cta})`);
    }
    await expect(db.run(sql`insert into share_visits (id, share_id, visitor, owner_user_id, opened_at, last_seen_at, cta) values ('vx', 'S', 'VX', 'u1', 1, 1, 'made_up')`)).rejects.toThrow();
    close();
  });

  it('a link may carry a readable name, unique per dentist (two dentists may use the same one); a link without one is always fine', async () => {
    const { db, close } = await fresh('after');
    await addUser(db, 'u1');
    await addUser(db, 'u2');
    await addLink(db, 'LINKLINKLINKLIN1', 'u1', "slug='class-ii-case'");
    await expect(addLink(db, 'LINKLINKLINKLIN2', 'u1', "slug='class-ii-case'")).rejects.toThrow();
    await addLink(db, 'LINKLINKLINKLIN3', 'u2', "slug='class-ii-case'");
    await addLink(db, 'LINKLINKLINKLIN4', 'u1');
    await addLink(db, 'LINKLINKLINKLIN5', 'u1');
    close();
  });

  it('an extra, a question and a zoom count: extras and questions go with the dentist; an extra keeps its date order; the link may vanish under an extra', async () => {
    const { db, close } = await fresh('after');
    await addUser(db, 'u1');
    await addLink(db, 'LINKLINKLINKLIN1', 'u1');
    await db.run(sql`insert into share_extras (id, user_id, share_id, starts_at, ends_at, created_at) values ('x1', 'u1', 'LINKLINKLINKLIN1', 10, 20, 10)`);
    await expect(db.run(sql`insert into share_extras (id, user_id, share_id, starts_at, ends_at, created_at) values ('x2', 'u1', null, 20, 20, 10)`)).rejects.toThrow();
    await db.run(sql`insert into share_asks (id, share_id, owner_user_id, box, created_at) values ('a1', 'LINKLINKLINKLIN1', 'u1', 'ciphertext', 5)`);
    await db.run(sql`insert into share_zooms (share_id, label, n) values ('LINKLINKLINKLIN1', 'Frontal smile', 2)`);
    await expect(db.run(sql`insert into share_zooms (share_id, label, n) values ('LINKLINKLINKLIN1', 'Frontal smile', 3)`)).rejects.toThrow();
    await db.run(sql`delete from share_links where id = 'LINKLINKLINKLIN1'`);
    expect(await db.all(sql`select id, share_id from share_extras`)).toEqual([{ id: 'x1', share_id: null }]);
    await db.run(sql`delete from users where id = 'u1'`);
    expect(await db.all(sql`select id from share_extras`)).toEqual([]);
    expect(await db.all(sql`select id from share_asks`)).toEqual([]);
    close();
  });

  it('a visit may only be a phone, a tablet or a PC, and asked / downloaded are flags', async () => {
    const { db, close } = await fresh('after');
    await addUser(db, 'u1');
    for (const [i, device] of ['phone', 'tablet', 'pc'].entries()) {
      await db.run(sql`insert into share_visits (id, share_id, visitor, owner_user_id, opened_at, last_seen_at, device, country, region, city) values (${'v' + i}, 'S', ${'V' + i}, 'u1', 1, 1, ${device}, 'EG', 'Cairo', 'Cairo')`);
    }
    await expect(db.run(sql`insert into share_visits (id, share_id, visitor, owner_user_id, opened_at, last_seen_at, device) values ('vx', 'S', 'VX', 'u1', 1, 1, 'fridge')`)).rejects.toThrow();
    await expect(db.run(sql`insert into share_visits (id, share_id, visitor, owner_user_id, opened_at, last_seen_at, asked) values ('vy', 'S', 'VY', 'u1', 1, 1, 2)`)).rejects.toThrow();
    close();
  });

  it('is safe for the older Worker: its link and visit inserts still work', async () => {
    const { db, close } = await fresh('after');
    await addUser(db, 'u1');
    await db.run(sql`insert into share_links (id, user_id, storage_key, size, created_at, case_ref, key_box, scope, hide_patient) values ('LINKLINKLINKLIN1', 'u1', 'k', 5, 1, null, null, null, null)`);
    await db.run(sql`insert into share_visits (id, share_id, visitor, owner_user_id, opened_at, last_seen_at)
      select 'v1', 'LINKLINKLINKLIN1', 'VISITORVISITORVISITOR', user_id, 5, 5 from share_links where id = 'LINKLINKLINKLIN1' on conflict (share_id, visitor) do nothing`);
    expect(await db.all(sql`select asked, downloaded, device from share_visits`)).toEqual([{ asked: 0, downloaded: 0, device: null }]);
    close();
  });
});
