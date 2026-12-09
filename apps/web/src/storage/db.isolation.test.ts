import { describe, expect, it } from 'vitest';
import { openUserDb, db } from './db.js';

const userId = 'isolation-smoke-user';

describe('openUserDb test isolation', () => {
  it('first test writes a kv entry', async () => {
    await openUserDb(userId);
    await db.kv.put({ key: 'isolation-marker', value: 1 });
    expect(await db.kv.get('isolation-marker')).toEqual({ key: 'isolation-marker', value: 1 });
  });

  it('second test starts with an empty database', async () => {
    await openUserDb(userId);
    expect(await db.kv.get('isolation-marker')).toBeUndefined();
  });
});
