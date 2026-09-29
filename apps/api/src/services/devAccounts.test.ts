import { describe, expect, it } from 'vitest';
import { createTestContext } from '../test/helpers.js';
import { ensureDevAccounts } from './devAccounts.js';
import { findUserByEmail } from './users.js';

describe('ensureDevAccounts', () => {
  it('creates the development owner with the owner role (and a demo dentist), and never runs in production', async () => {
    const ctx = await createTestContext();
    await ensureDevAccounts(ctx.db, { NODE_ENV: 'production', ADMIN_EMAIL: 'boss@example.com', DEV_ADMIN_PASSWORD: 'Some-password-1' });
    expect(await findUserByEmail(ctx.db, 'boss@example.com')).toBeUndefined();

    await ensureDevAccounts(ctx.db, {
      NODE_ENV: 'development',
      ADMIN_EMAIL: 'Boss@Example.com',
      DEV_ADMIN_PASSWORD: 'Some-password-1',
      DEV_DENTIST_EMAIL: 'dentist@example.com',
      DEV_DENTIST_PASSWORD: 'Other-password-1',
    });
    expect((await findUserByEmail(ctx.db, 'boss@example.com'))!.role).toBe('owner');
    expect((await findUserByEmail(ctx.db, 'dentist@example.com'))!.role).toBe('user');
    await ctx.close();
  }, 30_000);
});
