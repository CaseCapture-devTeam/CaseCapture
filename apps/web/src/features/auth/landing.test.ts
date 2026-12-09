import { describe, expect, it } from 'vitest';
import { isConsolePath, landingFor, safeFrom, staffMustLeave } from './landing';

const STAFF = ['owner', 'manager', 'payments', 'support', 'content', 'marketing', 'viewer'];

describe('landingFor: where to open after signing in', () => {
  it('a dentist goes back to where they were heading, else Home', () => {
    expect(landingFor('user', '/cases/abc')).toBe('/cases/abc');
    expect(landingFor('user', '/cases?x=1')).toBe('/cases?x=1');
    expect(landingFor('user', undefined)).toBe('/');
    expect(landingFor('user', '/')).toBe('/');
  });

  it('a staff account with nowhere in particular to go opens the Owner Console', () => {
    for (const role of STAFF) {
      expect(landingFor(role, undefined)).toBe('/admin');
      expect(landingFor(role, null)).toBe('/admin');
      expect(landingFor(role, '/')).toBe('/admin');
    }
  });

  it('a staff account only follows a "from" that is inside the console', () => {
    expect(landingFor('owner', '/admin')).toBe('/admin');
    expect(landingFor('owner', '/admin/users')).toBe('/admin/users');
    expect(landingFor('owner', '/admin/users?q=dina#top')).toBe('/admin/users?q=dina#top');
    expect(landingFor('owner', '/admin?tab=x')).toBe('/admin?tab=x');
  });

  it('a staff account that was heading to the dentist app opens the console instead', () => {
    expect(landingFor('owner', '/cases/abc')).toBe('/admin');
    expect(landingFor('support', '/settings')).toBe('/admin');
    expect(landingFor('owner', '/administrator')).toBe('/admin');
    expect(landingFor('owner', '/?next=/admin')).toBe('/admin');
  });

  it('never follows a from that is not an in-app path', () => {
    for (const bad of ['//evil.example', 'https://evil.example', 'javascript:alert(1)', 'cases', '', 42, {}, null, undefined]) {
      expect(safeFrom(bad)).toBeNull();
      expect(landingFor('user', bad)).toBe('/');
      expect(landingFor('owner', bad)).toBe('/admin');
    }
  });

  it('a missing role (not known yet) is treated like a dentist', () => {
    expect(landingFor(undefined, undefined)).toBe('/');
    expect(landingFor(null, '/cases')).toBe('/cases');
  });
});

describe('isConsolePath', () => {
  it('is true for the console and everything under it, nothing else', () => {
    expect(isConsolePath('/admin')).toBe(true);
    expect(isConsolePath('/admin/')).toBe(true);
    expect(isConsolePath('/admin/insights')).toBe(true);
    expect(isConsolePath('/')).toBe(false);
    expect(isConsolePath('/cases')).toBe(false);
    expect(isConsolePath('/administrator')).toBe(false);
    expect(isConsolePath('/x/admin')).toBe(false);
  });
});

describe('staffMustLeave: a staff account has no dentist app', () => {
  it('sends every staff role away from every page outside the console, every time', () => {
    for (const role of STAFF) {
      for (const path of ['/', '/cases', '/cases/abc', '/settings', '/subscription', '/how-it-works', '/administrator']) {
        expect(staffMustLeave(role, path)).toBe(true);
      }
    }
  });

  it('leaves staff alone inside the console', () => {
    for (const role of STAFF) {
      expect(staffMustLeave(role, '/admin')).toBe(false);
      expect(staffMustLeave(role, '/admin/team')).toBe(false);
    }
  });

  it('never applies to dentists or to an unknown role', () => {
    expect(staffMustLeave('user', '/')).toBe(false);
    expect(staffMustLeave('user', '/cases')).toBe(false);
    expect(staffMustLeave(undefined, '/')).toBe(false);
    expect(staffMustLeave(null, '/cases')).toBe(false);
  });
});
