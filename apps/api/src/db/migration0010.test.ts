import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createDb } from './node.js';

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');

/** A fresh database migrated up to (and not including) 0010, so the data steps run on "today's" data. */
async function databaseBefore0010() {
  const handle = await createDb(':memory:');
  const journal = JSON.parse(readFileSync(path.join(DIR, 'meta', '_journal.json'), 'utf8')) as { entries: { idx: number; tag: string }[] };
  const tags = [...journal.entries].sort((a, b) => a.idx - b.idx).map((e) => e.tag);
  const index = tags.findIndex((t) => t.startsWith('0010_'));
  expect(index).toBeGreaterThan(0);
  const run = async (tag: string) => {
    const statements = readFileSync(path.join(DIR, `${tag}.sql`), 'utf8')
      .split('--> statement-breakpoint')
      .map((part) => part.trim())
      .filter(Boolean);
    for (const statement of statements) await handle.db.run(sql.raw(statement));
  };
  for (const tag of tags.slice(0, index)) await run(tag);
  return { handle, run, tag0010: tags[index]! };
}

const insertPlan = (h: Awaited<ReturnType<typeof databaseBefore0010>>['handle'], id: string, features: string, extra = '') =>
  h.db.run(sql.raw(`insert into plans (id, code, name_en, name_ar, price_monthly, price_yearly, features ${extra ? ', ' + extra.split('=')[0] : ''}) values ('${id}', '${id}', 'N', 'N', 100, 0, '${features.replace(/'/g, "''")}' ${extra ? ', ' + extra.split('=')[1] : ''})`));
const featuresOf = async (h: Awaited<ReturnType<typeof databaseBefore0010>>['handle'], id: string) =>
  (await h.db.all<{ features: string }>(sql.raw(`select features from plans where id = '${id}'`)))[0]!.features;
const setting = async (h: Awaited<ReturnType<typeof databaseBefore0010>>['handle'], key: string) =>
  (await h.db.all<{ value: string }>(sql.raw(`select value from app_settings where key = '${key}'`)))[0]?.value;

const OFF = { formats: ['pptx', 'pdf'], watermark: true, branding: false, driveBackup: false, templates: true, maxDevices: 3, prioritySupport: true };

describe('migration 0010 (Drive backup on by default)', () => {
  it('is safe on an empty database: nothing is created and nothing fails', async () => {
    const { handle, run, tag0010 } = await databaseBefore0010();
    await run(tag0010);
    expect(await handle.db.all(sql`select * from plans`)).toEqual([]);
    expect(await handle.db.all(sql`select * from app_settings where key = 'trial_features'`)).toEqual([]);
    await handle.close();
  });

  it('turns driveBackup on in the stored trial features and in every plan (active, inactive, removed) and leaves everything else as it was', async () => {
    const { handle, run, tag0010 } = await databaseBefore0010();
    const trial = { formats: ['pptx'], watermark: true, branding: true, driveBackup: false, templates: false };
    await handle.db.run(sql.raw(`insert into app_settings (key, value) values ('trial_features', '${JSON.stringify(trial)}')`));
    await handle.db.run(sql.raw(`insert into app_settings (key, value) values ('trial_cases', '2')`));
    await insertPlan(handle, 'basic', JSON.stringify(OFF));
    await insertPlan(handle, 'old', JSON.stringify(OFF), 'active=0');
    await insertPlan(handle, 'gone', JSON.stringify(OFF), 'removed_at=1700000000000');
    // A plan that already has it on, and an older plan row that has no driveBackup key at all.
    await insertPlan(handle, 'on', JSON.stringify({ ...OFF, driveBackup: true }));
    const { driveBackup: _dropped, ...withoutKey } = OFF;
    await insertPlan(handle, 'nokey', JSON.stringify(withoutKey));

    await run(tag0010);

    expect(JSON.parse((await setting(handle, 'trial_features'))!)).toEqual({ ...trial, driveBackup: true });
    expect(await setting(handle, 'trial_cases')).toBe('2');
    for (const id of ['basic', 'old', 'gone', 'on', 'nokey']) expect(JSON.parse(await featuresOf(handle, id))).toEqual({ ...OFF, driveBackup: true });
    // Only the plan features changed: prices, activity and the removal stamp are untouched.
    const rows = await handle.db.all<{ id: string; price_monthly: number; active: number; removed_at: number | null }>(sql`select id, price_monthly, active, removed_at from plans order by id`);
    expect(rows.find((r) => r.id === 'old')!.active).toBe(0);
    expect(rows.find((r) => r.id === 'gone')!.removed_at).toBe(1700000000000);
    expect(rows.every((r) => r.price_monthly === 100)).toBe(true);
    await handle.close();
  });

  it('skips values that are not a JSON object instead of failing, and running it twice changes nothing more', async () => {
    const { handle, run, tag0010 } = await databaseBefore0010();
    await handle.db.run(sql`insert into app_settings (key, value) values ('trial_features', 'not json at all')`);
    await insertPlan(handle, 'broken', 'not json at all');
    await insertPlan(handle, 'list', '[1,2]');
    await insertPlan(handle, 'fine', JSON.stringify(OFF));

    await run(tag0010);
    expect(await setting(handle, 'trial_features')).toBe('not json at all');
    expect(await featuresOf(handle, 'broken')).toBe('not json at all');
    expect(await featuresOf(handle, 'list')).toBe('[1,2]');
    expect(JSON.parse(await featuresOf(handle, 'fine')).driveBackup).toBe(true);

    const once = await featuresOf(handle, 'fine');
    await run(tag0010);
    expect(await featuresOf(handle, 'fine')).toBe(once);
    await handle.close();
  });
});
