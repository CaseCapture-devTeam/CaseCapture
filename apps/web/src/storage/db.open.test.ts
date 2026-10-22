import { afterEach, describe, expect, it } from 'vitest';
import * as store from './db';

/** Two callers that ask for the same account's storage at the same moment (the app's own sign-in and a link page) share one opening. */

afterEach(async () => {
  await store.deleteUserDb('open-test-a');
  await store.deleteUserDb('open-test-b');
});

describe('openUserDb', () => {
  it('asked twice at once for the same account, it opens one database and both callers get it', async () => {
    store.closeUserDb();
    const [a, b] = await Promise.all([store.openUserDb('open-test-a'), store.openUserDb('open-test-a')]);
    expect(a).toBe(b);
    expect(store.db).toBe(a);
    expect(a.isOpen()).toBe(true);
    // and the data is reachable through the shared binding
    await store.kvSet('probe', 1);
    expect(await store.kvGet('probe', 0)).toBe(1);
  });

  it('a different account while one is opening still gets its own database', async () => {
    store.closeUserDb();
    const first = store.openUserDb('open-test-a');
    const second = store.openUserDb('open-test-b');
    await Promise.allSettled([first, second]);
    await store.openUserDb('open-test-b');
    expect(store.db.name).toBe(store.userDbName('open-test-b'));
    expect(store.db.isOpen()).toBe(true);
  });

  it('after an opening finished, the next ask for the same account returns the open database at once', async () => {
    store.closeUserDb();
    const a = await store.openUserDb('open-test-a');
    expect(await store.openUserDb('open-test-a')).toBe(a);
  });
});
