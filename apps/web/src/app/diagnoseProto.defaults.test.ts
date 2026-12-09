import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readDiagnoseProto, readMenuLook, readPlansLook, readRewardsLook } from './diagnoseProto';

describe('the looks a normal browser gets', () => {
  beforeEach(() => {
    window.history.replaceState({}, '', '/');
    window.sessionStorage.clear();
    vi.stubEnv('VITE_PROTO_DEFAULT', '');
  });

  it('the four defaults the owner picked (rewards: the four prize rings, 2026-11-29), with no URL switch and no saved choice', () => {
    expect(readDiagnoseProto()).toBe('b');
    expect(readMenuLook()).toBe('d');
    expect(readPlansLook()).toBe('b');
    expect(readRewardsLook()).toBe('rings');
  });

  it('a browser that blocks sessionStorage still gets the new default, not the old screen', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage blocked');
    });
    expect(readDiagnoseProto()).toBe('b');
  });
});
