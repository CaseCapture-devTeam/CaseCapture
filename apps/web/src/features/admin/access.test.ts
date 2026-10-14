// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { DEFAULT_ROLE_PERMISSIONS, PERMISSIONS } from '@casecapture/shared';
import { NAV_ITEMS, can, firstAllowedPath, visibleNav } from './access';

const ids = (perms: readonly string[], role?: string) => visibleNav(perms, role).flatMap((g) => g.items.map((i) => i.id));

describe('console menu by permission', () => {
  it('the owner sees every item, and none is a "coming soon" slot any more (Messaging is live)', () => {
    expect(ids(PERMISSIONS, 'owner')).toEqual(NAV_ITEMS.map((i) => i.id));
    const soon = visibleNav(PERMISSIONS, 'owner')
      .flatMap((g) => g.items)
      .filter((i) => i.soon)
      .map((i) => i.id);
    expect(soon).toEqual([]);
  });

  it('a payments person sees requests and subscriptions but not settings, team or plans', () => {
    const list = ids(DEFAULT_ROLE_PERMISSIONS.payments);
    expect(list).toEqual(['overview', 'users', 'requests', 'subscriptions', 'portfolios']);
    expect(list).not.toContain('settings');
    expect(list).not.toContain('team');
    expect(list).not.toContain('plans');
  });

  it('a viewer sees the read-only pages only', () => {
    const list = ids(DEFAULT_ROLE_PERMISSIONS.viewer);
    expect(list).toContain('overview');
    expect(list).toContain('audit');
    expect(list).not.toContain('plans'); // plans.edit is not a view permission
    expect(list).not.toContain('team');
  });

  it('a manager sees everything except the team', () => {
    const list = ids(DEFAULT_ROLE_PERMISSIONS.manager);
    expect(list).toContain('settings');
    expect(list).toContain('plans');
    expect(list).not.toContain('team');
  });

  it('Usage & hosting is for the owner only: nobody else sees it in the menu, whatever else they may do', () => {
    expect(ids(DEFAULT_ROLE_PERMISSIONS.owner)).toContain('usage');
    for (const role of ['manager', 'payments', 'support', 'content', 'marketing', 'viewer'] as const) expect(ids(DEFAULT_ROLE_PERMISSIONS[role]), role).not.toContain('usage');
    expect(ids(PERMISSIONS.filter((p) => p !== 'team.manage'))).not.toContain('usage');
    expect(NAV_ITEMS.find((i) => i.id === 'usage')).toMatchObject({ to: '/admin/usage', permission: 'team.manage', group: 'admin' });
  });

  it('empty groups disappear and someone with no permissions sees nothing', () => {
    expect(visibleNav([])).toEqual([]);
    expect(visibleNav(['content.edit']).map((g) => g.group)).toEqual(['product']);
    expect(visibleNav(undefined)).toEqual([]);
  });

  it('groups keep the agreed order: business, product, growth, admin', () => {
    expect(visibleNav(PERMISSIONS).map((g) => g.group)).toEqual(['business', 'product', 'growth', 'admin']);
  });

  it('/admin lands on the first real page; a "coming soon" page is never a landing page', () => {
    expect(firstAllowedPath(PERMISSIONS)).toBe('/admin');
    expect(firstAllowedPath(['requests.view'])).toBe('/admin/requests');
    expect(firstAllowedPath(['content.edit'])).toBe('/admin/content'); // a Content-only person lands on the editor
    expect(firstAllowedPath([])).toBeNull();
  });

  it('Insights is a real page now: a marketing person lands on it only after Overview, and it is not a "soon" slot', () => {
    const item = NAV_ITEMS.find((i) => i.id === 'insights')!;
    expect(item.soon).toBeUndefined();
    expect(item.permission).toBe('insights.view');
    expect(ids(DEFAULT_ROLE_PERMISSIONS.marketing)).toEqual(['overview', 'users', 'insights', 'messaging', 'portfolios']);
    expect(firstAllowedPath(['insights.view'])).toBe('/admin/insights');
  });

  it('Finance is for the owner only: a manager with every other permission, and anyone with no role given, never sees it', () => {
    const item = NAV_ITEMS.find((i) => i.id === 'finance')!;
    expect(item.ownerOnly).toBe(true);
    expect(item.to).toBe('/admin/finance');
    expect(ids(PERMISSIONS, 'owner')).toContain('finance');
    expect(ids(DEFAULT_ROLE_PERMISSIONS.manager, 'manager')).not.toContain('finance');
    expect(ids(PERMISSIONS)).not.toContain('finance');
    expect(ids(PERMISSIONS, 'viewer')).not.toContain('finance');
  });

  it('can() answers per permission', () => {
    expect(can(['users.view'], 'users.view')).toBe(true);
    expect(can(['users.view'], 'users.edit')).toBe(false);
    expect(can(undefined, 'users.view')).toBe(false);
  });
});
