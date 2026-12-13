import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { guard, runAtomicProbe, type BatchItem } from './atomic.js';
import { createTestContext } from '../test/helpers.js';
import { appSettings } from './schema.js';

describe('runAtomicProbe', () => {
  it('nothing to run is not a database call and not a failure', async () => {
    const ctx = await createTestContext();
    expect(await runAtomicProbe(ctx.db, [], null)).toEqual({ ok: true, probe: [], extra: [] });
    await ctx.close();
  });

  it('returns the rows of the probe in the position it was put in: a probe placed AFTER a write sees what the batch left', async () => {
    const ctx = await createTestContext();
    const items: BatchItem<'sqlite'>[] = [
      ctx.db.insert(appSettings).values({ key: 'probe_test', value: 1 }),
      ctx.db.all(sql`select key from app_settings where key = 'probe_test'`) as unknown as BatchItem<'sqlite'>,
    ];
    const result = await runAtomicProbe(ctx.db, items, 1);
    expect(result).toEqual({ ok: true, probe: [{ key: 'probe_test' }], extra: [] });
    await ctx.close();
  });

  it('a SECOND probe (the phone-notification one) comes back as extra, in the same single batch, next to the first', async () => {
    const ctx = await createTestContext();
    const items: BatchItem<'sqlite'>[] = [
      ctx.db.insert(appSettings).values({ key: 'probe_two', value: 1 }),
      ctx.db.all(sql`select 1 as first_probe`) as unknown as BatchItem<'sqlite'>,
      ctx.db.all(sql`select key from app_settings where key = 'probe_two'`) as unknown as BatchItem<'sqlite'>,
    ];
    expect(await runAtomicProbe(ctx.db, items, 1, { extraProbeIndex: 2 })).toEqual({ ok: true, probe: [{ first_probe: 1 }], extra: [{ key: 'probe_two' }] });
    expect(await runAtomicProbe(ctx.db, [ctx.db.all(sql`select 7 as n`) as unknown as BatchItem<'sqlite'>], null, { extraProbeIndex: 0 })).toEqual({ ok: true, probe: [], extra: [{ n: 7 }] });
    await ctx.close();
  });

  it('a guard that trips writes nothing and reports ok: false', async () => {
    const ctx = await createTestContext();
    const result = await runAtomicProbe(ctx.db, [guard(ctx.db, sql`1 = 0`), ctx.db.insert(appSettings).values({ key: 'probe_never', value: 1 })], null);
    expect(result).toEqual({ ok: false });
    expect(await ctx.db.select().from(appSettings).where(sql`key = 'probe_never'`)).toEqual([]);
    await ctx.close();
  });

  it('a duplicate on the named index counts as "somebody got there first" (ok: false); on any other index, or without the option, it is an error', async () => {
    const ctx = await createTestContext();
    await ctx.db.insert(appSettings).values({ key: 'probe_dup', value: 1 });
    const again = () => [ctx.db.insert(appSettings).values({ key: 'probe_dup', value: 2 })] as BatchItem<'sqlite'>[];
    expect(await runAtomicProbe(ctx.db, again(), null, { onUniqueViolation: 'app_settings' })).toEqual({ ok: false });
    await expect(runAtomicProbe(ctx.db, again(), null)).rejects.toThrow();
    await expect(runAtomicProbe(ctx.db, again(), null, { onUniqueViolation: 'usage_events' })).rejects.toThrow();
    await ctx.close();
  });
});
