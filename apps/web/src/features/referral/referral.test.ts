import { afterEach, describe, expect, it } from 'vitest';
import { captureReferralCode, clearStoredReferralCode, readStoredReferralCode } from './refCode';
import { inviteLink, inviteVisible, whatsappShareUrl } from './logic';

afterEach(() => clearStoredReferralCode());

describe('invite code from the link', () => {
  it('remembers a good ?ref= for the tab and returns it again without the query', () => {
    expect(captureReferralCode('?ref=acd-ef34')).toBe('ACDEF34');
    expect(readStoredReferralCode()).toBe('ACDEF34');
    expect(captureReferralCode('')).toBe('ACDEF34');
    clearStoredReferralCode();
    expect(captureReferralCode('')).toBeNull();
  });

  it('ignores a malformed code (wrong length or letters that are not used)', () => {
    expect(captureReferralCode('?ref=ACDEF3')).toBeNull();
    expect(captureReferralCode('?ref=ACDEF3O')).toBeNull();
    expect(captureReferralCode('?other=1')).toBeNull();
  });

  it('a new valid code replaces the remembered one', () => {
    captureReferralCode('?ref=ACDEF34');
    expect(captureReferralCode('?ref=KKKKKK3')).toBe('KKKKKK3');
  });
});

describe('invite helpers', () => {
  it('builds the link, the WhatsApp URL and decides when the card shows', () => {
    expect(inviteLink('ACDEF34', 'https://app.example.com/')).toBe('https://app.example.com/register?ref=ACDEF34');
    const url = whatsappShareUrl('Join & save: https://x.test/register?ref=ACDEF34');
    expect(url.startsWith('https://wa.me/?text=')).toBe(true);
    expect(decodeURIComponent(url.slice('https://wa.me/?text='.length))).toBe('Join & save: https://x.test/register?ref=ACDEF34');
    expect(inviteVisible(null)).toBe(false);
    expect(inviteVisible({ enabled: false, code: 'ACDEF34' })).toBe(false);
    expect(inviteVisible({ enabled: true, code: null })).toBe(false);
    expect(inviteVisible({ enabled: true, code: 'ACDEF34' })).toBe(true);
  });
});
