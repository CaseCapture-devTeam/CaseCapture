import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  SHARE_ASK_BOX_RE,
  SHARE_ASK_PHONE_RE,
  SHARE_BEACON_CTAS,
  SHARE_CTAS,
  SHARE_LINKS_DEFAULTS,
  SHARE_MAX_ACTIVE,
  SHARE_PW_BOX_RE,
  SHARE_PW_ITERATIONS,
  SHARE_SIDE_CTAS,
  SHARE_SIGNUP_CTAS,
  SHARE_SLUG_RE,
  buyShareExtraBodySchema,
  isShareSlug,
  shareAskBodySchema,
  shareBeaconBodySchema,
  shareDownloadRef,
  shareLinksFor,
  shareOptionsBodySchema,
  sharePwRoundsOk,
  shareSlugFrom,
} from './share.js';
import { CHARGE_KINDS, chargeRequestSchema } from './charges.js';
import { planFeaturesSchema } from './billing.js';

/** Round 37, set 6: shared links as income (what the shared package decides for the server, the app and the viewer's page). */

describe('live links by plan', () => {
  it('trial 2, wallet 3, Basic 5, Pro 15; Basic keeps the old fixed number', () => {
    expect(SHARE_LINKS_DEFAULTS).toEqual({ trial: 2, wallet: 3, basic: 5, pro: 15 });
    expect(shareLinksFor('pro')).toBe(15);
    expect(SHARE_MAX_ACTIVE).toBe(SHARE_LINKS_DEFAULTS.basic);
  });
  it('a plan may carry its own number (1 to 200)', () => {
    const base = { formats: ['pdf'], watermark: false, branding: true, driveBackup: true, templates: true, maxDevices: 2, prioritySupport: false };
    expect(planFeaturesSchema.safeParse(base).success).toBe(true);
    expect(planFeaturesSchema.safeParse({ ...base, shareLinks: 12 }).success).toBe(true);
    for (const bad of [0, 201, 1.5, '5']) expect(planFeaturesSchema.safeParse({ ...base, shareLinks: bad }).success).toBe(false);
  });
});

describe('the readable name of a link', () => {
  it('is lower-case letters, digits and single dashes, 1 to 60 characters, and never a word the app uses itself', () => {
    for (const ok of ['class-ii-case', 'a', 'case-2', '2024-case']) expect(isShareSlug(ok), ok).toBe(true);
    for (const bad of ['', 'Class', 'a--b', '-a', 'a-', 'a b', 'a/b', 'a'.repeat(61), 'pic', 'report', 'new']) expect(isShareSlug(bad), bad).toBe(false);
    expect(SHARE_SLUG_RE.test('a'.repeat(60))).toBe(true);
  });
  it('is made from a title: accents dropped, words joined by dashes; a title with no Latin letter gives nothing', () => {
    expect(shareSlugFrom('Class II case')).toBe('class-ii-case');
    expect(shareSlugFrom('  Crowding / Extraction!! ')).toBe('crowding-extraction');
    expect(shareSlugFrom('Café déjà vu')).toBe('cafe-deja-vu');
    expect(shareSlugFrom('حالة تقويم')).toBe('');
    expect(shareSlugFrom('x'.repeat(100)).length).toBe(60);
  });
});

describe('the password lock of a link', () => {
  const pw = (rounds: number | string, salt = 'a'.repeat(22), sealed = 'b'.repeat(86)) => `v1.${rounds}.${salt}.${sealed}`;
  it('has one exact shape and asks for at least 210,000 rounds and not an absurd number', () => {
    expect(SHARE_PW_BOX_RE.test(pw(SHARE_PW_ITERATIONS))).toBe(true);
    expect(sharePwRoundsOk(pw(SHARE_PW_ITERATIONS))).toBe(true);
    expect(sharePwRoundsOk(pw(1000))).toBe(false);
    expect(sharePwRoundsOk(pw(9_999_999))).toBe(false);
    for (const bad of ['hello', pw(SHARE_PW_ITERATIONS, 'short'), pw(SHARE_PW_ITERATIONS, 'a'.repeat(22), 'b'.repeat(85)), pw('abc'), `v2.${SHARE_PW_ITERATIONS}.${'a'.repeat(22)}.${'b'.repeat(86)}`]) {
      expect(SHARE_PW_BOX_RE.test(bad), bad).toBe(false);
    }
  });
  it('the options and the extra bodies accept only their own fields', () => {
    expect(shareOptionsBodySchema.safeParse({ slug: 'a', noExpiry: true, pwBox: null }).success).toBe(true);
    expect(shareOptionsBodySchema.safeParse({ slug: 'a', surprise: 1 }).success).toBe(false);
    const id = '7d0f0c1e-5b7a-4b3e-9a55-0a1b2c3d4e5f';
    expect(buyShareExtraBodySchema.safeParse({ id }).success).toBe(true);
    expect(buyShareExtraBodySchema.safeParse({ id, shareId: 'AbCdEfGhIjKlMnOp' }).success).toBe(true);
    expect(buyShareExtraBodySchema.safeParse({ id: 'nope' }).success).toBe(false);
  });
});

