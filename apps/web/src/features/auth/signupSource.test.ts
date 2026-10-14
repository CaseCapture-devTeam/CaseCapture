import { beforeEach, describe, expect, it } from 'vitest';
import { captureShareFrom, captureSignupSource, clearStoredSignupSource, readStoredSignupSource } from './signupSource';

beforeEach(() => clearStoredSignupSource());

describe('sign-up source (?src=)', () => {
  it('remembers share and file in the tab', () => {
    expect(captureSignupSource('?src=share')).toBe('share');
    expect(sessionStorage.getItem('cc.src')).toBe('share');
    expect(readStoredSignupSource()).toBe('share');
    expect(captureSignupSource('')).toBe('share'); // later page of the same tab (login, back to sign-up)
    expect(captureSignupSource('?src=file')).toBe('file');
  });

  it('remembers invite_step (the WhatsApp line a colleague sends when naming a stage specialist)', () => {
    expect(captureSignupSource('?src=invite_step')).toBe('invite_step');
    expect(readStoredSignupSource()).toBe('invite_step');
  });

  it('remembers team (a colleague invited to a shared team case)', () => {
    expect(captureSignupSource('?src=team')).toBe('team');
    expect(readStoredSignupSource()).toBe('team');
    expect(captureSignupSource('?src=TEAM')).toBe('team'); // a bad value never replaces a good one
  });

  it('accepts nothing else', () => {
    for (const bad of ['?src=SHARE', '?src=other', '?src=', '?src=share%20', '?src=INVITE_STEP', '?src=invite', '?src[]=share', '?x=1']) {
      expect(captureSignupSource(bad), bad).toBeNull();
    }
    expect(sessionStorage.getItem('cc.src')).toBeNull();
  });

  it('a bad value does not replace a good one already remembered', () => {
    captureSignupSource('?src=file');
    expect(captureSignupSource('?src=hacker')).toBe('file');
  });

  it('works together with an invite code in the same query', () => {
    expect(captureSignupSource('?ref=ACDEF34&src=share')).toBe('share');
  });

  it('clear forgets it', () => {
    captureSignupSource('?src=share');
    clearStoredSignupSource();
    expect(readStoredSignupSource()).toBeNull();
  });
});

describe('the shared link a sign-up button belonged to (?sh=)', () => {
  const ID = 'AbCdEfGhIjKlMnOp';

  it('remembers a well-formed link id in the tab, so it survives the move between sign-up and login, and is forgotten with the source', () => {
    expect(captureShareFrom(`?src=share&sh=${ID}&via=end`)).toBe(ID);
    expect(sessionStorage.getItem('cc.sh')).toBe(ID);
    expect(captureShareFrom('')).toBe(ID); // a later page of the same tab
    clearStoredSignupSource();
    expect(sessionStorage.getItem('cc.sh')).toBeNull();
    expect(captureShareFrom('')).toBeNull();
  });

  it('accepts nothing but a 16-character link id, and a bad value never replaces a good one', () => {
    for (const bad of ['?sh=', '?sh=short', `?sh=${ID}x`, '?sh=AbCdEfGhIjKlMn!p', '?sh=AbCdEfGhIjKlMn%20', '?sh[]=AbCdEfGhIjKlMnOp', '?x=1']) expect(captureShareFrom(bad), bad).toBeNull();
    expect(sessionStorage.getItem('cc.sh')).toBeNull();
    captureShareFrom(`?sh=${ID}`);
    expect(captureShareFrom('?sh=hacker')).toBe(ID);
  });
});
