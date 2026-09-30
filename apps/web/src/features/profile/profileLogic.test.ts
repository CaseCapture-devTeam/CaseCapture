// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { UserDto } from '@/features/auth/api';
import { buildProfileInput, profileAnswered, profilePromptKey, profileToForm, shouldAskProfile, validateProfile } from './profileLogic';

const user = (over: Partial<UserDto> = {}): UserDto => ({
  id: 'u1',
  name: 'Dr Mona',
  email: 'mona@example.com',
  phone: '+201012345678',
  role: 'user',
  emailVerified: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  governorate: null,
  city: null,
  mainSpecialty: null,
  clinicType: null,
  marketingOptIn: false,
  ...over,
});

describe('one-time practice questions', () => {
  it('asks a dentist who has answered nothing and has not decided yet', () => {
    expect(shouldAskProfile(user(), false)).toBe(true);
  });
  it('asks only once: after answering or "Not now" (remembered) it never opens again', () => {
    expect(shouldAskProfile(user(), true)).toBe(false);
    expect(shouldAskProfile(user({ governorate: 'cairo' }), false)).toBe(false);
    expect(shouldAskProfile(user({ city: 'Nasr City' }), false)).toBe(false);
    expect(shouldAskProfile(user({ mainSpecialty: 'ortho' }), false)).toBe(false);
    expect(shouldAskProfile(user({ clinicType: 'private' }), false)).toBe(false);
  });
  it('waits while it cannot tell: nobody signed in, storage not read, or answers not known yet (offline copy)', () => {
    expect(shouldAskProfile(null, false)).toBe(false);
    expect(shouldAskProfile(user(), undefined)).toBe(false);
    expect(shouldAskProfile(user({ governorate: undefined, city: undefined, mainSpecialty: undefined, clinicType: undefined }), false)).toBe(false);
  });
  it('a blank city does not count as an answer', () => {
    expect(profileAnswered(user({ city: '   ' }))).toBe(false);
    expect(profileAnswered(user({ city: 'Giza' }))).toBe(true);
  });
  it('remembers the decision per dentist', () => {
    expect(profilePromptKey('u1')).not.toBe(profilePromptKey('u2'));
  });
});

describe('profile form', () => {
  it('fills the form from the account', () => {
    expect(profileToForm(user({ governorate: 'giza', city: 'Dokki', mainSpecialty: 'endo', clinicType: 'center', marketingOptIn: true }))).toEqual({
      governorate: 'giza',
      city: 'Dokki',
      mainSpecialty: 'endo',
      clinicType: 'center',
      marketingOptIn: true,
    });
    expect(profileToForm(null).governorate).toBe('');
  });
  it('the first-time dialog sends only what was answered', () => {
    const input = buildProfileInput({ governorate: 'cairo', city: '  ', mainSpecialty: '', clinicType: '', marketingOptIn: false });
    expect(input).toEqual({ governorate: 'cairo', marketingOptIn: false });
  });
  it('Settings sends null for a field that was blanked, so it is cleared', () => {
    const input = buildProfileInput({ governorate: '', city: 'Giza', mainSpecialty: '', clinicType: 'private', marketingOptIn: true }, true);
    expect(input).toEqual({ governorate: null, city: 'Giza', mainSpecialty: null, clinicType: 'private', marketingOptIn: true });
  });
  it('checks the form with the same rules as the server', () => {
    expect(validateProfile({ governorate: 'cairo', city: 'x'.repeat(61), mainSpecialty: '', clinicType: '', marketingOptIn: false })).toHaveProperty('city');
    expect(validateProfile({ governorate: 'cairo', city: 'Nasr City', mainSpecialty: 'ortho', clinicType: 'private', marketingOptIn: true })).toEqual({});
    expect(validateProfile({ governorate: '', city: '', mainSpecialty: '', clinicType: '', marketingOptIn: false })).toEqual({});
  });
});