describe('the charges of the income side', () => {
  const ref = shareDownloadRef('AbCdEfGhIjKlMnOp');
  it('a link maps to ONE anonymous UUID that the charge schema accepts, the same every time, different for another link', () => {
    expect(z.uuid().safeParse(ref).success).toBe(true);
    expect(shareDownloadRef('AbCdEfGhIjKlMnOp')).toBe(ref);
    expect(shareDownloadRef('AbCdEfGhIjKlMnOq')).not.toBe(ref);
    expect(shareDownloadRef('_-_-_-_-_-_-_-_-')).not.toBe(shareDownloadRef('AAAAAAAAAAAAAAAA'));
    expect(z.uuid().safeParse(shareDownloadRef('_-_-_-_-_-_-_-_-')).success).toBe(true);
    // made of the link's own public id only: anything else is the all-zero reference
    expect(shareDownloadRef('not a share id!!')).toBe('00000000-0000-4000-8000-000000000000');
  });
  it('knows the two new kinds, once per id: cycle 1 and reason first', () => {
    expect(CHARGE_KINDS).toEqual(expect.arrayContaining(['share_extra', 'share_download']));
    for (const kind of ['share_extra', 'share_download']) {
      expect(chargeRequestSchema.safeParse({ caseRef: ref, cycle: 1, reason: 'first', kind }).success, kind).toBe(true);
      expect(chargeRequestSchema.safeParse({ caseRef: ref, cycle: 2, reason: 'window_expired', kind }).success, kind).toBe(false);
    }
  });
});

describe('the viewer side', () => {
  it('ask and download are taps of their own and never sign-up taps', () => {
    expect(SHARE_CTAS).toEqual(expect.arrayContaining(['ask', 'download']));
    expect(SHARE_BEACON_CTAS).toEqual(SHARE_CTAS);
    expect(SHARE_SIDE_CTAS).toEqual(['ask', 'download']);
    for (const cta of SHARE_SIDE_CTAS) expect(SHARE_SIGNUP_CTAS as readonly string[]).not.toContain(cta);
  });
  it('a beacon may carry a device kind and up to three picture group names, and nothing else', () => {
    const v = 'visitor0000000001';
    expect(shareBeaconBodySchema.safeParse({ visitor: v, seconds: 3, scroll: 40, device: 'phone', zoomed: ['Frontal smile'] }).success).toBe(true);
    expect(shareBeaconBodySchema.safeParse({ visitor: v, seconds: 3, scroll: 40, device: 'fridge' }).success).toBe(false);
    expect(shareBeaconBodySchema.safeParse({ visitor: v, seconds: 3, scroll: 40, zoomed: ['a', 'b', 'c', 'd'] }).success).toBe(false);
    expect(shareBeaconBodySchema.safeParse({ visitor: v, seconds: 3, scroll: 40, zoomed: ['x'.repeat(41)] }).success).toBe(false);
    expect(shareBeaconBodySchema.safeParse({ visitor: v, seconds: 3, scroll: 40, ip: '1.2.3.4' }).success).toBe(false);
  });
  it('a question travels as a locked text only: an account box (342 characters), a dot and the locked words', () => {
    const box = 'A'.repeat(342);
    expect(SHARE_ASK_BOX_RE.test(`${box}.${'B'.repeat(60)}`)).toBe(true);
    expect(SHARE_ASK_BOX_RE.test('plain question text')).toBe(false);
    expect(SHARE_ASK_BOX_RE.test(`${box}.short`)).toBe(false);
    expect(shareAskBodySchema.safeParse({ visitor: 'visitor0000000001', box: `${box}.${'B'.repeat(60)}` }).success).toBe(true);
    expect(shareAskBodySchema.safeParse({ visitor: 'visitor0000000001', box: `${box}.${'B'.repeat(60)}`, phone: '+2010' }).success).toBe(false);
  });
  it('a WhatsApp number is digits with an optional plus, spaces and dashes', () => {
    for (const ok of ['+20 10 1234 5678', '01012345678', '+971-50-123-4567']) expect(SHARE_ASK_PHONE_RE.test(ok), ok).toBe(true);
    for (const bad of ['', 'abc', '12', '+', '010 abc 345']) expect(SHARE_ASK_PHONE_RE.test(bad), bad).toBe(false);
  });
});
