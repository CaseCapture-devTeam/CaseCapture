import { afterEach, describe, expect, it } from 'vitest';
import { captureSignupSpecialty, readStoredSignupSpecialty } from './signupSpecialty';

afterEach(() => sessionStorage.clear());

describe('the specialty picked on the home page', () => {
  it('reads a built-in specialty from the address and remembers it for the tab', () => {
    expect(captureSignupSpecialty('?src=home&sp=implant')).toBe('implant');
    expect(readStoredSignupSpecialty()).toBe('implant');
    // a later visit to the page without it (a hop to the login page and back) keeps the choice
    expect(captureSignupSpecialty('?src=home')).toBe('implant');
  });

  it('ignores anything that is not the id of a built-in specialty', () => {
    for (const bad of ['?sp=', '?sp=nonsense', '?sp=__proto__', '?sp=constructor', '?sp=ortho%20', '?sp=<script>']) {
      sessionStorage.clear();
      expect(captureSignupSpecialty(bad), bad).toBeNull();
      expect(readStoredSignupSpecialty(), bad).toBeNull();
    }
  });

  it('a new choice replaces the old one', () => {
    captureSignupSpecialty('?sp=endo');
    expect(captureSignupSpecialty('?sp=perio')).toBe('perio');
    expect(readStoredSignupSpecialty()).toBe('perio');
  });
});
