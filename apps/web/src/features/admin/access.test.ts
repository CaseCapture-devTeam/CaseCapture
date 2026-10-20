// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { DEFAULT_ROLE_PERMISSIONS, PERMISSIONS } from '@casecapture/shared';
import { NAV_ITEMS, can, canOpenPath, firstAllowedPath, itemForPath, visibleNav } from './access';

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

  it('Usage & hosting is in the menu of whoever holds usage.view: the owner, the developer and the viewer, not the manager or the money roles', () => {
    expect(ids(DEFAULT_ROLE_PERMISSIONS.owner)).toContain('usage');
    for (const role of ['developer', 'viewer'] as const) expect(ids(DEFAULT_ROLE_PERMISSIONS[role]), role).toContain('usage');
    for (const role of ['manager', 'payments', 'support', 'content', 'marketing'] as const) expect(ids(DEFAULT_ROLE_PERMISSIONS[role]), role).not.toContain('usage');
    expect(ids(PERMISSIONS.filter((p) => p !== 'usage.view'))).not.toContain('usage');
    expect(NAV_ITEMS.find((i) => i.id === 'usage')).toMatchObject({ to: '/admin/usage', permission: 'usage.view', group: 'admin' });
  });

  it('Issues follows issues.view, no longer a list of roles', () => {
    expect(NAV_ITEMS.find((i) => i.id === 'issues')).toMatchObject({ permission: 'issues.view' });
    expect(NAV_ITEMS.find((i) => i.id === 'issues')!.roles).toBeUndefined();
    expect(ids(['issues.view'])).toEqual(['issues']);
    expect(ids(PERMISSIONS.filter((p) => p !== 'issues.view'))).not.toContain('issues');
  });

  it('the Developer sees exactly Dentists, Support, Settings (feature switches), Usage & hosting, Issues and the Audit log', () => {
    expect(ids(DEFAULT_ROLE_PERMISSIONS.developer, 'developer').sort()).toEqual(['audit', 'issues', 'settings', 'support', 'usage', 'users'].sort());
    // nothing about money, plans, messaging, content, insights, the team, portfolios or the overview
    for (const id of ['overview', 'requests', 'subscriptions', 'plans', 'finance', 'marketing', 'messaging', 'insights', 'content', 'team', 'portfolios']) {
      expect(ids(DEFAULT_ROLE_PERMISSIONS.developer, 'developer'), id).not.toContain(id);
    }
    expect(firstAllowedPath(DEFAULT_ROLE_PERMISSIONS.developer)).toBe('/admin/users');
  });

  it('Settings is in the menu for settings.features alone (read only), and Portfolios needs users.contact', () => {
    expect(ids(['settings.features'])).toEqual(['settings']);
    expect(ids(['users.view'])).toEqual(['users']);
    expect(ids(['users.contact'])).toEqual(['portfolios']);
  });

  it('a page the menu hides cannot be opened by typing its address (the Developer), but its own pages and details can', () => {
    const dev = DEFAULT_ROLE_PERMISSIONS.developer;
    for (const path of ['/admin', '/admin/requests', '/admin/subscriptions', '/admin/plans', '/admin/finance', '/admin/marketing', '/admin/messaging', '/admin/insights', '/admin/content', '/admin/content/specialties/ortho', '/admin/team', '/admin/portfolios']) {
      expect(canOpenPath(dev, 'developer', path), path).toBe(false);
    }
    for (const path of ['/admin/users', '/admin/users/abc', '/admin/support', '/admin/support/xyz', '/admin/settings', '/admin/settings/features', '/admin/usage', '/admin/issues', '/admin/audit', '/admin/users/']) {
      expect(canOpenPath(dev, 'developer', path), path).toBe(true);
    }
    expect(canOpenPath(PERMISSIONS, 'owner', '/admin/finance')).toBe(true);
    expect(canOpenPath(PERMISSIONS, 'manager', '/admin/finance')).toBe(false);
    expect(canOpenPath([], undefined, '/admin/not-a-page')).toBe(true); // unknown addresses are left to the router
    expect(itemForPath('/admin/users/abc')!.id).toBe('users');
    expect(itemForPath('/admin')!.id).toBe('overview');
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
