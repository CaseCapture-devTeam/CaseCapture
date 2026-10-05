import { describe, expect, it } from 'vitest';
import { STAFF_ROLES, type AdminUserRowDto } from '@casecapture/shared';
import { MIN_SEARCH_CHARS, SEARCH_LIMIT, accountWithEmail, canGiveRole, canSearch, candidateQuery, looksLikeEmail, roleOptions } from './teamLogic';

const row = (over: Partial<AdminUserRowDto>): AdminUserRowDto =>
  ({ id: 'a', name: 'Dr A', email: 'a@example.com', phone: '+2010', role: 'user', status: 'active', planCode: 'trial', createdAt: '2026-01-01T00:00:00.000Z', ...over }) as AdminUserRowDto;

describe('Team → add someone (logic)', () => {
  it('searches only active plain dentist accounts, a few at a time, with the typed text trimmed', () => {
    expect(candidateQuery('  dina ')).toEqual({ q: 'dina', role: 'user', status: 'active', limit: SEARCH_LIMIT });
  });

  it('the search starts at two characters (like the top-bar dentist search)', () => {
    expect(MIN_SEARCH_CHARS).toBe(2);
    expect(['', ' ', 'a', ' a ', 'ab', 'دي'].map(canSearch)).toEqual([false, false, false, false, true, true]);
  });

  it('only an owner can give the owner role; every other role is open to anyone who can manage the team', () => {
    expect(canGiveRole('owner', 'owner')).toBe(true);
    expect(canGiveRole('manager', 'owner')).toBe(false);
    expect(canGiveRole(undefined, 'owner')).toBe(false);
    expect(STAFF_ROLES.filter((r) => r !== 'owner').every((r) => canGiveRole('manager', r))).toBe(true);
    expect(roleOptions('manager').filter((o) => o.disabled).map((o) => o.role)).toEqual(['owner']);
    expect(roleOptions('owner').filter((o) => o.disabled)).toEqual([]);
    expect(roleOptions('owner').map((o) => o.role)).toEqual([...STAFF_ROLES]);
  });

  it('knows when typed text is a whole email address', () => {
    expect(['a@b.co', ' A@Example.com ', 'a@b', 'nobody', '', '@x.com'].map(looksLikeEmail)).toEqual([true, true, false, false, false, false]);
  });

  it('finds the account with exactly that email (ignoring case), and nothing for staff, suspended or other accounts', () => {
    const items = [row({ id: '1', email: 'dina@example.com' }), row({ id: '2', email: 'dina2@example.com' }), row({ id: '3', email: 'staff@example.com', role: 'viewer' }), row({ id: '4', email: 'off@example.com', status: 'suspended' })];
    expect(accountWithEmail(items, ' Dina@Example.com ')?.id).toBe('1');
    expect(accountWithEmail(items, 'dina')).toBeUndefined();
    expect(accountWithEmail(items, 'staff@example.com')).toBeUndefined();
    expect(accountWithEmail(items, 'off@example.com')).toBeUndefined();
  });
});
