import { describe, expect, it } from 'vitest';
import { shouldRemember, showSampleCard, startingSpecialty, type SampleCardInput } from './homeRules';

const base: SampleCardInput = { signedIn: true, realCases: 0, welcome: 'none', waiting: false, connectCollapsed: false, dismissed: false };

describe('when the Home card shows', () => {
  it('shows for a signed-in dentist with no case of their own, no welcome-back card, nothing dismissed', () => {
    expect(showSampleCard(base)).toBe(true);
  });
  it('waits while Home cannot tell (cases loading, memory not read, the server not answered)', () => {
    expect(showSampleCard({ ...base, realCases: null })).toBe(false);
    expect(showSampleCard({ ...base, dismissed: undefined })).toBe(false);
    expect(showSampleCard({ ...base, waiting: true })).toBe(false);
  });
  it('the welcome-back card wins (cases are coming in, or live on another device)', () => {
    for (const welcome of ['bringing', 'elsewhere', 'connect'] as const) expect(showSampleCard({ ...base, welcome }), welcome).toBe(false);
    // "Not now" on the connect card turns it into a quiet line, and the first-case place is free again
    expect(showSampleCard({ ...base, welcome: 'connect', connectCollapsed: true })).toBe(true);
  });
  it('never for a dentist who closed it, who has a case of their own, or who is not signed in', () => {
    expect(showSampleCard({ ...base, dismissed: true })).toBe(false);
    expect(showSampleCard({ ...base, realCases: 1 })).toBe(false);
    expect(showSampleCard({ ...base, signedIn: false })).toBe(false);
  });
  it('remembers for good once there is one case of their own (it does not come back if that case is deleted)', () => {
    expect(shouldRemember({ realCases: 1, dismissed: false })).toBe(true);
    expect(shouldRemember({ realCases: 0, dismissed: false })).toBe(false);
    expect(shouldRemember({ realCases: 3, dismissed: true })).toBe(false);
    expect(shouldRemember({ realCases: null, dismissed: false })).toBe(false);
    expect(shouldRemember({ realCases: 2, dismissed: undefined })).toBe(false);
  });
});

describe('which specialty the card starts with', () => {
  const offered = ['ortho', 'endo', 'perio'];
  it('the profile specialty, with no picker', () => {
    expect(startingSpecialty({ profile: 'endo', defaultSpecialty: 'ortho', recent: [], offered })).toEqual({ id: 'endo', fromProfile: true });
  });
  it('else the default or the last used one, with the picker', () => {
    expect(startingSpecialty({ profile: null, defaultSpecialty: 'perio', recent: ['endo'], offered })).toEqual({ id: 'perio', fromProfile: false });
    expect(startingSpecialty({ profile: null, defaultSpecialty: null, recent: ['x', 'endo'], offered })).toEqual({ id: 'endo', fromProfile: false });
  });
  it('the one picked on the home page before signing up comes before the default, but never before the profile', () => {
    expect(startingSpecialty({ profile: null, defaultSpecialty: 'perio', recent: ['endo'], offered, chosen: 'ortho' })).toEqual({ id: 'ortho', fromProfile: false });
    expect(startingSpecialty({ profile: 'endo', defaultSpecialty: null, recent: [], offered, chosen: 'ortho' })).toEqual({ id: 'endo', fromProfile: true });
    expect(startingSpecialty({ profile: null, defaultSpecialty: 'perio', recent: [], offered, chosen: 'nonsense' })).toEqual({ id: 'perio', fromProfile: false });
  });
  it('a specialty with no sample (a dentist’s own template) is not used', () => {
    expect(startingSpecialty({ profile: 't_mine', defaultSpecialty: null, recent: [], offered })).toEqual({ id: 'ortho', fromProfile: false });
  });
});
