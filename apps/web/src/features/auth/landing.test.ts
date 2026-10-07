import { afterEach, describe, expect, it } from 'vitest';
import { landingFor, markLanded, resetLanding, safeFrom, shouldLandInConsole } from './landing';

afterEach(() => resetLanding());

describe('landingFor: where to open after signing in', () => {
  it('a dentist goes back to where they were heading, else Home', () => {
    expect(landingFor('user', '/cases/abc')).toBe('/cases/abc');
    expect(landingFor('user', '/cases?x=1')).toBe('/cases?x=1');
    expect(landingFor('user', undefined)).toBe('/');
    expect(landingFor('user', '/')).toBe('/');
  });

  it('staff with nowhere in particular to go (no from, or just Home) open the Owner Console', () => {
    for (const role of ['owner', 'manager', 'payments', 'support', 'content', 'marketing', 'viewer']) {
      expect(landingFor(role, undefined)).toBe('/admin');
      expect(landingFor(role, null)).toBe('/admin');
      expect(landingFor(role, '/')).toBe('/admin');
    }
  });

  it('staff who were heading somewhere in the app still get there', () => {
    expect(landingFor('owner', '/cases/abc')).toBe('/cases/abc');
    expect(landingFor('owner', '/admin/users')).toBe('/admin/users');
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

describe('the first landing of a page load', () => {
  it('sends staff at exactly "/" once, then never again until it is reset', () => {
    expect(shouldLandInConsole('owner', '/')).toBe(true);
    markLanded();
    expect(shouldLandInConsole('owner', '/')).toBe(false);
    resetLanding();
    expect(shouldLandInConsole('owner', '/')).toBe(true);
  });

  it('never applies to dentists, to other paths, or to an unknown role', () => {
    expect(shouldLandInConsole('user', '/')).toBe(false);
    expect(shouldLandInConsole('owner', '/cases')).toBe(false);
    expect(shouldLandInConsole('owner', '/admin')).toBe(false);
    expect(shouldLandInConsole(undefined, '/')).toBe(false);
  });
});
